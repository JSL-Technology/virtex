import { Check, Column, Entity, JoinColumn, ManyToOne } from 'typeorm';
import type { InflationAdjustmentPolicy } from '@virtex/shared/types';
import { DomainSettingsEntity } from '../../shared/settings/domain-settings.entity';
import { ExchangeRateType } from '../../contracts/exchange-rates/exchange-rates.contract';
import { numericTransformerWithDefault } from '../../common/database/numeric.transformer';

/**
 * How the company keeps its books (ARQ-03, ADR-0038): the rate its foreign currency is valued at,
 * how far ahead an entry may be dated, how long closed years stay before they are archived, and
 * whether the close restates for inflation. Moved out of `organization_settings`, where the ledger
 * depended on Identity to learn its own rules.
 */
@Check('CHK_ledger_settings_max_future_posting_days', '"max_future_posting_days" BETWEEN 0 AND 366')
@Check('CHK_ledger_settings_inflation_adjustment_policy', `"inflation_adjustment_policy" IN ('NONE', 'YEAR_END', 'EVERY_PERIOD')`)
@Check('CHK_ledger_settings_fiscal_archive_after_years', '"fiscal_archive_after_years" BETWEEN 5 AND 30')
@Check('CHK_ledger_settings_fx_rate_max_age_days', '"fx_rate_max_age_days" BETWEEN 0 AND 90')
@Check('CHK_ledger_settings_fx_rate_tolerance', '"fx_rate_tolerance" BETWEEN 0 AND 0.25')
@Entity({ name: 'ledger_settings' })
export class LedgerSettings extends DomainSettingsEntity {
  /**
   * Mapped only so the foreign key (ON DELETE CASCADE) is part of the schema TypeORM compares. The
   * target is named, not imported: a domain holds a company id without depending on Identity.
   */
  @ManyToOne('Organization', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id', foreignKeyConstraintName: 'FK_ledger_settings_organization' })
  organization?: unknown;

  /**
   * Which published rate the books are kept at. A currency pair has no single rate on a day:
   * Colombia's TRM, Mexico's DOF FIX and the Dominican DGII rate are each mandatory in their
   * jurisdiction and each differs from the interbank mid.
   */
  @Column({ name: 'exchange_rate_type', type: 'enum', enum: ExchangeRateType, default: ExchangeRateType.OFFICIAL })
  exchangeRateType!: ExchangeRateType;

  /**
   * How far a rate typed on a document may deviate from the resolved one, as a fraction. 2 % covers
   * an ordinary bank spread and refuses a fabricated number; 0 accepts only the rate on file.
   */
  @Column({
    name: 'fx_rate_tolerance',
    type: 'decimal',
    precision: 9,
    scale: 6,
    default: 0.02,
    transformer: numericTransformerWithDefault,
  })
  fxRateTolerance!: number;

  /** How stale a quote may be, in days, before a posting that would use it is refused. */
  @Column({ name: 'fx_rate_max_age_days', type: 'int', default: 10 })
  fxRateMaxAgeDays!: number;

  /**
   * How many days ahead of the company's today a posting may be dated (FIN-JE-02); never less than
   * the end of the current period, so a month-end accrual can always be dated at the period's end.
   */
  @Column({ name: 'max_future_posting_days', type: 'int', default: 31 })
  maxFuturePostingDays!: number;

  /** Years a closed fiscal year stays before its records are archived. */
  @Column({ name: 'fiscal_archive_after_years', type: 'int', default: 5 })
  fiscalArchiveAfterYears!: number;

  /** When the close restates the books for inflation (IAS 29; FIN-AC-04). */
  @Column({ name: 'inflation_adjustment_policy', type: 'varchar', length: 16, default: 'NONE' })
  inflationAdjustmentPolicy!: InflationAdjustmentPolicy;

  /** The general price index the restatement multiplies by (`PRICE_INDEX_SERIES`). */
  @Column({ name: 'inflation_index_series_code', type: 'varchar', length: 40, nullable: true })
  inflationIndexSeriesCode: string | null = null;
}
