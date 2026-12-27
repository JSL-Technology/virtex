import { Injectable } from '@nestjs/common';
import { DataSource, EntityManager, In } from 'typeorm';
import { ProductKind } from '@virtex/shared/types';
import { Product } from './entities/product.entity';
import { ProductUnitConversion } from './entities/product-unit-conversion.entity';
import { UnitOfMeasure } from '../units-of-measure/entities/unit-of-measure.entity';
import { TenantUnitOfMeasure } from '../units-of-measure/entities/tenant-unit-of-measure.entity';
import { ResolvedUnit, UnitConversionPort, UnitConversionRequest } from './contracts/unit-conversion.contract';
import { BadRequestError, NotFoundError } from '../i18n/localized.exception';
import { roundAmount } from '../common/money';

/** A unit as conversion sees it: its category and its ratio to the category's reference unit. */
export interface CatalogueUnit {
  symbol: string;
  category: string;
  ratio: number | null;
}

/** The units a company can use: the shared catalogue and its own, by symbol. */
export type UnitCatalogue = ReadonlyMap<string, CatalogueUnit>;

/** Upper case, trimmed; empty is no unit. */
export function normaliseUnit(unit: string | null | undefined): string | null {
  const value = (unit ?? '').trim().toUpperCase();
  return value.length > 0 ? value : null;
}

/** What a product's lines can be in: see `UnitConversionService.optionsFor`. */
export interface ProductUnitOptions {
  productId: string;
  stockUnit: string;
  /** The unit a purchase line takes when it names none; a sales line's below. */
  purchaseUnit: string;
  salesUnit: string;
  /** The stock unit first, then the others by symbol, each with the stock units one of it holds. */
  units: Array<{ unitOfMeasure: string; factor: number }>;
}

/** Twelve decimals, the scale factors are kept at. */
const roundFactor = (value: number): number => roundAmount(value, 12);

/**
 * Stock units in one `unit`, for a product stocked in `stockUnit` whose own packagings are `rows`
 * (symbol → stock units in one). `null` when they do not convert. In order of precedence:
 *
 *  1. the same unit: 1;
 *  2. the product's own packaging of that unit;
 *  3. both units in one category, both with a ratio: the ratio of one to the other;
 *  4. a unit of the same category as one of the product's packagings: through that packaging —
 *     a product sold «by the kilogram at 2 pieces a kilogram» is also sold by the pound.
 *
 * Pure: what the service resolves for documents and what the product form validates are one rule.
 */
export function factorBetween(
  unit: string,
  stockUnit: string,
  catalogue: UnitCatalogue,
  rows: ReadonlyMap<string, number>,
): number | null {
  if (unit === stockUnit) return 1;
  const own = rows.get(unit);
  if (own !== undefined && own > 0) return roundFactor(own);
  const from = catalogue.get(unit);
  if (!from || !(Number(from.ratio) > 0)) return null;
  const to = catalogue.get(stockUnit);
  if (to && to.category === from.category && Number(to.ratio) > 0) {
    return roundFactor(Number(from.ratio) / Number(to.ratio));
  }
  for (const [symbol, factor] of rows) {
    const via = catalogue.get(symbol);
    if (via && via.category === from.category && Number(via.ratio) > 0 && factor > 0) {
      return roundFactor((Number(from.ratio) / Number(via.ratio)) * factor);
    }
  }
  return null;
}

/**
 * Units of measure that convert (audit 2026-11-07, INV-14; see `UnitConversionPort`).
 *
 * Inventory's own: the product form checks a purchase or a sales unit and a packaging through it,
 * and the documents of other modules resolve their lines through the port.
 */
@Injectable()
export class UnitConversionService extends UnitConversionPort {
  constructor(private readonly dataSource: DataSource) {
    super();
  }

  /** The units the company can use, by symbol: the shared catalogue's and its own. */
  async catalogue(manager: EntityManager, organizationId: string): Promise<Map<string, CatalogueUnit>> {
    // tenant-scope-guard-allow: units of measure are a global reference catalogue.
    const shared = await manager.find(UnitOfMeasure, { select: ['symbol', 'category', 'ratio'] });
    const own = await manager.find(TenantUnitOfMeasure, {
      where: { organizationId },
      select: ['symbol', 'category', 'ratio'],
    });
    const out = new Map<string, CatalogueUnit>();
    for (const unit of [...shared, ...own]) {
      out.set(unit.symbol.toUpperCase(), {
        symbol: unit.symbol.toUpperCase(),
        category: unit.category,
        ratio: unit.ratio === null || unit.ratio === undefined ? null : Number(unit.ratio),
      });
    }
    return out;
  }

  /** Each product's packagings: product → (unit → stock units in one). */
  async packagings(
    manager: EntityManager,
    organizationId: string,
    productIds: ReadonlyArray<string>,
  ): Promise<Map<string, Map<string, number>>> {
    const out = new Map<string, Map<string, number>>();
    const ids = [...new Set(productIds)];
    if (ids.length === 0) return out;
    const rows = await manager.find(ProductUnitConversion, {
      where: { organizationId, productId: In(ids) },
      select: ['productId', 'unitOfMeasure', 'factor'],
    });
    for (const row of rows) {
      const map = out.get(row.productId) ?? new Map<string, number>();
      map.set(row.unitOfMeasure.toUpperCase(), Number(row.factor));
      out.set(row.productId, map);
    }
    return out;
  }

  async resolve(organizationId: string, requests: ReadonlyArray<UnitConversionRequest>): Promise<ResolvedUnit[]> {
    return this.resolveWith(this.dataSource.manager, organizationId, requests);
  }

  /** As `resolve`, on Inventory's own transaction when it has one. */
  async resolveWith(
    manager: EntityManager,
    organizationId: string,
    requests: ReadonlyArray<UnitConversionRequest>,
  ): Promise<ResolvedUnit[]> {
    const ids = [...new Set(requests.map((r) => r.productId).filter((id): id is string => !!id))];
    const products = ids.length
      ? await manager.find(Product, {
          where: { id: In(ids), organizationId },
          select: ['id', 'name', 'kind', 'unitOfMeasure', 'purchaseUnitOfMeasure', 'salesUnitOfMeasure'],
        })
      : [];
    const byId = new Map(products.map((p) => [p.id, p]));
    const needsCatalogue = requests.some((r) => {
      const product = r.productId ? byId.get(r.productId) : undefined;
      if (!product || product.kind === ProductKind.SERVICE) return false;
      const unit = this.lineUnit(r, product);
      return unit !== normaliseUnit(product.unitOfMeasure);
    });
    const catalogue = needsCatalogue ? await this.catalogue(manager, organizationId) : new Map<string, CatalogueUnit>();
    const packagings = needsCatalogue ? await this.packagings(manager, organizationId, ids) : new Map<string, Map<string, number>>();

    return requests.map((request) => {
      if (!request.productId) {
        const unit = normaliseUnit(request.unitOfMeasure) ?? 'UND';
        return { unitOfMeasure: unit, stockUnit: unit, factor: 1 };
      }
      const product = byId.get(request.productId);
      if (!product) {
        throw new BadRequestError('inventory.product_product_id_not_found_organization', { productId: request.productId });
      }
      const stockUnit = normaliseUnit(product.unitOfMeasure) ?? 'UND';
      const unit = this.lineUnit(request, product);
      // A service holds no stock: its unit is what the document prints, and nothing converts.
      if (product.kind === ProductKind.SERVICE) return { unitOfMeasure: unit, stockUnit, factor: 1 };
      if (unit === stockUnit) return { unitOfMeasure: unit, stockUnit, factor: 1 };
      if (!catalogue.has(unit) && !packagings.get(product.id)?.has(unit)) {
        throw new BadRequestError('uom.errors.unknown_unit', { unit });
      }
      const factor = factorBetween(unit, stockUnit, catalogue, packagings.get(product.id) ?? new Map());
      if (factor === null) {
        throw new BadRequestError('uom.errors.no_conversion', { product: product.name, unit, stockUnit });
      }
      return { unitOfMeasure: unit, stockUnit, factor };
    });
  }

  /**
   * Every unit a document line of this product can be in, with the stock units one of it holds
   * (INV-14): its stock unit, its packagings, and every unit of the catalogue that converts to it.
   * What the line forms offer, so a person never picks a unit the server would refuse.
   */
  async optionsFor(organizationId: string, productId: string): Promise<ProductUnitOptions> {
    const manager = this.dataSource.manager;
    const product = await manager.findOne(Product, {
      where: { id: productId, organizationId },
      select: ['id', 'kind', 'unitOfMeasure', 'purchaseUnitOfMeasure', 'salesUnitOfMeasure'],
    });
    if (!product) throw new NotFoundError('inventory.product_id_not_found', { id: productId });
    const stockUnit = normaliseUnit(product.unitOfMeasure) ?? 'UND';
    const base = {
      productId: product.id,
      stockUnit,
      purchaseUnit: normaliseUnit(product.purchaseUnitOfMeasure) ?? stockUnit,
      salesUnit: normaliseUnit(product.salesUnitOfMeasure) ?? stockUnit,
    };
    if (product.kind === ProductKind.SERVICE) return { ...base, units: [{ unitOfMeasure: stockUnit, factor: 1 }] };
    const catalogue = await this.catalogue(manager, organizationId);
    const rows = (await this.packagings(manager, organizationId, [product.id])).get(product.id) ?? new Map<string, number>();
    const units: Array<{ unitOfMeasure: string; factor: number }> = [{ unitOfMeasure: stockUnit, factor: 1 }];
    const candidates = new Set<string>([...rows.keys(), ...catalogue.keys()]);
    for (const unit of [...candidates].sort()) {
      if (unit === stockUnit) continue;
      const factor = factorBetween(unit, stockUnit, catalogue, rows);
      if (factor !== null) units.push({ unitOfMeasure: unit, factor });
    }
    return { ...base, units };
  }

  /** The unit a line is in: its own, else the product's default for the purpose, else the stock unit. */
  private lineUnit(request: UnitConversionRequest, product: Product): string {
    const stated = normaliseUnit(request.unitOfMeasure);
    if (stated) return stated;
    const fallback =
      request.purpose === 'purchase'
        ? product.purchaseUnitOfMeasure
        : request.purpose === 'sales'
          ? product.salesUnitOfMeasure
          : null;
    return normaliseUnit(fallback) ?? normaliseUnit(product.unitOfMeasure) ?? 'UND';
  }
}
