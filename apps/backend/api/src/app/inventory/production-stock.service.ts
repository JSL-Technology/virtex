import type { DocumentLot } from './contracts/stock-lots.contract';
import { Injectable } from '@nestjs/common';
import { EntityManager, In } from 'typeorm';
import { CostingMethod, Product, ProductKind } from './entities/product.entity';
import { UnitOfMeasure } from '../units-of-measure/entities/unit-of-measure.entity';
import { TenantUnitOfMeasure } from '../units-of-measure/entities/tenant-unit-of-measure.entity';
import { StockLedgerService } from './stock-ledger.service';
import { UnitConversionService, factorBetween, normaliseUnit } from './unit-conversion.service';
import { InventoryPostingService } from './inventory-posting.service';
import {
  BillOfMaterialsLine,
  ProductionIssue,
  ProductionRun,
  ProductionRunResult,
  ProductionStockPort,
  StockedComponent,
} from './contracts/production-stock.contract';
import { BadRequestError } from '../i18n/localized.exception';
import { roundAmount } from '../common/money';

/**
 * Six decimals, the scale of stock quantities and unit costs (`numeric(18,6)`), rounded as
 * `common/money` rounds every figure: half away from zero, on the decimal the double meant (A-01).
 */
const round6 = (value: number): number => roundAmount(value, 6);

/** What the kardex lines of a run say produced them. */
export const PRODUCTION_REPORT_SOURCE = 'production_report';

/**
 * Production into stock (see `ProductionStockPort`; audit 2026-11-07, INV-20).
 *
 * In the caller's transaction:
 *
 *  1. locks every product the run touches, in id order — the order every run uses — so two runs
 *     sharing a component cannot deadlock (the stock ledger locks a product, then its warehouse row);
 *  2. issues each stocked component from its warehouse at the unit cost it carries now, refused by
 *     the ledger when the warehouse does not hold it — per warehouse, as for a sale;
 *  3. receives the finished good carrying the value of what was issued, and re-averages its unit
 *     cost the way a purchase receipt does;
 *  4. books the run: Dr Inventory for the finished good, Cr Inventory for each component, at the
 *     values the kardex moved — idempotent per report.
 *
 * Only the material is costed: the order has no routing yet to absorb labour or overhead from, so
 * the finished good enters at what its components cost — a value the books already carried, moved
 * from the components to the product, never invented.
 */
@Injectable()
export class ProductionStockService extends ProductionStockPort {
  constructor(
    private readonly ledger: StockLedgerService,
    private readonly posting: InventoryPostingService,
    private readonly units: UnitConversionService,
  ) {
    super();
  }

  async componentsInStockUnits(
    manager: EntityManager,
    organizationId: string,
    lines: ReadonlyArray<BillOfMaterialsLine>,
  ): Promise<StockedComponent[]> {
    const ids = [...new Set(lines.map((line) => line.productId))];
    const products = ids.length
      ? await manager.find(Product, {
          where: { id: In(ids), organizationId },
          select: ['id', 'name', 'unitOfMeasure'],
        })
      : [];
    const byId = new Map(products.map((product) => [product.id, product]));
    const symbols = await this.unitSymbols(
      manager,
      organizationId,
      lines.map((line) => line.unitOfMeasureId).filter((id): id is string => !!id),
    );
    // Only read when a line is in another unit than its component's stock unit.
    const converts = lines.some((line) => {
      const unit = line.unitOfMeasureId ? symbols.get(line.unitOfMeasureId) : undefined;
      const product = byId.get(line.productId);
      return unit !== undefined && product !== undefined && normaliseUnit(unit) !== normaliseUnit(product.unitOfMeasure);
    });
    const catalogue = converts ? await this.units.catalogue(manager, organizationId) : new Map();
    const packagings = converts ? await this.units.packagings(manager, organizationId, ids) : new Map<string, Map<string, number>>();

    // Each component once, in the order the bill first names it: a bill that lists a component
    // twice consumes the sum, as the floor would.
    const perUnit = new Map<string, number>();
    for (const line of lines) {
      const product = byId.get(line.productId);
      if (!product) throw new BadRequestError('inventory.production_component_not_found', { id: line.productId });
      // A bill may state a component in any unit that converts to the one it is stocked in: 500 g
      // of a component stocked by the kilogram is 0.5 kg (INV-14). One that does not convert is
      // refused — issuing «500» of it would take a thousand times too much.
      let factor = 1;
      if (line.unitOfMeasureId) {
        const unit = symbols.get(line.unitOfMeasureId);
        if (!unit) throw new BadRequestError('inventory.production_unit_not_found', { id: line.unitOfMeasureId });
        const stockUnit = normaliseUnit(product.unitOfMeasure) ?? 'UND';
        const converted = factorBetween(normaliseUnit(unit) ?? unit, stockUnit, catalogue, packagings.get(product.id) ?? new Map());
        if (converted === null) {
          throw new BadRequestError('inventory.production_unit_differs_from_stock_unit', {
            name: product.name,
            unit,
            stockUnit: product.unitOfMeasure,
          });
        }
        factor = converted;
      }
      const quantity = round6(Number(line.quantity) * factor);
      if (!(quantity > 0)) continue;
      perUnit.set(product.id, round6((perUnit.get(product.id) ?? 0) + quantity));
    }
    return [...perUnit.entries()].map(([productId, quantityPerUnit]) => ({ productId, quantityPerUnit }));
  }

  /** The symbol of each unit id: the shared catalogue's, or the company's own. */
  private async unitSymbols(manager: EntityManager, organizationId: string, ids: string[]): Promise<Map<string, string>> {
    const wanted = [...new Set(ids)];
    if (wanted.length === 0) return new Map();
    // tenant-scope-guard-allow: units of measure are a global reference catalogue.
    const shared = await manager.find(UnitOfMeasure, { where: { id: In(wanted) }, select: ['id', 'symbol'] });
    const own = await manager.find(TenantUnitOfMeasure, {
      where: { id: In(wanted), organizationId },
      select: ['id', 'symbol'],
    });
    return new Map([...shared, ...own].map((unit) => [unit.id, unit.symbol]));
  }

  async recordProduction(
    manager: EntityManager,
    organizationId: string,
    run: ProductionRun,
    actorUserId: string | null,
  ): Promise<ProductionRunResult> {
    const quantity = round6(run.quantity);
    if (!(quantity > 0)) throw new BadRequestError('inventory.production_quantity_must_be_positive');

    const demand = new Map<string, number>();
    // The component lots a run names, merged per component like the quantities (V4).
    const namedLots = new Map<string, DocumentLot[]>();
    for (const component of run.components) {
      if (component.productId === run.finishedProductId) {
        throw new BadRequestError('inventory.production_consumes_its_own_output');
      }
      const needed = round6(component.quantity);
      if (needed <= 0) continue;
      demand.set(component.productId, round6((demand.get(component.productId) ?? 0) + needed));
      if (component.lots?.length) {
        namedLots.set(component.productId, [...(namedLots.get(component.productId) ?? []), ...component.lots]);
      }
    }

    const warehouseId = await this.ledger.resolveWarehouse(manager, organizationId, { warehouseId: run.warehouseId ?? null });
    const componentsWarehouseId = run.componentsWarehouseId
      ? await this.ledger.resolveWarehouse(manager, organizationId, { warehouseId: run.componentsWarehouseId })
      : warehouseId;

    // One lock order for every run: the products by id, each with the warehouse row it moves in.
    const products = new Map<string, Product>();
    for (const productId of [...new Set([run.finishedProductId, ...demand.keys()])].sort()) {
      const place = productId === run.finishedProductId ? warehouseId : componentsWarehouseId;
      const { product } = await this.ledger.lockedBalance(manager, organizationId, productId, place);
      products.set(productId, product);
    }

    const finished = products.get(run.finishedProductId) as Product;
    if (finished.kind === ProductKind.SERVICE) {
      throw new BadRequestError('inventory.service_holds_no_stock', { name: finished.name });
    }

    const issued: ProductionIssue[] = [];
    for (const [productId, needed] of [...demand.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      const component = products.get(productId) as Product;
      // A service holds no stock: there is nothing to take out of a warehouse.
      if (component.kind === ProductKind.SERVICE) continue;
      const unitCost = Number(component.cost);
      const value = roundAmount(needed * unitCost);
      const { lots } = await this.ledger.move(manager, organizationId, {
        productId,
        warehouseId: componentsWarehouseId,
        quantity: -needed,
        unitCost,
        type: 'PRODUCTION_ISSUE',
        reference: run.reference,
        sourceType: PRODUCTION_REPORT_SOURCE,
        sourceId: run.sourceId,
        value: -value,
        // The lots named; none, the sellable ones that expire first (V4). Kept on the kardex with
        // the finished lots of the same report: the genealogy a recall follows.
        lots: namedLots.get(productId),
      });
      issued.push({ productId, quantity: needed, unitCost, value, lots });
    }
    if (issued.length === 0) {
      throw new BadRequestError('inventory.production_needs_a_stocked_component', { name: finished.name });
    }

    const materialValue = roundAmount(issued.reduce((sum, line) => sum + line.value, 0));
    const unitCost = round6(materialValue / quantity);

    // Re-averaged like a purchase receipt: negative stock (oversold before this run) counts as none,
    // so an oversell cannot drag the new average through zero.
    if (finished.costingMethod === CostingMethod.WEIGHTED_AVERAGE || !finished.costingMethod) {
      const base = Math.max(Number(finished.stock), 0);
      finished.cost = round6((base * Number(finished.cost) + materialValue) / (base + quantity));
      await manager.save(Product, finished);
    }

    const { lots: outputLots } = await this.ledger.move(manager, organizationId, {
      productId: finished.id,
      warehouseId,
      quantity,
      unitCost,
      type: 'PRODUCTION_RECEIPT',
      reference: run.reference,
      sourceType: PRODUCTION_REPORT_SOURCE,
      sourceId: run.sourceId,
      value: materialValue,
      // The lot the run made, with its expiry (V4).
      lots: run.outputLots ?? undefined,
    });

    const journalEntryId = await this.posting.postProduction(
      manager,
      organizationId,
      {
        reference: run.reference,
        sourceId: run.sourceId,
        date: run.date,
        finished: { product: finished.name, amount: materialValue },
        components: issued.map((line) => ({ product: (products.get(line.productId) as Product).name, amount: line.value })),
      },
      actorUserId,
    );

    return { warehouseId, componentsWarehouseId, materialValue, unitCost, journalEntryId, issued, outputLots };
  }
}
