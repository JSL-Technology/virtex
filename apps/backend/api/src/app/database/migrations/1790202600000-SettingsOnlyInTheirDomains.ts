import { MigrationInterface, QueryRunner } from 'typeorm';
import { dropPreviousVersionSettings, previousVersionKeepsSettings } from './support/previous-version-settings-1790140600000';

/**
 * Each setting lives in its domain's table, and only there (the contraction of DomainOwnedSettings1790140600000).
 *
 * That migration moved 53 columns of `organization_settings` (Identity) to the tables of the domains
 * that own them, and kept the columns, with their checks and the excise account's foreign key, for the
 * previous version, which read and wrote them: triggers kept both places equal whichever version
 * wrote. That version was never published (no `v*` tag; release.yml publishes only from one), so the
 * columns, their constraints, `organization_settings_exchange_rate_type_enum` and the triggers go.
 * Nothing is lost: the triggers kept every value equal to its domain's, and this version reads only
 * the domains' tables.
 *
 * Down puts the columns back as they were —type, default, NOT NULL, the checks and the foreign key—
 * and then the same function as that
 * migration copies each value from its domain's table and installs the triggers again. The columns
 * come back at the end of the table.
 */
export class SettingsOnlyInTheirDomains1790202600000 implements MigrationInterface {
  name = 'SettingsOnlyInTheirDomains1790202600000';

  public async up(q: QueryRunner): Promise<void> {
    await dropPreviousVersionSettings(q);
    // The excise account's same-tenant guard watches a column that goes.
    await q.query(`
      DO $$ BEGIN
        EXECUTE format('DROP TRIGGER IF EXISTS %I ON "organization_settings"', 'tg_same_tenant_' || substr(md5('FK_organization_settings_excise_tax_payable'), 1, 24));
      END $$`);
    // Their checks and the excise account's foreign key go with them.
    await q.query(`ALTER TABLE "organization_settings" ${COLUMNS.map(([column]) => `DROP COLUMN "${column}"`).join(', ')}`);
    await q.query(`DROP TYPE "public"."organization_settings_exchange_rate_type_enum"`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TYPE "public"."organization_settings_exchange_rate_type_enum" AS ENUM('OFFICIAL', 'MARKET', 'BUY', 'SELL')`);
    await q.query(
      `ALTER TABLE "organization_settings" ${COLUMNS.map(
        ([column, type, notNull, fallback]) => `ADD "${column}" ${type}${fallback === null ? '' : ` DEFAULT ${fallback}`}${notNull ? ' NOT NULL' : ''}`,
      ).join(', ')}`,
    );
    for (const [name, definition] of CONSTRAINTS) {
      await q.query(`ALTER TABLE "organization_settings" ADD CONSTRAINT "${name}" ${definition}`);
    }
    await q.query(`SELECT virtex_install_same_tenant_guards()`);
    await previousVersionKeepsSettings(q);
  }
}

/** The 53 columns as the catalogue described them before this migration: name, type, NOT NULL, default. */
const COLUMNS: ReadonlyArray<readonly [column: string, type: string, notNull: boolean, fallback: string | null]> = [
  ['default_inventory_id', 'uuid', false, null],
  ['default_accounts_receivable_id', 'uuid', false, null],
  ['default_accounts_payable_id', 'uuid', false, null],
  ['default_sales_revenue_id', 'uuid', false, null],
  ['default_sales_tax_id', 'uuid', false, null],
  ['default_retained_earnings_account_id', 'uuid', false, null],
  ['default_forex_gain_loss_account_id', 'uuid', false, null],
  ['default_depreciation_expense_account_id', 'uuid', false, null],
  ['default_accumulated_depreciation_account_id', 'uuid', false, null],
  ['default_inflation_adjustment_account_id', 'uuid', false, null],
  ['default_intercompany_receivable_id', 'uuid', false, null],
  ['default_intercompany_payable_id', 'uuid', false, null],
  ['fiscal_archive_after_years', 'integer', true, '5'],
  ['default_purchase_tax_id', 'uuid', false, null],
  ['default_service_revenue_id', 'uuid', false, null],
  ['default_cost_of_goods_sold_id', 'uuid', false, null],
  ['default_sales_discounts_id', 'uuid', false, null],
  ['default_service_charge_payable_id', 'uuid', false, null],
  ['default_tax_withheld_receivable_id', 'uuid', false, null],
  ['default_tax_withheld_payable_id', 'uuid', false, null],
  ['default_cash_id', 'uuid', false, null],
  ['default_bank_id', 'uuid', false, null],
  ['default_bank_fees_account_id', 'uuid', false, null],
  ['exchange_rate_type', 'organization_settings_exchange_rate_type_enum', true, '\'OFFICIAL\'::organization_settings_exchange_rate_type_enum'],
  ['default_excise_tax_payable_id', 'uuid', false, null],
  ['fx_rate_tolerance', 'numeric(9,6)', true, '0.02'],
  ['fx_rate_max_age_days', 'integer', true, '10'],
  ['default_salary_expense_account_id', 'uuid', false, null],
  ['default_employer_contributions_expense_account_id', 'uuid', false, null],
  ['default_payroll_net_payable_account_id', 'uuid', false, null],
  ['default_pension_contributions_payable_account_id', 'uuid', false, null],
  ['default_health_contributions_payable_account_id', 'uuid', false, null],
  ['default_other_payroll_contributions_payable_account_id', 'uuid', false, null],
  ['default_payroll_tax_withholding_payable_account_id', 'uuid', false, null],
  ['default_customer_advances_account_id', 'uuid', false, null],
  ['default_opening_balance_equity_account_id', 'uuid', false, null],
  ['default_inventory_adjustment_account_id', 'uuid', false, null],
  ['require_mfa', 'boolean', true, 'false'],
  ['default_goods_received_not_invoiced_account_id', 'uuid', false, null],
  ['fiscal_emission_mode', 'character varying(16)', true, '\'BOTH\'::character varying'],
  ['ap_match_price_tolerance_bps', 'integer', true, '200'],
  ['po_receipt_over_tolerance_bps', 'integer', true, '0'],
  ['budget_control_mode', 'character varying(5)', true, '\'block\'::character varying'],
  ['budget_tolerance_bps', 'integer', true, '0'],
  ['collections_automatic_reminders', 'boolean', true, 'false'],
  ['collections_reminder_days', 'integer[]', true, '\'{-3,1,7,15,30}\'::integer[]'],
  ['default_unrealized_forex_gain_loss_account_id', 'uuid', false, null],
  ['max_future_posting_days', 'integer', true, '31'],
  ['inflation_adjustment_policy', 'character varying(16)', true, '\'NONE\'::character varying'],
  ['inflation_index_series_code', 'character varying(40)', false, null],
  ['default_depreciation_convention', 'character varying(20)', true, '\'FULL_MONTH\'::character varying'],
  ['default_giveaway_expense_account_id', 'uuid', false, null],
  ['return_dispensations', 'character varying(16)', true, '\'APPLY\'::character varying'],
];

/**
 * Their constraints. A check is written as the migration that created it wrote it: PostgreSQL stores
 * the parse of that text, and re-parsing what it prints back for an `IN` list stores another one,
 * equal in meaning and different in the catalogue.
 */
const CONSTRAINTS: ReadonlyArray<readonly [name: string, definition: string]> = [
  ['CHK_organization_settings_budget_control_mode', `CHECK ("budget_control_mode" IN ('block', 'warn', 'none'))`],
  ['CHK_organization_settings_budget_tolerance', 'CHECK (((budget_tolerance_bps >= 0) AND (budget_tolerance_bps <= 5000)))'],
  ['CHK_organization_settings_depreciation_convention', `CHECK ("default_depreciation_convention" IN ('FULL_MONTH', 'NEXT_MONTH', 'MID_MONTH', 'DAILY'))`],
  ['CHK_organization_settings_inflation_adjustment_policy', `CHECK ("inflation_adjustment_policy" IN ('NONE', 'YEAR_END', 'EVERY_PERIOD'))`],
  ['CHK_organization_settings_max_future_posting_days', 'CHECK (((max_future_posting_days >= 0) AND (max_future_posting_days <= 366)))'],
  ['CHK_organization_settings_po_receipt_over_tolerance', 'CHECK (((po_receipt_over_tolerance_bps >= 0) AND (po_receipt_over_tolerance_bps <= 5000)))'],
  ['CHK_organization_settings_reminder_days', `CHECK (cardinality("collections_reminder_days") BETWEEN 1 AND 8 AND -60 <= ALL ("collections_reminder_days") AND 365 >= ALL ("collections_reminder_days"))`],
  ['CK_organization_settings_fiscal_emission_mode', `CHECK ("fiscal_emission_mode" IN ('BOTH', 'ELECTRONIC', 'TRADITIONAL'))`],
  ['CK_organization_settings_return_dispensations', `CHECK ("return_dispensations" IN ('APPLY', 'IGNORE'))`],
  ['FK_organization_settings_excise_tax_payable', 'FOREIGN KEY (default_excise_tax_payable_id) REFERENCES accounts(id) ON DELETE SET NULL'],
];
