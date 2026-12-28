import { perLineUnit, perStockUnit, toStockQuantity } from './contracts/unit-conversion.contract';
import { DocumentLot, lotsInStockUnits, MovedLot } from './contracts/stock-lots.contract';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, EntityManager, DataSource } from 'typeorm';
import { ProductKind, StockMovementType, TrackingMethod } from '@virtex/shared/types';
import { Product } from './entities/product.entity';
import { assertAllowedTaxRate, documentTaxRatesOn } from '../taxes/contracts/document-tax-rates.contract';
import { generalTaxRateOn } from '../localization/contracts/statutory-tax-rates.contract';
import { companyCountryOf } from '../organizations/contracts/company.contract';
import { organizationToday } from '../organizations/contracts/fiscal-today.contract';
import { GoodsReceiptPort, GoodsReceiptRequest, GoodsReceiptResult, GoodsReturnRequest, ReceivedCostAdjustment } from './contracts/goods-receipt.contract';
import { CreateProductDto, ProductUnitConversionDto } from './dto/create-product.dto';
import { ProductUnitConversion } from './entities/product-unit-conversion.entity';
import { UnitConversionService, factorBetween, normaliseUnit } from './unit-conversion.service';
import { UpdateProductDto } from './dto/update-product.dto';
import { BadRequestError, NotFoundError } from '../i18n/localized.exception';
import { InventoryPostingService } from './inventory-posting.service';
import { StockLedgerService, StockPlace } from './stock-ledger.service';
import { ProductImagesService } from './product-images.service';
import { ProductPriceHistory } from './entities/product-price-history.entity';
import { ProductCategoriesService } from './product-categories.service';
import { likeTerm } from '../common/database/search-term';
import { PRODUCT_MATCHES } from './product-matches';
import { CursorQueryDto, cursorPage } from '../common/public-api/cursor-page';
import { marketExcise } from '../markets';

import { assertNoDependents, countDependents, DependentCount, DependentReference } from '../common/database/dependents';
import { quantityLeft, roundAmount, roundQuantity, roundUnitPrice } from '../common/money';

/** Documents that name a product by id. A product on any of them is deactivated, not deleted. */
const PRODUCT_DEPENDENTS: readonly DependentReference[] = [
  { table: 'invoice_line_item', column: 'productId', label: 'common.dependents.invoice_lines' },
  { table: 'purchase_order_lines', column: 'product_id', label: 'common.dependents.purchase_order_lines' },
  { table: 'purchase_requisition_lines', column: 'product_id', label: 'common.dependents.requisition_lines' },
  { table: 'quote_lines', column: 'product_id', label: 'common.dependents.quote_lines' },
  { table: 'vendor_bill_line', column: 'product_id', label: 'common.dependents.vendor_bill_lines' },
  { table: 'stock_movements', column: 'product_id', label: 'common.dependents.stock_movements' },
  { table: 'inventory_adjustment_lines', column: 'product_id', label: 'common.dependents.stock_movements' },
  { table: 'stock_transfer_lines', column: 'product_id', label: 'common.dependents.stock_movements' },
  { table: 'bill_of_materials', column: 'product_id', label: 'common.dependents.boms' },
  // As a component, too: a bill that lists it, an order released with it (INV-20). Deleting the
  // product would leave the bill naming nothing and the order unable to report its output.
  { table: 'bill_of_material_items', column: 'component_product_id', label: 'common.dependents.boms' },
  { table: 'production_orders', column: 'product_id', label: 'common.dependents.production_orders' },
  { table: 'production_order_components', column: 'component_product_id', label: 'common.dependents.production_orders' },
];

/** Where and why stock moves, from the document that moves it. */
export interface StockMovementContext {
  /** The document's branch or named warehouse; see `StockLedgerService.resolveWarehouse`. */
  place?: StockPlace;
  /** Defaults: a sale for stock out, a sale return for stock in. */
  type?: StockMovementType;
  reference: string;
  sourceType: string;
  sourceId: string | null;
  /**
   * Whether goods set aside for other documents are off limits (see `StockMove.reservations`).
   * Omitted, the movement type decides.
   */
  reservations?: 'honour' | 'override';
  /**
   * Stock units in one unit of the quantity — the factor the document line froze when it was
   * written (INV-14). Omitted, 1: the quantity is in the product's stock unit.
   */
  stockFactor?: number;
  /**
   * The lots it moves, in the line's unit (V4). Omitted on the way out, the lots that expire first;
   * on a reversal, the lots the reversed document moved.
   */
  lots?: ReadonlyArray<DocumentLot> | null;
  /** See `StockMove.alreadyLeft`. */
  alreadyLeft?: boolean;
  /** The document this movement undoes: a credit note undoes its invoice (V4). */
  reverseOf?: { sourceType: string; sourceId: string };
}

/** What a movement did, for a caller that posts its value and keeps the lots it moved. */
export interface StockMovementOutcome {
  /** Per unit of the caller's quantity. */
  unitCost: number;
  /** In stock units, signed. Empty for a product without lots. */
  lots: MovedLot[];
}

/** At most this many attributes on a product, each key and value bounded. */
const MAX_ATTRIBUTES = 20;

/**
 * Descriptive attributes as stored: string keys and values, trimmed, bounded, blanks dropped.
 * `null` when nothing is left, so "no attributes" has one representation.
 */
export function normaliseAttributes(
  attributes: Record<string, unknown> | null | undefined,
): Record<string, string> | null {
  if (!attributes || typeof attributes !== 'object' || Array.isArray(attributes)) return null;
  const entries = Object.entries(attributes)
    .map(([key, value]) => [String(key).trim().slice(0, 40), value == null ? '' : String(value).trim().slice(0, 120)])
    .filter(([key, value]) => key && value)
    .slice(0, MAX_ATTRIBUTES);
  return entries.length ? Object.fromEntries(entries) : null;
}

/** Codes a market requires of an item: bounded keys and values, nothing empty. */
export function normaliseFiscalCodes(codes: Record<string, unknown> | null | undefined): Record<string, string> | null {
  if (!codes || typeof codes !== 'object' || Array.isArray(codes)) return null;
  const entries = Object.entries(codes)
    .map(([key, value]) => [String(key).trim().slice(0, 40), value == null ? '' : String(value).trim().slice(0, 100)])
    .filter(([key, value]) => /^[A-Za-z][A-Za-z0-9_]*$/.test(key) && value)
    .slice(0, MAX_ATTRIBUTES);
  return entries.length ? Object.fromEntries(entries) : null;
}

@Injectable()
export class InventoryService implements GoodsReceiptPort {
  constructor(
    @InjectRepository(Product)
    private readonly productRepository: Repository<Product>,
    private readonly dataSource: DataSource,
    /**
     * Stock is an asset. Creating or changing it from this catalogue used to move that asset with
     * no entry in the books at all — see `InventoryPostingService`.
     */
    private readonly posting: InventoryPostingService,
    /** The category on a product must be one of this tenant's, and one still being offered. */
    private readonly categories: ProductCategoriesService,
    /** The only writer of what is held, per warehouse. */
    private readonly ledger: StockLedgerService,
    private readonly images: ProductImagesService,
    /** Purchase and sales units, and packagings, must convert to the stock unit (INV-14). */
    private readonly units: UnitConversionService,
  ) {}

  /**
   * The product's units, checked and written in the caller's transaction (audit 2026-11-07, INV-14):
   *
   * - each packaging names a unit the company can use, other than the stock unit, once;
   * - what is sent replaces the packagings there were (`undefined`: they stay);
   * - a purchase or a sales unit converts to the stock unit — through the catalogue's ratios or a
   *   packaging — or it is refused: a default no line could move stock by is no default.
   */
  private async settleUnits(
    manager: EntityManager,
    organizationId: string,
    product: Product,
    packagings: ProductUnitConversionDto[] | undefined,
  ): Promise<void> {
    const stockUnit = normaliseUnit(product.unitOfMeasure) ?? 'UND';
    const catalogue = await this.units.catalogue(manager, organizationId);
    let rows: Map<string, number>;
    if (packagings !== undefined) {
      rows = new Map();
      for (const packaging of packagings) {
        const unit = normaliseUnit(packaging.unitOfMeasure);
        if (!unit) continue;
        if (unit === stockUnit) throw new BadRequestError('uom.errors.packaging_is_stock_unit', { unit });
        if (rows.has(unit)) throw new BadRequestError('uom.errors.packaging_repeated', { unit });
        if (!catalogue.has(unit)) throw new BadRequestError('uom.errors.unknown_unit', { unit });
        rows.set(unit, Number(packaging.factor));
      }
      await manager.delete(ProductUnitConversion, { organizationId, productId: product.id });
      if (rows.size > 0) {
        await manager.save(
          [...rows].map(([unitOfMeasure, factor]) =>
            manager.create(ProductUnitConversion, { organizationId, productId: product.id, unitOfMeasure, factor }),
          ),
        );
      }
    } else {
      rows = (await this.units.packagings(manager, organizationId, [product.id])).get(product.id) ?? new Map();
    }
    const defaults: Array<['purchase' | 'sales', string | null | undefined]> = [
      ['purchase', product.purchaseUnitOfMeasure],
      ['sales', product.salesUnitOfMeasure],
    ];
    for (const [purpose, value] of defaults) {
      const unit = normaliseUnit(value);
      if (!unit || unit === stockUnit) continue;
      if (!catalogue.has(unit) && !rows.has(unit)) throw new BadRequestError('uom.errors.unknown_unit', { unit });
      if (factorBetween(unit, stockUnit, catalogue, rows) === null) {
        throw new BadRequestError(
          purpose === 'purchase' ? 'uom.errors.purchase_unit_does_not_convert' : 'uom.errors.sales_unit_does_not_convert',
          { unit, stockUnit },
        );
      }
    }
  }

  /**
   * Whether anything already counted this product in its stock unit: a kardex line, or a document
   * line that will move it. Its stock unit is then fixed — every one of those quantities was
   * written in it, and would silently mean something else (INV-14).
   */
  private async stockUnitInUse(manager: EntityManager, organizationId: string, productId: string): Promise<boolean> {
    const rows: Array<{ used: boolean }> = await manager.query(
      `SELECT (
         EXISTS (SELECT 1 FROM "stock_movements" WHERE "organization_id" = $1 AND "product_id" = $2)
         OR EXISTS (SELECT 1 FROM "invoice_line_item" WHERE "productId" = $2)
         OR EXISTS (SELECT 1 FROM "quote_lines" WHERE "product_id" = $2)
         OR EXISTS (SELECT 1 FROM "purchase_order_lines" WHERE "organization_id" = $1 AND "product_id" = $2)
         OR EXISTS (SELECT 1 FROM "vendor_bill_line" WHERE "product_id" = $2)
         OR EXISTS (SELECT 1 FROM "bill_of_material_items" WHERE "component_product_id" = $2)
       ) AS "used"`,
      [organizationId, productId],
    );
    return Boolean(rows[0]?.used);
  }

  /**
   * The product's fiscal codes, trimmed, and checked against its market's excise rules where the
   * market declares any (audit 2026-12-12, N-03): a Dominican product that names an ISC code states
   * the degrees, volumes and retail price the DGII recomputes it from, names the specific amount in
   * force as its fixed tax where the market publishes no catalogue of them and it is not sold in
   * bulk, and carries no excise rate of the tenant's
   * beside the market's, which would charge it twice.
   */
  private async checkedFiscalCodes(
    manager: EntityManager,
    organizationId: string,
    raw: Record<string, unknown> | null | undefined,
    product: { exciseRate?: number | null; exciseTaxId?: string | null; unitOfMeasure?: string | null },
  ): Promise<Record<string, string> | null> {
    const codes = normaliseFiscalCodes(raw);
    if (!codes) return null;
    const [org] = await manager.query(`SELECT "country" FROM "organizations" WHERE "id" = $1`, [organizationId]);
    const excise = marketExcise(org?.country ?? null);
    if (!excise || !excise.appliesTo(codes)) return codes;
    const refusal = excise.validateAttributes(codes);
    if (refusal) throw new BadRequestError(refusal.messageKey, refusal.params);
    if (Number(product.exciseRate ?? 0) > 0) throw new BadRequestError('inventory.excise_rate_beside_market_codes');
    const bulk = ['18', 'GRAN', 'GRANEL'].includes(String(product.unitOfMeasure ?? '').trim().toUpperCase());
    const specific = excise.taxes.find((tax) => tax.kind === 'SPECIFIC' && Object.values(codes).includes(tax.code));
    // A market that publishes its specific amounts (the DGII's catalogue, R-07) prices them itself;
    // the product's own fixed tax is then only the fallback for dates that catalogue does not cover.
    if (specific && !bulk && !product.exciseTaxId && !excise.specificCoverage) {
      throw new BadRequestError('inventory.specific_excise_needs_fixed_tax', { code: specific.code });
    }
    return codes;
  }

  /**
   * The rate a product keeps as its own: none when it is not taxed, when nothing was stated, and when
   * what was stated is the country's general rate, which the product then follows (audit 2026-12-27,
   * FU-09). Any other has to be one the company may charge today.
   */
  private async ownTaxRate(
    manager: EntityManager,
    organizationId: string,
    treatment: string,
    stated: number | null | undefined,
  ): Promise<number | null> {
    if (treatment !== 'TAXED' || !stated) return null;
    const country = await companyCountryOf(manager, organizationId);
    const today = await organizationToday(manager, organizationId);
    if (stated === (await generalTaxRateOn(manager, country, today))) return null;
    assertAllowedTaxRate(stated, await documentTaxRatesOn(manager, organizationId, country, today));
    return stated;
  }

  /**
   * The tax a product charges per unit is a FIXED tax of the same company (FAC-TX-01). Read by SQL:
   * the catalogue belongs to configuration, and inventory only checks the row it points at.
   */
  private async assertFixedTax(manager: EntityManager, organizationId: string, taxId: string | null | undefined): Promise<void> {
    if (!taxId) return;
    const [tax] = await manager.query(`SELECT "name", "type" FROM "taxes" WHERE "id" = $1 AND "organization_id" = $2`, [taxId, organizationId]);
    if (!tax) throw new BadRequestError('inventory.excise_tax_not_found');
    if (tax.type !== 'Fijo') throw new BadRequestError('inventory.excise_tax_must_be_fixed', { tax: tax.name });
  }

  /**
   * Create a product, and recognise the stock it is created holding.
   *
   * One transaction: a product saved without its opening entry is exactly the state that put the
   * inventory account below zero on the first sale, so the two either both happen or neither does.
   */
  async create(
    createProductDto: CreateProductDto,
    organizationId: string,
    actorUserId: string | null = null,
  ): Promise<Product> {
    await this.categories.assertUsable(createProductDto.categoryId, organizationId);
    return this.dataSource.transaction(async (manager) => {
      const treatment = createProductDto.taxTreatment ?? 'TAXED';
      const taxRate = await this.ownTaxRate(manager, organizationId, treatment, createProductDto.taxRate);
      await this.assertFixedTax(manager, organizationId, createProductDto.exciseTaxId);
      const fiscalCodes = await this.checkedFiscalCodes(manager, organizationId, createProductDto.fiscalCodes, createProductDto);
      const { stock: openingStock = 0, warehouseId, imageIds = [], unitConversions, openingLots, ...fields } = createProductDto;
      assertExpiryNeedsLots(fields.trackingMethod ?? TrackingMethod.NONE, fields.tracksExpiry ?? false, fields.name);
      let product = await manager.save(
        manager.create(Product, {
          ...fields,
          attributes: normaliseAttributes(fields.attributes),
          fiscalCodes,
          stock: 0,
          taxTreatment: treatment,
          taxRate,
          organizationId,
        }),
      );
      // Photos uploaded before the product existed are claimed in the same transaction: a product
      // that failed to save leaves its photos unclaimed, never attached to nothing. The first is
      // the product's picture from then on, linked whenever it is read (`ProductPicturesPort`).
      await this.images.claimImages(manager, organizationId, product.id, imageIds);
      if (unitConversions !== undefined || product.purchaseUnitOfMeasure || product.salesUnitOfMeasure) {
        await this.settleUnits(manager, organizationId, product, unitConversions);
      }
      // The opening stock is a movement like any other: it lands in a warehouse and on the kardex.
      if (openingStock > 0 && product.kind !== ProductKind.SERVICE) {
        ({ product } = await this.ledger.move(manager, organizationId, {
          productId: product.id,
          warehouseId: await this.ledger.resolveWarehouse(manager, organizationId, { warehouseId }),
          quantity: openingStock,
          unitCost: Number(product.cost),
          type: 'OPENING',
          reference: product.sku || product.name,
          sourceType: 'product_opening',
          sourceId: product.id,
          // The lots it is in, for a product tracked by lot or serial (V4).
          lots: openingLots,
        }));
      }
      await this.posting.postOpeningStock(manager, product, actorUserId);
      return product;
    });
  }

  /**
   * El catálogo del inquilino, opcionalmente acotado a lo que se busca.
   *
   * Los dos parámetros son opcionales y OMITIRLOS ES EL COMPORTAMIENTO DE SIEMPRE —la lista
   * entera, en el mismo orden—, así que nada de lo que llama hoy cambia. Existen para los
   * selectores de producto, que en la factura nueva, el pedido de compra, la solicitud y la lista
   * de precios se traían el catálogo completo para enseñar diez filas.
   *
   * Se busca por lo que el operador tiene delante: el nombre y el código del artículo.
   */
  findAll(
    organizationId: string,
    options: { search?: string; limit?: number } = {},
  ): Promise<Product[]> {
    const query = this.productRepository
      .createQueryBuilder('product')
      // The category travels with the product: the register shows its name, and looking each one
      // up separately would be one query per row.
      .leftJoinAndSelect('product.category', 'category')
      .where('product.organizationId = :organizationId', { organizationId })
      .orderBy('product.name', 'ASC');

    const term = likeTerm(options.search);
    if (term) {
      query.andWhere(PRODUCT_MATCHES, { term });
    }

    if (options.limit !== undefined && options.limit > 0) {
      query.take(options.limit);
    }

    return query.getMany();
  }

  /** The catalogue a page at a time, for a program that walks it whole (`GET /public/products`). */
  page(organizationId: string, query: CursorQueryDto & { search?: string }) {
    const found = this.productRepository.createQueryBuilder('product').where('product.organizationId = :organizationId', { organizationId });
    const term = likeTerm(query.search);
    if (term) found.andWhere(PRODUCT_MATCHES, { term });
    return cursorPage(found, query);
  }

  async findOne(id: string, organizationId: string): Promise<Product> {
    const product = await this.productRepository.findOne({
      where: { id, organizationId },
      relations: ['category', 'unitConversions'],
    });
    if (!product) {
      throw new NotFoundError('inventory.product_id_not_found', { id });
    }
    return product;
  }

  /**
   * Edit a product, and recognise any change in what its stock is worth.
   *
   * Both a new quantity and a new unit cost move the value on the balance sheet, and both arrive
   * through this one form, so the difference in value is what gets posted — one figure that covers
   * a stock count, a breakage and a revaluation alike.
   */
  async update(
    id: string,
    updateProductDto: UpdateProductDto,
    organizationId: string,
    actorUserId: string | null = null,
  ): Promise<Product> {
    await this.categories.assertUsable(updateProductDto.categoryId, organizationId);
    return this.dataSource.transaction(async (manager) => {
      const product = await manager.findOne(Product, { where: { id, organizationId } });
      if (!product) {
        throw new NotFoundError('inventory.product_id_not_found', { id });
      }
      const { unitConversions, imageIds = [], ...changes } = updateProductDto;
      // How the stock is tracked changes only while there is none (V4): units already counted
      // without lots cannot be split into lots afterwards, nor lots merged into none. Read under
      // the product's lock, the one every movement takes first, so no receipt slips in between.
      const tracking = changes.trackingMethod ?? product.trackingMethod;
      if (changes.trackingMethod !== undefined && changes.trackingMethod !== product.trackingMethod) {
        const [locked] = await manager.query(
          `SELECT "stock"::text AS "stock" FROM "products" WHERE "id" = $1 AND "organization_id" = $2 FOR UPDATE`,
          [product.id, organizationId],
        );
        const [held] = await manager.query(
          `SELECT COALESCE(SUM(ABS("quantity_on_hand")), 0)::text AS "held" FROM "stock_levels"
            WHERE "organization_id" = $1 AND "product_id" = $2`,
          [organizationId, product.id],
        );
        if (Number(locked?.stock ?? 0) !== 0 || Number(held?.held ?? 0) !== 0) {
          throw new BadRequestError('inventory.tracking_change_needs_zero_stock', { name: product.name });
        }
      }
      if (tracking === TrackingMethod.NONE && changes.trackingMethod !== undefined) changes.tracksExpiry = false;
      assertExpiryNeedsLots(tracking, changes.tracksExpiry ?? product.tracksExpiry, product.name);
      // The unit stock is counted in is fixed once anything counted in it (INV-14).
      if (
        changes.unitOfMeasure !== undefined &&
        normaliseUnit(changes.unitOfMeasure) !== normaliseUnit(product.unitOfMeasure) &&
        (await this.stockUnitInUse(manager, organizationId, product.id))
      ) {
        throw new BadRequestError('inventory.stock_unit_fixed_once_used', {
          name: product.name,
          stockUnit: product.unitOfMeasure,
        });
      }
      // What is held changes through documents, not through the catalogue: an adjustment has a
      // warehouse, a reason, a number and its own entry, and the kardex shows it.
      if (changes.stock !== undefined && Number(changes.stock) !== Number(product.stock)) {
        throw new BadRequestError('inventory.stock_changes_through_adjustments');
      }
      delete changes.stock;
      // Revaluing stock that exists is an adjustment too. A cost on a product holding nothing
      // moves no value, so it is just the catalogue's figure.
      if (
        changes.cost !== undefined &&
        Number(changes.cost) !== Number(product.cost) &&
        Number(product.stock) !== 0 &&
        product.kind !== ProductKind.SERVICE
      ) {
        throw new BadRequestError('inventory.cost_changes_through_adjustments');
      }
      if (changes.kind === ProductKind.SERVICE && product.kind !== ProductKind.SERVICE && Number(product.stock) !== 0) {
        throw new BadRequestError('inventory.service_holds_no_stock', { name: product.name });
      }
      if (changes.taxTreatment !== undefined || changes.taxRate !== undefined) {
        const stated = changes.taxRate === undefined ? product.taxRate : changes.taxRate;
        const treatment = changes.taxTreatment ?? product.taxTreatment;
        // A rate that was already the product's is not asked for again: it may have been repealed
        // since, and correcting its description is not the moment to refuse it.
        changes.taxRate =
          treatment === 'TAXED' && stated === product.taxRate ? stated : await this.ownTaxRate(manager, organizationId, treatment, stated);
      }
      if (changes.exciseTaxId !== undefined) await this.assertFixedTax(manager, organizationId, changes.exciseTaxId);
      if (changes.attributes !== undefined) changes.attributes = normaliseAttributes(changes.attributes);
      if (
        changes.fiscalCodes !== undefined ||
        changes.exciseRate !== undefined ||
        changes.exciseTaxId !== undefined ||
        changes.unitOfMeasure !== undefined
      ) {
        changes.fiscalCodes = await this.checkedFiscalCodes(
          manager,
          organizationId,
          changes.fiscalCodes !== undefined ? changes.fiscalCodes : product.fiscalCodes,
          {
            exciseRate: changes.exciseRate !== undefined ? changes.exciseRate : product.exciseRate,
            exciseTaxId: changes.exciseTaxId !== undefined ? changes.exciseTaxId : product.exciseTaxId,
            unitOfMeasure: changes.unitOfMeasure !== undefined ? changes.unitOfMeasure : product.unitOfMeasure,
          },
        );
      }

      // A price or cost that changes leaves a row behind: who, when, from what, to what.
      const before = { price: Number(product.price), cost: Number(product.cost) };
      const saved = await manager.save(manager.merge(Product, product, changes));
      // A new photo becomes the product's picture with the rest of the edit, or not at all.
      if (imageIds.length) await this.images.claimImages(manager, organizationId, saved.id, imageIds);
      if (
        unitConversions !== undefined ||
        changes.unitOfMeasure !== undefined ||
        changes.purchaseUnitOfMeasure !== undefined ||
        changes.salesUnitOfMeasure !== undefined
      ) {
        await this.settleUnits(manager, organizationId, saved, unitConversions);
      }
      const priceChanged = changes.price !== undefined && Number(saved.price) !== before.price;
      const costChanged = changes.cost !== undefined && Number(saved.cost) !== before.cost;
      if (priceChanged || costChanged) {
        await manager.save(
          manager.create(ProductPriceHistory, {
            organizationId,
            productId: saved.id,
            oldPrice: priceChanged ? before.price : null,
            newPrice: priceChanged ? Number(saved.price) : null,
            oldCost: costChanged ? before.cost : null,
            newCost: costChanged ? Number(saved.cost) : null,
            changedByUserId: actorUserId,
          }),
        );
      }
      return saved;
    });
  }

  /**
   * Delete a product, writing off anything it was still holding.
   *
   * Removing the row on its own left the value of that stock sitting in the inventory account with
   * nothing in the catalogue to account for it — an asset no one could ever explain or count.
   */
  /**
   * What still uses this record, asked BEFORE offering to delete it (QA A-08).
   *
   * The delete already refuses when documents point here, but the reader only learned that after
   * confirming, from a generic error. Asking first lets the screen say «2 invoices and 1 receipt use
   * this record» and offer to deactivate it instead.
   */
  async dependents(id: string, organizationId: string): Promise<{ dependents: DependentCount[] }> {
    const record = await this.dataSource.getRepository(Product).findOne({ where: { id, organizationId } });
    if (!record) throw new NotFoundError('inventory.product_id_not_found', { id });
    const dependents = await this.dataSource.transaction((manager) =>
      countDependents(manager, record.id, PRODUCT_DEPENDENTS),
    );
    return { dependents };
  }

  async remove(
    id: string,
    organizationId: string,
    actorUserId: string | null = null,
  ): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      // Locked whole, key included, before anything else: its stock is read here and given back below,
      // and a sale in between would be of a product that is no more.
      const product = await manager
        .createQueryBuilder(Product, 'product')
        .where('product.id = :id', { id })
        .andWhere('product.organizationId = :organizationId', { organizationId })
        .setLock('pessimistic_write')
        .getOne();
      if (!product) {
        throw new NotFoundError('inventory.product_id_not_found', { id });
      }
      // QA C-03: a product that appears on invoices or orders was deleted (and its invoice lines
      // silently lost their product). It is deactivated instead; only an unused product goes.
      await assertNoDependents(manager, product.id, PRODUCT_DEPENDENTS, 'inventory.product_delete_blocked');
      const before = { quantity: product.stock, unitCost: product.cost };
      product.stock = 0;
      await this.posting.postValuationChange(manager, product, before, actorUserId);
      await manager.remove(product);
    });
  }

  /** The goods a document will move, held before its numbers and its entries: see `StockLedgerService.hold`. */
  holdGoods(manager: EntityManager, organizationId: string, productIds: Iterable<string | null | undefined>): Promise<void> {
    return this.ledger.hold(manager, organizationId, productIds);
  }

  /**
   * Goods leaving for a customer, or going back to a supplier: out of the document's warehouse,
   * under the ledger's locks, and onto the kardex.
   *
   * The lock and the tenant filter that made this safe against two sales of the last unit live in
   * `StockLedgerService.move` now, which is also where the quantity is checked — per warehouse.
   */
  async decreaseStock(
    productId: string,
    quantity: number,
    manager: EntityManager,
    organizationId: string,
    movement: StockMovementContext,
  ): Promise<StockMovementOutcome> {
    // The unit cost the goods left at, so a caller posting the cost of sale (the till) values it
    // exactly as the kardex line does — per unit of the caller's quantity: a box of 24 leaves at 24
    // times the piece's cost (INV-14).
    const { product, lots } = await this.ledger.move(manager, organizationId, {
      productId,
      warehouseId: await this.ledger.resolveWarehouse(manager, organizationId, movement.place),
      quantity: -toStockQuantity(Math.abs(quantity), movement.stockFactor),
      type: movement.type ?? 'SALE_DISPATCH',
      reference: movement.reference,
      sourceType: movement.sourceType,
      sourceId: movement.sourceId,
      reservations: movement.reservations,
      lots: lotsInStockUnits(movement.lots, movement.stockFactor),
      reverseOf: movement.reverseOf,
      alreadyLeft: movement.alreadyLeft,
    });
    return { unitCost: perLineUnit(Number(product.cost), movement.stockFactor), lots };
  }

  /**
   * What each product can be sold from the warehouse a document at this place would sell from:
   * on hand less what is set aside there, never below zero (INV-07). Read-only: a company with no
   * warehouse yet holds nothing, and the map is empty. `null` warehouse when there is none.
   *
   * A read of committed figures on Inventory's own connection: the caller has nothing to write with
   * it, so no transaction crosses the module boundary for it.
   */
  async availableAt(organizationId: string, place: StockPlace): Promise<{ warehouseId: string | null; available: Map<string, number> }> {
    const manager = this.dataSource.manager;
    const warehouseId = await this.ledger.findWarehouse(manager, organizationId, place);
    return { warehouseId, available: warehouseId ? await this.ledger.availableIn(manager, organizationId, warehouseId) : new Map() };
  }

  /**
   * Goods coming back — a credit note that restocks — into the document's warehouse. Returns the
   * unit cost they came back at, so a caller posting the cost reversal (a till return) values it as
   * the kardex line does.
   */
  async increaseStock(
    productId: string,
    quantity: number,
    manager: EntityManager,
    organizationId: string,
    movement: StockMovementContext,
  ): Promise<StockMovementOutcome> {
    const { product, lots } = await this.ledger.move(manager, organizationId, {
      productId,
      warehouseId: await this.ledger.resolveWarehouse(manager, organizationId, movement.place),
      quantity: toStockQuantity(Math.abs(quantity), movement.stockFactor),
      type: movement.type ?? 'SALE_RETURN',
      reference: movement.reference,
      sourceType: movement.sourceType,
      sourceId: movement.sourceId,
      lots: lotsInStockUnits(movement.lots, movement.stockFactor),
      reverseOf: movement.reverseOf,
    });
    return { unitCost: perLineUnit(Number(product.cost), movement.stockFactor), lots };
  }

  /**
   * Goods arriving from a supplier: stock in, unit cost re-averaged, a line in the stock ledger per
   * item, and the entry Dr Inventory / Cr Goods received not invoiced — all in the caller's
   * transaction, so a receipt either happens entirely or not at all (QA C-07).
   *
   * Lines for services, or with no catalogue product, are returned as not stocked: they arrive, but
   * there is nothing to count.
   *
   * The unit cost is re-averaged for weighted-average items — the default and the only method the
   * product values stock with today — over the company's whole stock, because the cost is one per
   * product. Negative stock (oversold before the goods arrived) is treated as zero on the old side
   * of the average, so an oversell cannot drag the new cost through zero.
   */
  async receiveGoods(
    manager: EntityManager,
    organizationId: string,
    receipt: GoodsReceiptRequest,
    actorUserId: string | null,
  ): Promise<GoodsReceiptResult> {
    const stocked: boolean[] = [];
    const lots: MovedLot[][] = [];
    const posted: Array<{ description: string; amount: number }> = [];
    let warehouseId: string | null = null;

    await this.ledger.hold(manager, organizationId, receipt.lines.map((line) => line.productId));
    for (const line of receipt.lines) {
      if (!line.productId || line.quantity <= 0) {
        stocked.push(false);
        lots.push([]);
        continue;
      }
      const product = await this.lockProduct(line.productId, organizationId, manager);
      if (product.kind === ProductKind.SERVICE) {
        stocked.push(false);
        lots.push([]);
        continue;
      }

      // In stock units: ten boxes of 24 at 480 each are 240 pieces at 20 (INV-14). The value is
      // the line's either way — the entry below books quantity × cost as the document states them.
      const stockQuantity = toStockQuantity(line.quantity, line.stockFactor);
      const stockUnitCost = perStockUnit(line.unitCost, line.stockFactor);
      const onHand = Number(product.stock);
      const previousCost = Number(product.cost);
      const averagingBase = Math.max(onHand, 0);
      // `line.quantity` is positive here and the base never negative, so there is always something to
      // average over.
      product.cost = roundAmount(
        (averagingBase * previousCost + line.quantity * line.unitCost) / (averagingBase + stockQuantity),
        6,
      );
      await manager.save(Product, product);

      warehouseId ??= await this.ledger.resolveWarehouse(manager, organizationId, receipt.place);
      const moved = await this.ledger.move(manager, organizationId, {
        productId: product.id,
        warehouseId,
        quantity: stockQuantity,
        unitCost: stockUnitCost,
        type: 'PURCHASE_RECEIPT',
        reference: receipt.reference,
        sourceType: receipt.sourceType,
        sourceId: receipt.sourceId,
        // The lots printed on the goods, required for a product tracked by lot or serial (V4).
        lots: lotsInStockUnits(line.lots, line.stockFactor),
      });

      stocked.push(true);
      lots.push(moved.lots);
      posted.push({
        description: product.name,
        amount: roundAmount(line.quantity * line.unitCost),
      });
    }

    const journalEntryId = posted.length && receipt.post !== false
      ? await this.posting.postGoodsReceipt(manager, organizationId, {
          reference: receipt.reference,
          sourceId: receipt.sourceId,
          date: receipt.date,
          lines: posted,
        }, actorUserId)
      : null;

    return { journalEntryId, stocked, warehouseId, lots };
  }

  /**
   * Undo a receipt (see `GoodsReceiptPort.returnGoods`).
   *
   * Every item is valued at its weighted average, and the receipt's value comes back out of the average exactly as it
   * went in: what remains is valued at (stock × cost − returned × receipt cost) / remaining stock.
   * That keeps the inventory account and the stock it describes equal once the return entry
   * (Dr GRNI / Cr Inventory, at the same values) is posted. If nothing remains, the cost is left as it was — there is nothing left to value.
   */
  async returnGoods(
    manager: EntityManager,
    organizationId: string,
    request: GoodsReturnRequest,
    actorUserId: string | null,
  ): Promise<string | null> {
    const returned: Array<{ description: string; amount: number }> = [];
    await this.ledger.hold(manager, organizationId, request.lines.map((line) => line.productId));
    for (const line of request.lines) {
      if (line.quantity <= 0) continue;
      const product = await this.lockProduct(line.productId, organizationId, manager);
      if (product.kind === ProductKind.SERVICE) continue;
      returned.push({ description: product.name, amount: roundAmount(line.quantity * line.unitCost) });
      const warehouseId =
        request.warehouseId ?? (await this.ledger.resolveWarehouse(manager, organizationId, request.place ?? {}));

      const stockQuantity = toStockQuantity(line.quantity, line.stockFactor);
      const onHand = Number(product.stock);
      const remaining = quantityLeft(onHand, stockQuantity);
      if (remaining > 0) {
        const value = onHand * Number(product.cost) - line.quantity * line.unitCost;
        product.cost = Math.max(0, roundUnitPrice(value / remaining));
        await manager.save(Product, product);
      }

      await this.ledger.move(manager, organizationId, {
        productId: product.id,
        warehouseId,
        quantity: -stockQuantity,
        unitCost: perStockUnit(line.unitCost, line.stockFactor),
        type: 'PURCHASE_RETURN',
        reference: request.reference,
        sourceType: request.sourceType,
        sourceId: request.sourceId,
        // The very lots the receipt brought in, unless the line names them (V4).
        lots: lotsInStockUnits(line.lots, line.stockFactor),
        reverseOf: request.reverseOf,
      });
    }

    if (!request.posted) return null;
    return this.posting.postGoodsReturn(
      manager,
      organizationId,
      {
        reference: request.reference,
        sourceId: request.sourceId,
        date: request.date,
        reason: request.reason,
        lines: returned,
      },
      actorUserId,
    );
  }

  /** See `GoodsReceiptPort.absorbReceivedCostDifferences`. */
  async absorbReceivedCostDifferences(
    manager: EntityManager,
    organizationId: string,
    adjustments: readonly ReceivedCostAdjustment[],
  ): Promise<Array<{ absorbed: number; units: number }>> {
    await this.ledger.hold(manager, organizationId, adjustments.map((adjustment) => adjustment.productId));
    const answers: Array<{ absorbed: number; units: number }> = [];
    for (const adjustment of adjustments) answers.push(await this.absorbReceivedCostDifference(manager, organizationId, adjustment));
    return answers;
  }

  private async absorbReceivedCostDifference(
    manager: EntityManager,
    organizationId: string,
    adjustment: ReceivedCostAdjustment,
  ): Promise<{ absorbed: number; units: number }> {
    const none = { absorbed: 0, units: 0 };
    if (!adjustment.amount || adjustment.quantity <= 0) return none;
    const product = await this.lockProduct(adjustment.productId, organizationId, manager);
    if (product.kind === ProductKind.SERVICE) return none;

    const onHand = Math.max(Number(product.stock), 0);
    if (onHand <= 0) return none;
    // In stock units: the difference is about `quantity` units of the document's line (INV-14).
    const factor = Number(adjustment.stockFactor) > 0 ? Number(adjustment.stockFactor) : 1;
    const about = toStockQuantity(adjustment.quantity, factor);
    // Of the units this difference is about, at most what is still on the shelf can carry it.
    const units = Math.min(onHand, about);
    const absorbed = roundAmount((adjustment.amount * units) / about);
    if (absorbed === 0) return none;
    const value = onHand * Number(product.cost) + absorbed;
    // Never below zero: a give-back larger than the stock is worth is not absorbed at all.
    if (value < 0) return none;
    product.cost = roundUnitPrice(value / onHand);
    await manager.save(Product, product);
    // Back in the caller's units, so a later give-back names the same units it took.
    return { absorbed, units: roundQuantity(units / factor) };
  }

  private async lockProduct(
    productId: string,
    organizationId: string,
    manager: EntityManager,
  ): Promise<Product> {
    const product = await manager
      .createQueryBuilder(Product, 'product')
      .where('product.id = :productId', { productId })
      .andWhere('product.organizationId = :organizationId', { organizationId })
      .setLock('for_no_key_update')
      .getOne();

    if (!product) {
      throw new NotFoundError('inventory.product_product_id_not_found_organization', { productId });
    }
    return product;
  }
}

/** Expiry lives on a lot: a product without lots has nowhere to keep the date (V4). */
function assertExpiryNeedsLots(tracking: TrackingMethod, tracksExpiry: boolean, name: string): void {
  if (tracksExpiry && tracking === TrackingMethod.NONE) {
    throw new BadRequestError('inventory.expiry_needs_lot_tracking', { name });
  }
}
