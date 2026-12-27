import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import type { UnitScope } from '@virtex/shared/types';
import { UnitOfMeasure } from './entities/unit-of-measure.entity';
import { TenantUnitOfMeasure } from './entities/tenant-unit-of-measure.entity';
import { CreateUnitOfMeasureDto } from './dto/create-unit-of-measure.dto';
import { CreateTenantUnitOfMeasureDto, UpdateTenantUnitOfMeasureDto } from './dto/create-tenant-unit-of-measure.dto';
import { ConflictError, NotFoundError } from '../i18n/localized.exception';

/** One unit as the screens list it: the shared catalogue and the company's own, side by side. */
export interface UnitView {
  id: string;
  symbol: string;
  category: string;
  /** Catalogue key for a shared unit; absent for a company unit, which carries `name`. */
  nameKey?: string;
  /** The company's own words for its unit. */
  name?: string;
  /**
   * How many of the category's reference unit it is (INV-14): two units of a category that both
   * carry one convert. `null` when its size is the product's own — a box, a pack.
   */
  ratio: number | null;
  scope: UnitScope;
}

/** Nullable numeric as the screens read it. */
const ratioOf = (value: number | string | null | undefined): number | null =>
  value === null || value === undefined ? null : Number(value);

/**
 * Units of measure: a **global** catalogue, plus each company's own (QA M-18).
 *
 * The shared catalogue carries no `organization_id`: a kilogram is a kilogram in every tenant, and
 * writing to it is gated behind the platform permission because it changes reference data for
 * everybody. What a company sells by and nobody else does — «saco de 50 kg», «bulto» — lives in
 * `tenant_units_of_measure`, under row-level security. Products reference a unit by symbol, so the
 * two are interchangeable to everything that uses them; a company symbol may not shadow a shared one.
 */
@Injectable()
export class UnitsOfMeasureService {
  constructor(
    @InjectRepository(UnitOfMeasure)
    private readonly uomRepository: Repository<UnitOfMeasure>,
    @InjectRepository(TenantUnitOfMeasure)
    private readonly tenantUnits: Repository<TenantUnitOfMeasure>,
    private readonly dataSource: DataSource,
  ) {}

  /** The shared catalogue and, when a company is known, its own units. */
  async findAll(organizationId?: string | null): Promise<UnitView[]> {
    // tenant-scope-guard-allow: units of measure are a global reference catalogue (see class doc).
    const shared = await this.uomRepository.find();
    const own = organizationId
      ? await this.tenantUnits.find({ where: { organizationId } })
      : [];
    return [
      ...shared.map((u): UnitView => ({ id: u.id, symbol: u.symbol, category: u.category, nameKey: u.nameKey, ratio: ratioOf(u.ratio), scope: 'platform' })),
      ...own.map((u): UnitView => this.companyView(u)),
    ];
  }

  async create(createUomDto: CreateUnitOfMeasureDto): Promise<UnitOfMeasure> {
    const uom = this.uomRepository.create(createUomDto);
    return this.uomRepository.save(uom);
  }

  /** A unit of the company's own. Its symbol is unique in the company and never a shared one's. */
  async createForTenant(organizationId: string, dto: CreateTenantUnitOfMeasureDto): Promise<UnitView> {
    // tenant-scope-guard-allow: checking the global catalogue for a clashing symbol.
    const clashesShared = await this.uomRepository.exists({ where: { symbol: dto.symbol } });
    const clashesOwn = await this.tenantUnits.exists({ where: { organizationId, symbol: dto.symbol } });
    if (clashesShared || clashesOwn) {
      throw new ConflictError('uom.errors.symbol_taken', { symbol: dto.symbol });
    }
    const saved = await this.tenantUnits.save(
      this.tenantUnits.create({ ...dto, ratio: dto.ratio ?? null, organizationId }),
    );
    return this.companyView(saved);
  }

  /**
   * A company unit's name or ratio, changed (INV-14). Its symbol and category stay: products and
   * documents name it by symbol, and its ratio means something only within its category.
   *
   * A new ratio reaches only lines written from now on: each document line froze the factor it was
   * written with, so nothing already recorded is re-measured.
   */
  /**
   * Renames a company unit or states its equivalence.
   *
   * The equivalence is fixed once a product is kept, bought or sold in the unit or packs in it: a
   * sack that held 50 kg and now «holds» 45 would make the next order of ten sacks receive 450 kg
   * where the supplier ships 500, and nothing would say so. Lines already written keep the factor
   * they froze; this protects the ones still to be written. Stating one where there was none only
   * adds conversions, so it is allowed at any time (INV-14).
   */
  async updateForTenant(organizationId: string, id: string, dto: UpdateTenantUnitOfMeasureDto): Promise<UnitView> {
    const unit = await this.tenantUnits.findOne({ where: { id, organizationId } });
    if (!unit) throw new NotFoundError('uom.errors.not_found', { id });
    if (dto.name !== undefined) unit.name = dto.name;
    if (dto.ratio !== undefined) {
      const current = ratioOf(unit.ratio);
      const next = dto.ratio === null ? null : Number(dto.ratio);
      if (current !== null && current !== next) {
        const inUse = await this.productsUsing(organizationId, unit.symbol);
        if (inUse > 0) throw new ConflictError('uom.errors.ratio_fixed_in_use', { symbol: unit.symbol, count: inUse });
      }
      unit.ratio = next;
    }
    return this.companyView(await this.tenantUnits.save(unit));
  }

  private companyView(u: TenantUnitOfMeasure): UnitView {
    return { id: u.id, symbol: u.symbol, category: u.category, name: u.name, ratio: ratioOf(u.ratio), scope: 'company' };
  }

  /** Removes a company unit no product uses; one in use is named as such, not silently orphaned. */
  async removeForTenant(organizationId: string, id: string): Promise<void> {
    const unit = await this.tenantUnits.findOne({ where: { id, organizationId } });
    if (!unit) throw new NotFoundError('uom.errors.not_found', { id });
    const inUse = await this.productsUsing(organizationId, unit.symbol);
    if (inUse > 0) {
      throw new ConflictError('uom.errors.in_use', { symbol: unit.symbol, count: inUse });
    }
    await this.tenantUnits.remove(unit);
  }

  /** Products counted, bought or sold in a unit, or packing in it (INV-14). */
  private async productsUsing(organizationId: string, symbol: string): Promise<number> {
    const rows: Array<{ count: number }> = await this.dataSource.query(
      `SELECT (
         (SELECT COUNT(*) FROM "products"
           WHERE "organization_id" = $1
             AND ("unit_of_measure" = $2 OR "purchase_unit_of_measure" = $2 OR "sales_unit_of_measure" = $2))
         + (SELECT COUNT(DISTINCT "product_id") FROM "product_unit_conversions"
           WHERE "organization_id" = $1 AND "unit_of_measure" = $2)
       )::int AS count`,
      [organizationId, symbol],
    );
    return Number(rows[0]?.count ?? 0);
  }
}
