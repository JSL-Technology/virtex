import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Each domain owns its own settings (ARQ-03, ADR-0040).
 *
 * `organization_settings` — a table of Identity — held the configuration of almost every domain:
 * thirty-six default accounts, the ledger's FX and closing policy, the depreciation convention, the
 * purchasing tolerances, the budget control, the collection reminders, the fiscal emission mode and
 * the MFA requirement, beside the brand colour. Every one of those domains depended on Identity to
 * read its own rules.
 *
 * Each group moves to a table its owner declares, keyed by the company (one row per company, by
 * construction):
 *
 *   account_defaults      chart-of-accounts   every default_*_id account
 *   ledger_settings       accounting          exchange-rate type, FX tolerance and age, future
 *                                             posting days, archive years, inflation restatement
 *   fixed_asset_settings  fixed-assets        default depreciation convention
 *   procurement_settings  procurement         price-match and receipt tolerances
 *   budget_settings       budgets             control mode and tolerance
 *   collections_settings  collections         automatic reminders and their days
 *   invoicing_settings    invoices            fiscal emission mode
 *   compliance_settings   compliance          whether the authority's dispensations from a filing are taken (R-19)
 *   security_policies     auth                require_mfa
 *
 * Every value is copied as it stands. Two things are made stricter on the way:
 *  - Every default account becomes a foreign key to `accounts` (ON DELETE SET NULL) with the
 *    same-tenant guard. Only the excise account was constrained; a default pointing at an account
 *    that no longer exists — or at another company's — is cleared, and the posting rule then falls
 *    back to the account the chart tags with the role, which is what it did for an empty column.
 *  - The bounds the API already enforced on the ledger's policies become CHECKs. A value outside
 *    them could only have been written by hand; it is brought to the nearest bound.
 * Both are reported (RAISE NOTICE) with how many rows they touched.
 *
 * `down` restores the columns, their constraints and their values.
 */
export class DomainOwnedSettings1790140600000 implements MigrationInterface {
  name = 'DomainOwnedSettings1790140600000';

  public async up(q: QueryRunner): Promise<void> {
    const setting = `NULLIF(current_setting('app.current_organization', true), '')`;
    const appRole = async (statement: string) => {
      await q.query(`
        DO $$ BEGIN
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN ${statement}; END IF;
        END $$`);
    };
    const keyed = (table: string) => `
        "organization_id" uuid NOT NULL,
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_${table}" PRIMARY KEY ("organization_id"),
        CONSTRAINT "FK_${table}_organization" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE`;

    // ── The tables ───────────────────────────────────────────────────────────────────────────────
    await q.query(`
      CREATE TABLE "account_defaults" (
        "default_inventory_id" uuid,
        "default_accounts_receivable_id" uuid,
        "default_accounts_payable_id" uuid,
        "default_sales_revenue_id" uuid,
        "default_sales_tax_id" uuid,
        "default_excise_tax_payable_id" uuid,
        "default_purchase_tax_id" uuid,
        "default_service_revenue_id" uuid,
        "default_cost_of_goods_sold_id" uuid,
        "default_sales_discounts_id" uuid,
        "default_service_charge_payable_id" uuid,
        "default_tax_withheld_receivable_id" uuid,
        "default_tax_withheld_payable_id" uuid,
        "default_cash_id" uuid,
        "default_bank_id" uuid,
        "default_retained_earnings_account_id" uuid,
        "default_customer_advances_account_id" uuid,
        "default_goods_received_not_invoiced_account_id" uuid,
        "default_opening_balance_equity_account_id" uuid,
        "default_inventory_adjustment_account_id" uuid,
        "default_forex_gain_loss_account_id" uuid,
        "default_unrealized_forex_gain_loss_account_id" uuid,
        "default_bank_fees_account_id" uuid,
        "default_depreciation_expense_account_id" uuid,
        "default_accumulated_depreciation_account_id" uuid,
        "default_inflation_adjustment_account_id" uuid,
        "default_salary_expense_account_id" uuid,
        "default_employer_contributions_expense_account_id" uuid,
        "default_payroll_net_payable_account_id" uuid,
        "default_pension_contributions_payable_account_id" uuid,
        "default_health_contributions_payable_account_id" uuid,
        "default_other_payroll_contributions_payable_account_id" uuid,
        "default_payroll_tax_withholding_payable_account_id" uuid,
        "default_intercompany_receivable_id" uuid,
        "default_intercompany_payable_id" uuid,
        "default_giveaway_expense_account_id" uuid,
        ${keyed('account_defaults')}
      )`);
    await q.query(`CREATE TYPE "ledger_settings_exchange_rate_type_enum" AS ENUM ('OFFICIAL', 'MARKET', 'BUY', 'SELL')`);
    await q.query(`
      CREATE TABLE "ledger_settings" (
        "exchange_rate_type" "ledger_settings_exchange_rate_type_enum" NOT NULL DEFAULT 'OFFICIAL',
        "fx_rate_tolerance" numeric(9,6) NOT NULL DEFAULT 0.02,
        "fx_rate_max_age_days" integer NOT NULL DEFAULT 10,
        "max_future_posting_days" integer NOT NULL DEFAULT 31,
        "fiscal_archive_after_years" integer NOT NULL DEFAULT 5,
        "inflation_adjustment_policy" character varying(16) NOT NULL DEFAULT 'NONE',
        "inflation_index_series_code" character varying(40),
        ${keyed('ledger_settings')}
      )`);
    await q.query(`
      CREATE TABLE "fixed_asset_settings" (
        "default_depreciation_convention" character varying(20) NOT NULL DEFAULT 'FULL_MONTH',
        ${keyed('fixed_asset_settings')}
      )`);
    await q.query(`
      CREATE TABLE "procurement_settings" (
        "ap_match_price_tolerance_bps" integer NOT NULL DEFAULT 200,
        "po_receipt_over_tolerance_bps" integer NOT NULL DEFAULT 0,
        ${keyed('procurement_settings')}
      )`);
    await q.query(`
      CREATE TABLE "budget_settings" (
        "budget_control_mode" character varying(5) NOT NULL DEFAULT 'block',
        "budget_tolerance_bps" integer NOT NULL DEFAULT 0,
        ${keyed('budget_settings')}
      )`);
    await q.query(`
      CREATE TABLE "collections_settings" (
        "collections_automatic_reminders" boolean NOT NULL DEFAULT false,
        "collections_reminder_days" integer array NOT NULL DEFAULT '{-3,1,7,15,30}',
        ${keyed('collections_settings')}
      )`);
    await q.query(`
      CREATE TABLE "invoicing_settings" (
        "fiscal_emission_mode" character varying(16) NOT NULL DEFAULT 'BOTH',
        ${keyed('invoicing_settings')}
      )`);
    await q.query(`
      CREATE TABLE "compliance_settings" (
        "return_dispensations" character varying(16) NOT NULL DEFAULT 'APPLY',
        ${keyed('compliance_settings')}
      )`);
    await q.query(`
      CREATE TABLE "security_policies" (
        "require_mfa" boolean NOT NULL DEFAULT false,
        ${keyed('security_policies')}
      )`);

    // ── The values, as they stand ────────────────────────────────────────────────────────────────
    await q.query(`
      INSERT INTO "account_defaults" ("organization_id", "default_inventory_id", "default_accounts_receivable_id", "default_accounts_payable_id", "default_sales_revenue_id", "default_sales_tax_id", "default_excise_tax_payable_id", "default_purchase_tax_id", "default_service_revenue_id", "default_cost_of_goods_sold_id", "default_sales_discounts_id", "default_service_charge_payable_id", "default_tax_withheld_receivable_id", "default_tax_withheld_payable_id", "default_cash_id", "default_bank_id", "default_retained_earnings_account_id", "default_customer_advances_account_id", "default_goods_received_not_invoiced_account_id", "default_opening_balance_equity_account_id", "default_inventory_adjustment_account_id", "default_forex_gain_loss_account_id", "default_unrealized_forex_gain_loss_account_id", "default_bank_fees_account_id", "default_depreciation_expense_account_id", "default_accumulated_depreciation_account_id", "default_inflation_adjustment_account_id", "default_salary_expense_account_id", "default_employer_contributions_expense_account_id", "default_payroll_net_payable_account_id", "default_pension_contributions_payable_account_id", "default_health_contributions_payable_account_id", "default_other_payroll_contributions_payable_account_id", "default_payroll_tax_withholding_payable_account_id", "default_intercompany_receivable_id", "default_intercompany_payable_id", "default_giveaway_expense_account_id")
      SELECT "organization_id", "default_inventory_id", "default_accounts_receivable_id", "default_accounts_payable_id", "default_sales_revenue_id", "default_sales_tax_id", "default_excise_tax_payable_id", "default_purchase_tax_id", "default_service_revenue_id", "default_cost_of_goods_sold_id", "default_sales_discounts_id", "default_service_charge_payable_id", "default_tax_withheld_receivable_id", "default_tax_withheld_payable_id", "default_cash_id", "default_bank_id", "default_retained_earnings_account_id", "default_customer_advances_account_id", "default_goods_received_not_invoiced_account_id", "default_opening_balance_equity_account_id", "default_inventory_adjustment_account_id", "default_forex_gain_loss_account_id", "default_unrealized_forex_gain_loss_account_id", "default_bank_fees_account_id", "default_depreciation_expense_account_id", "default_accumulated_depreciation_account_id", "default_inflation_adjustment_account_id", "default_salary_expense_account_id", "default_employer_contributions_expense_account_id", "default_payroll_net_payable_account_id", "default_pension_contributions_payable_account_id", "default_health_contributions_payable_account_id", "default_other_payroll_contributions_payable_account_id", "default_payroll_tax_withholding_payable_account_id", "default_intercompany_receivable_id", "default_intercompany_payable_id", "default_giveaway_expense_account_id" FROM "organization_settings"`);
    await q.query(`
      INSERT INTO "ledger_settings" ("organization_id", "exchange_rate_type", "fx_rate_tolerance", "fx_rate_max_age_days",
                                     "max_future_posting_days", "fiscal_archive_after_years", "inflation_adjustment_policy",
                                     "inflation_index_series_code")
      SELECT "organization_id", "exchange_rate_type"::text::"ledger_settings_exchange_rate_type_enum", "fx_rate_tolerance",
             "fx_rate_max_age_days", "max_future_posting_days", "fiscal_archive_after_years", "inflation_adjustment_policy",
             "inflation_index_series_code"
        FROM "organization_settings"`);
    await q.query(`
      INSERT INTO "fixed_asset_settings" ("organization_id", "default_depreciation_convention")
      SELECT "organization_id", "default_depreciation_convention" FROM "organization_settings"`);
    await q.query(`
      INSERT INTO "procurement_settings" ("organization_id", "ap_match_price_tolerance_bps", "po_receipt_over_tolerance_bps")
      SELECT "organization_id", "ap_match_price_tolerance_bps", "po_receipt_over_tolerance_bps" FROM "organization_settings"`);
    await q.query(`
      INSERT INTO "budget_settings" ("organization_id", "budget_control_mode", "budget_tolerance_bps")
      SELECT "organization_id", "budget_control_mode", "budget_tolerance_bps" FROM "organization_settings"`);
    await q.query(`
      INSERT INTO "collections_settings" ("organization_id", "collections_automatic_reminders", "collections_reminder_days")
      SELECT "organization_id", "collections_automatic_reminders", "collections_reminder_days" FROM "organization_settings"`);
    await q.query(`
      INSERT INTO "invoicing_settings" ("organization_id", "fiscal_emission_mode")
      SELECT "organization_id", "fiscal_emission_mode" FROM "organization_settings"`);
    await q.query(`
      INSERT INTO "compliance_settings" ("organization_id", "return_dispensations")
      SELECT "organization_id", "return_dispensations" FROM "organization_settings"`);
    await q.query(`
      INSERT INTO "security_policies" ("organization_id", "require_mfa")
      SELECT "organization_id", "require_mfa" FROM "organization_settings"`);

    // ── A default account that is not the company's account any more is cleared ──────────────────
    await q.query(`
      DO $$
      DECLARE
        col text;
        cleared integer;
        total integer := 0;
      BEGIN
        FOREACH col IN ARRAY ARRAY['default_inventory_id', 'default_accounts_receivable_id', 'default_accounts_payable_id', 'default_sales_revenue_id', 'default_sales_tax_id', 'default_excise_tax_payable_id', 'default_purchase_tax_id', 'default_service_revenue_id', 'default_cost_of_goods_sold_id', 'default_sales_discounts_id', 'default_service_charge_payable_id', 'default_tax_withheld_receivable_id', 'default_tax_withheld_payable_id', 'default_cash_id', 'default_bank_id', 'default_retained_earnings_account_id', 'default_customer_advances_account_id', 'default_goods_received_not_invoiced_account_id', 'default_opening_balance_equity_account_id', 'default_inventory_adjustment_account_id', 'default_forex_gain_loss_account_id', 'default_unrealized_forex_gain_loss_account_id', 'default_bank_fees_account_id', 'default_depreciation_expense_account_id', 'default_accumulated_depreciation_account_id', 'default_inflation_adjustment_account_id', 'default_salary_expense_account_id', 'default_employer_contributions_expense_account_id', 'default_payroll_net_payable_account_id', 'default_pension_contributions_payable_account_id', 'default_health_contributions_payable_account_id', 'default_other_payroll_contributions_payable_account_id', 'default_payroll_tax_withholding_payable_account_id', 'default_intercompany_receivable_id', 'default_intercompany_payable_id', 'default_giveaway_expense_account_id'] LOOP
          EXECUTE format(
            'UPDATE "account_defaults" d SET %1$I = NULL
              WHERE %1$I IS NOT NULL
                AND NOT EXISTS (SELECT 1 FROM "accounts" a WHERE a."id" = d.%1$I AND a."organization_id" = d."organization_id")',
            col);
          GET DIAGNOSTICS cleared = ROW_COUNT;
          total := total + cleared;
        END LOOP;
        IF total > 0 THEN
          RAISE NOTICE 'ARQ-03: % default account(s) pointed at an account that is not the company''s and were cleared', total;
        END IF;
      END $$`);
    for (const statement of [
      `ALTER TABLE "account_defaults" ADD CONSTRAINT "FK_account_defaults_inventory" FOREIGN KEY ("default_inventory_id") REFERENCES "accounts"("id") ON DELETE SET NULL`,
      `ALTER TABLE "account_defaults" ADD CONSTRAINT "FK_account_defaults_accounts_receivable" FOREIGN KEY ("default_accounts_receivable_id") REFERENCES "accounts"("id") ON DELETE SET NULL`,
      `ALTER TABLE "account_defaults" ADD CONSTRAINT "FK_account_defaults_accounts_payable" FOREIGN KEY ("default_accounts_payable_id") REFERENCES "accounts"("id") ON DELETE SET NULL`,
      `ALTER TABLE "account_defaults" ADD CONSTRAINT "FK_account_defaults_sales_revenue" FOREIGN KEY ("default_sales_revenue_id") REFERENCES "accounts"("id") ON DELETE SET NULL`,
      `ALTER TABLE "account_defaults" ADD CONSTRAINT "FK_account_defaults_sales_tax" FOREIGN KEY ("default_sales_tax_id") REFERENCES "accounts"("id") ON DELETE SET NULL`,
      `ALTER TABLE "account_defaults" ADD CONSTRAINT "FK_account_defaults_excise_tax_payable" FOREIGN KEY ("default_excise_tax_payable_id") REFERENCES "accounts"("id") ON DELETE SET NULL`,
      `ALTER TABLE "account_defaults" ADD CONSTRAINT "FK_account_defaults_purchase_tax" FOREIGN KEY ("default_purchase_tax_id") REFERENCES "accounts"("id") ON DELETE SET NULL`,
      `ALTER TABLE "account_defaults" ADD CONSTRAINT "FK_account_defaults_service_revenue" FOREIGN KEY ("default_service_revenue_id") REFERENCES "accounts"("id") ON DELETE SET NULL`,
      `ALTER TABLE "account_defaults" ADD CONSTRAINT "FK_account_defaults_cost_of_goods_sold" FOREIGN KEY ("default_cost_of_goods_sold_id") REFERENCES "accounts"("id") ON DELETE SET NULL`,
      `ALTER TABLE "account_defaults" ADD CONSTRAINT "FK_account_defaults_sales_discounts" FOREIGN KEY ("default_sales_discounts_id") REFERENCES "accounts"("id") ON DELETE SET NULL`,
      `ALTER TABLE "account_defaults" ADD CONSTRAINT "FK_account_defaults_service_charge_payable" FOREIGN KEY ("default_service_charge_payable_id") REFERENCES "accounts"("id") ON DELETE SET NULL`,
      `ALTER TABLE "account_defaults" ADD CONSTRAINT "FK_account_defaults_tax_withheld_receivable" FOREIGN KEY ("default_tax_withheld_receivable_id") REFERENCES "accounts"("id") ON DELETE SET NULL`,
      `ALTER TABLE "account_defaults" ADD CONSTRAINT "FK_account_defaults_tax_withheld_payable" FOREIGN KEY ("default_tax_withheld_payable_id") REFERENCES "accounts"("id") ON DELETE SET NULL`,
      `ALTER TABLE "account_defaults" ADD CONSTRAINT "FK_account_defaults_cash" FOREIGN KEY ("default_cash_id") REFERENCES "accounts"("id") ON DELETE SET NULL`,
      `ALTER TABLE "account_defaults" ADD CONSTRAINT "FK_account_defaults_bank" FOREIGN KEY ("default_bank_id") REFERENCES "accounts"("id") ON DELETE SET NULL`,
      `ALTER TABLE "account_defaults" ADD CONSTRAINT "FK_account_defaults_retained_earnings" FOREIGN KEY ("default_retained_earnings_account_id") REFERENCES "accounts"("id") ON DELETE SET NULL`,
      `ALTER TABLE "account_defaults" ADD CONSTRAINT "FK_account_defaults_customer_advances" FOREIGN KEY ("default_customer_advances_account_id") REFERENCES "accounts"("id") ON DELETE SET NULL`,
      `ALTER TABLE "account_defaults" ADD CONSTRAINT "FK_account_defaults_goods_received_not_invoiced" FOREIGN KEY ("default_goods_received_not_invoiced_account_id") REFERENCES "accounts"("id") ON DELETE SET NULL`,
      `ALTER TABLE "account_defaults" ADD CONSTRAINT "FK_account_defaults_opening_balance_equity" FOREIGN KEY ("default_opening_balance_equity_account_id") REFERENCES "accounts"("id") ON DELETE SET NULL`,
      `ALTER TABLE "account_defaults" ADD CONSTRAINT "FK_account_defaults_inventory_adjustment" FOREIGN KEY ("default_inventory_adjustment_account_id") REFERENCES "accounts"("id") ON DELETE SET NULL`,
      `ALTER TABLE "account_defaults" ADD CONSTRAINT "FK_account_defaults_forex_gain_loss" FOREIGN KEY ("default_forex_gain_loss_account_id") REFERENCES "accounts"("id") ON DELETE SET NULL`,
      `ALTER TABLE "account_defaults" ADD CONSTRAINT "FK_account_defaults_unrealized_forex_gain_loss" FOREIGN KEY ("default_unrealized_forex_gain_loss_account_id") REFERENCES "accounts"("id") ON DELETE SET NULL`,
      `ALTER TABLE "account_defaults" ADD CONSTRAINT "FK_account_defaults_bank_fees" FOREIGN KEY ("default_bank_fees_account_id") REFERENCES "accounts"("id") ON DELETE SET NULL`,
      `ALTER TABLE "account_defaults" ADD CONSTRAINT "FK_account_defaults_depreciation_expense" FOREIGN KEY ("default_depreciation_expense_account_id") REFERENCES "accounts"("id") ON DELETE SET NULL`,
      `ALTER TABLE "account_defaults" ADD CONSTRAINT "FK_account_defaults_accumulated_depreciation" FOREIGN KEY ("default_accumulated_depreciation_account_id") REFERENCES "accounts"("id") ON DELETE SET NULL`,
      `ALTER TABLE "account_defaults" ADD CONSTRAINT "FK_account_defaults_inflation_adjustment" FOREIGN KEY ("default_inflation_adjustment_account_id") REFERENCES "accounts"("id") ON DELETE SET NULL`,
      `ALTER TABLE "account_defaults" ADD CONSTRAINT "FK_account_defaults_salary_expense" FOREIGN KEY ("default_salary_expense_account_id") REFERENCES "accounts"("id") ON DELETE SET NULL`,
      `ALTER TABLE "account_defaults" ADD CONSTRAINT "FK_account_defaults_employer_contributions_expense" FOREIGN KEY ("default_employer_contributions_expense_account_id") REFERENCES "accounts"("id") ON DELETE SET NULL`,
      `ALTER TABLE "account_defaults" ADD CONSTRAINT "FK_account_defaults_payroll_net_payable" FOREIGN KEY ("default_payroll_net_payable_account_id") REFERENCES "accounts"("id") ON DELETE SET NULL`,
      `ALTER TABLE "account_defaults" ADD CONSTRAINT "FK_account_defaults_pension_contributions_payable" FOREIGN KEY ("default_pension_contributions_payable_account_id") REFERENCES "accounts"("id") ON DELETE SET NULL`,
      `ALTER TABLE "account_defaults" ADD CONSTRAINT "FK_account_defaults_health_contributions_payable" FOREIGN KEY ("default_health_contributions_payable_account_id") REFERENCES "accounts"("id") ON DELETE SET NULL`,
      `ALTER TABLE "account_defaults" ADD CONSTRAINT "FK_account_defaults_other_payroll_contributions_payable" FOREIGN KEY ("default_other_payroll_contributions_payable_account_id") REFERENCES "accounts"("id") ON DELETE SET NULL`,
      `ALTER TABLE "account_defaults" ADD CONSTRAINT "FK_account_defaults_payroll_tax_withholding_payable" FOREIGN KEY ("default_payroll_tax_withholding_payable_account_id") REFERENCES "accounts"("id") ON DELETE SET NULL`,
      `ALTER TABLE "account_defaults" ADD CONSTRAINT "FK_account_defaults_intercompany_receivable" FOREIGN KEY ("default_intercompany_receivable_id") REFERENCES "accounts"("id") ON DELETE SET NULL`,
      `ALTER TABLE "account_defaults" ADD CONSTRAINT "FK_account_defaults_intercompany_payable" FOREIGN KEY ("default_intercompany_payable_id") REFERENCES "accounts"("id") ON DELETE SET NULL`,
      `ALTER TABLE "account_defaults" ADD CONSTRAINT "FK_account_defaults_giveaway_expense" FOREIGN KEY ("default_giveaway_expense_account_id") REFERENCES "accounts"("id") ON DELETE SET NULL`,
    ]) {
      await q.query(statement);
    }

    // ── The bounds the API enforced, now held by the schema ──────────────────────────────────────
    await q.query(`
      DO $$
      DECLARE moved integer;
      BEGIN
        UPDATE "ledger_settings"
           SET "fiscal_archive_after_years" = least(30, greatest(5, "fiscal_archive_after_years")),
               "fx_rate_max_age_days" = least(90, greatest(0, "fx_rate_max_age_days")),
               "fx_rate_tolerance" = least(0.25, greatest(0, "fx_rate_tolerance"))
         WHERE "fiscal_archive_after_years" NOT BETWEEN 5 AND 30
            OR "fx_rate_max_age_days" NOT BETWEEN 0 AND 90
            OR "fx_rate_tolerance" NOT BETWEEN 0 AND 0.25;
        GET DIAGNOSTICS moved = ROW_COUNT;
        IF moved > 0 THEN
          RAISE NOTICE 'ARQ-03: % ledger setting row(s) held a value outside the bounds the API enforces and were brought to the nearest bound', moved;
        END IF;
      END $$`);
    for (const statement of [
      `ALTER TABLE "ledger_settings" ADD CONSTRAINT "CHK_ledger_settings_max_future_posting_days" CHECK ("max_future_posting_days" BETWEEN 0 AND 366)`,
      `ALTER TABLE "ledger_settings" ADD CONSTRAINT "CHK_ledger_settings_inflation_adjustment_policy" CHECK ("inflation_adjustment_policy" IN ('NONE', 'YEAR_END', 'EVERY_PERIOD'))`,
      `ALTER TABLE "ledger_settings" ADD CONSTRAINT "CHK_ledger_settings_fiscal_archive_after_years" CHECK ("fiscal_archive_after_years" BETWEEN 5 AND 30)`,
      `ALTER TABLE "ledger_settings" ADD CONSTRAINT "CHK_ledger_settings_fx_rate_max_age_days" CHECK ("fx_rate_max_age_days" BETWEEN 0 AND 90)`,
      `ALTER TABLE "ledger_settings" ADD CONSTRAINT "CHK_ledger_settings_fx_rate_tolerance" CHECK ("fx_rate_tolerance" BETWEEN 0 AND 0.25)`,
      `ALTER TABLE "fixed_asset_settings" ADD CONSTRAINT "CHK_fixed_asset_settings_depreciation_convention" CHECK ("default_depreciation_convention" IN ('FULL_MONTH', 'NEXT_MONTH', 'MID_MONTH', 'DAILY'))`,
      `ALTER TABLE "procurement_settings" ADD CONSTRAINT "CHK_procurement_settings_po_receipt_over_tolerance" CHECK ("po_receipt_over_tolerance_bps" BETWEEN 0 AND 5000)`,
      `ALTER TABLE "procurement_settings" ADD CONSTRAINT "CHK_procurement_settings_ap_match_price_tolerance" CHECK ("ap_match_price_tolerance_bps" BETWEEN 0 AND 5000)`,
      `ALTER TABLE "budget_settings" ADD CONSTRAINT "CHK_budget_settings_control_mode" CHECK ("budget_control_mode" IN ('block', 'warn', 'none'))`,
      `ALTER TABLE "budget_settings" ADD CONSTRAINT "CHK_budget_settings_tolerance" CHECK ("budget_tolerance_bps" BETWEEN 0 AND 5000)`,
      `ALTER TABLE "collections_settings" ADD CONSTRAINT "CHK_collections_settings_reminder_days" CHECK (cardinality("collections_reminder_days") BETWEEN 1 AND 8 AND -60 <= ALL ("collections_reminder_days") AND 365 >= ALL ("collections_reminder_days"))`,
      `ALTER TABLE "invoicing_settings" ADD CONSTRAINT "CHK_invoicing_settings_fiscal_emission_mode" CHECK ("fiscal_emission_mode" IN ('BOTH', 'ELECTRONIC', 'TRADITIONAL'))`,
      `ALTER TABLE "compliance_settings" ADD CONSTRAINT "CHK_compliance_settings_return_dispensations" CHECK ("return_dispensations" IN ('APPLY', 'IGNORE'))`,
    ]) {
      await q.query(statement);
    }

    // ── Tenancy: after the copy, which runs with no tenant ───────────────────────────────────────
    for (const table of TABLES) {
      await q.query(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY`);
      await q.query(`ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY`);
      await q.query(`
        CREATE POLICY tenant_isolation ON "${table}"
          USING ("organization_id" = ${setting}::uuid)
          WITH CHECK ("organization_id" = ${setting}::uuid)`);
      await appRole(`GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "${table}" TO virtex_app`);
    }
    // No default account may point at another company's account.
    await q.query(`SELECT virtex_install_same_tenant_guards()`);
    // The schema's owner maintains every company's rows of the new tables too, as of every other
    // table under row-level security (SchemaOwnerMaintainsEveryRow1790134400000; verify:rls).
    await q.query(`SELECT virtex_let_owner_maintain()`);

    // ── What Identity no longer holds ─────────────────────────────────────────────────────────────
    for (const constraint of OLD_CHECKS) {
      await q.query(`ALTER TABLE "organization_settings" DROP CONSTRAINT IF EXISTS "${constraint}"`);
    }
    await q.query(`ALTER TABLE "organization_settings" DROP CONSTRAINT IF EXISTS "FK_organization_settings_excise_tax_payable"`);
    // The same-tenant guard of the excise column is a trigger on that column: it goes with it.
    await q.query(`
      DO $$
      DECLARE t record;
      BEGIN
        FOR t IN
          SELECT tg.tgname FROM pg_trigger tg JOIN pg_class c ON c.oid = tg.tgrelid
           WHERE c.relname = 'organization_settings' AND NOT tg.tgisinternal AND tg.tgname LIKE 'tg_same_tenant_%'
        LOOP
          EXECUTE format('DROP TRIGGER %I ON "organization_settings"', t.tgname);
        END LOOP;
      END $$`);
    for (const column of [...ACCOUNT_COLUMNS, ...POLICY_COLUMNS]) {
      await q.query(`ALTER TABLE "organization_settings" DROP COLUMN "${column}"`);
    }
    await q.query(`DROP TYPE IF EXISTS "organization_settings_exchange_rate_type_enum"`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TYPE "organization_settings_exchange_rate_type_enum" AS ENUM ('OFFICIAL', 'MARKET', 'BUY', 'SELL')`);
    for (const column of ACCOUNT_COLUMNS) {
      await q.query(`ALTER TABLE "organization_settings" ADD "${column}" uuid`);
    }
    await q.query(`
      ALTER TABLE "organization_settings"
        ADD "exchange_rate_type" "organization_settings_exchange_rate_type_enum" NOT NULL DEFAULT 'OFFICIAL',
        ADD "fx_rate_tolerance" numeric(9,6) NOT NULL DEFAULT 0.02,
        ADD "fx_rate_max_age_days" integer NOT NULL DEFAULT 10,
        ADD "max_future_posting_days" integer NOT NULL DEFAULT 31,
        ADD "fiscal_archive_after_years" integer NOT NULL DEFAULT 5,
        ADD "inflation_adjustment_policy" character varying(16) NOT NULL DEFAULT 'NONE',
        ADD "inflation_index_series_code" character varying(40),
        ADD "default_depreciation_convention" character varying(20) NOT NULL DEFAULT 'FULL_MONTH',
        ADD "ap_match_price_tolerance_bps" integer NOT NULL DEFAULT 200,
        ADD "po_receipt_over_tolerance_bps" integer NOT NULL DEFAULT 0,
        ADD "budget_control_mode" character varying(5) NOT NULL DEFAULT 'block',
        ADD "budget_tolerance_bps" integer NOT NULL DEFAULT 0,
        ADD "collections_automatic_reminders" boolean NOT NULL DEFAULT false,
        ADD "collections_reminder_days" integer array NOT NULL DEFAULT '{-3,1,7,15,30}',
        ADD "fiscal_emission_mode" character varying(16) NOT NULL DEFAULT 'BOTH',
        ADD "return_dispensations" character varying(16) NOT NULL DEFAULT 'APPLY',
        ADD "require_mfa" boolean NOT NULL DEFAULT false`);

    await q.query(`
      UPDATE "organization_settings" s SET "default_inventory_id" = d."default_inventory_id", "default_accounts_receivable_id" = d."default_accounts_receivable_id", "default_accounts_payable_id" = d."default_accounts_payable_id", "default_sales_revenue_id" = d."default_sales_revenue_id", "default_sales_tax_id" = d."default_sales_tax_id", "default_excise_tax_payable_id" = d."default_excise_tax_payable_id", "default_purchase_tax_id" = d."default_purchase_tax_id", "default_service_revenue_id" = d."default_service_revenue_id", "default_cost_of_goods_sold_id" = d."default_cost_of_goods_sold_id", "default_sales_discounts_id" = d."default_sales_discounts_id", "default_service_charge_payable_id" = d."default_service_charge_payable_id", "default_tax_withheld_receivable_id" = d."default_tax_withheld_receivable_id", "default_tax_withheld_payable_id" = d."default_tax_withheld_payable_id", "default_cash_id" = d."default_cash_id", "default_bank_id" = d."default_bank_id", "default_retained_earnings_account_id" = d."default_retained_earnings_account_id", "default_customer_advances_account_id" = d."default_customer_advances_account_id", "default_goods_received_not_invoiced_account_id" = d."default_goods_received_not_invoiced_account_id", "default_opening_balance_equity_account_id" = d."default_opening_balance_equity_account_id", "default_inventory_adjustment_account_id" = d."default_inventory_adjustment_account_id", "default_forex_gain_loss_account_id" = d."default_forex_gain_loss_account_id", "default_unrealized_forex_gain_loss_account_id" = d."default_unrealized_forex_gain_loss_account_id", "default_bank_fees_account_id" = d."default_bank_fees_account_id", "default_depreciation_expense_account_id" = d."default_depreciation_expense_account_id", "default_accumulated_depreciation_account_id" = d."default_accumulated_depreciation_account_id", "default_inflation_adjustment_account_id" = d."default_inflation_adjustment_account_id", "default_salary_expense_account_id" = d."default_salary_expense_account_id", "default_employer_contributions_expense_account_id" = d."default_employer_contributions_expense_account_id", "default_payroll_net_payable_account_id" = d."default_payroll_net_payable_account_id", "default_pension_contributions_payable_account_id" = d."default_pension_contributions_payable_account_id", "default_health_contributions_payable_account_id" = d."default_health_contributions_payable_account_id", "default_other_payroll_contributions_payable_account_id" = d."default_other_payroll_contributions_payable_account_id", "default_payroll_tax_withholding_payable_account_id" = d."default_payroll_tax_withholding_payable_account_id", "default_intercompany_receivable_id" = d."default_intercompany_receivable_id", "default_intercompany_payable_id" = d."default_intercompany_payable_id", "default_giveaway_expense_account_id" = d."default_giveaway_expense_account_id"
        FROM "account_defaults" d WHERE d."organization_id" = s."organization_id"`);
    await q.query(`
      UPDATE "organization_settings" s
         SET "exchange_rate_type" = l."exchange_rate_type"::text::"organization_settings_exchange_rate_type_enum",
             "fx_rate_tolerance" = l."fx_rate_tolerance", "fx_rate_max_age_days" = l."fx_rate_max_age_days",
             "max_future_posting_days" = l."max_future_posting_days", "fiscal_archive_after_years" = l."fiscal_archive_after_years",
             "inflation_adjustment_policy" = l."inflation_adjustment_policy", "inflation_index_series_code" = l."inflation_index_series_code"
        FROM "ledger_settings" l WHERE l."organization_id" = s."organization_id"`);
    await q.query(`UPDATE "organization_settings" s SET "default_depreciation_convention" = f."default_depreciation_convention" FROM "fixed_asset_settings" f WHERE f."organization_id" = s."organization_id"`);
    await q.query(`UPDATE "organization_settings" s SET "ap_match_price_tolerance_bps" = p."ap_match_price_tolerance_bps", "po_receipt_over_tolerance_bps" = p."po_receipt_over_tolerance_bps" FROM "procurement_settings" p WHERE p."organization_id" = s."organization_id"`);
    await q.query(`UPDATE "organization_settings" s SET "budget_control_mode" = b."budget_control_mode", "budget_tolerance_bps" = b."budget_tolerance_bps" FROM "budget_settings" b WHERE b."organization_id" = s."organization_id"`);
    await q.query(`UPDATE "organization_settings" s SET "collections_automatic_reminders" = c."collections_automatic_reminders", "collections_reminder_days" = c."collections_reminder_days" FROM "collections_settings" c WHERE c."organization_id" = s."organization_id"`);
    await q.query(`UPDATE "organization_settings" s SET "fiscal_emission_mode" = i."fiscal_emission_mode" FROM "invoicing_settings" i WHERE i."organization_id" = s."organization_id"`);
    await q.query(`UPDATE "organization_settings" s SET "return_dispensations" = c."return_dispensations" FROM "compliance_settings" c WHERE c."organization_id" = s."organization_id"`);
    await q.query(`UPDATE "organization_settings" s SET "require_mfa" = p."require_mfa" FROM "security_policies" p WHERE p."organization_id" = s."organization_id"`);

    await q.query(`ALTER TABLE "organization_settings" ADD CONSTRAINT "FK_organization_settings_excise_tax_payable" FOREIGN KEY ("default_excise_tax_payable_id") REFERENCES "accounts"("id") ON DELETE SET NULL`);
    await q.query(`ALTER TABLE "organization_settings" ADD CONSTRAINT "CK_organization_settings_fiscal_emission_mode" CHECK ("fiscal_emission_mode" IN ('BOTH', 'ELECTRONIC', 'TRADITIONAL'))`);
    await q.query(`ALTER TABLE "organization_settings" ADD CONSTRAINT "CK_organization_settings_return_dispensations" CHECK ("return_dispensations" IN ('APPLY', 'IGNORE'))`);
    await q.query(`ALTER TABLE "organization_settings" ADD CONSTRAINT "CHK_organization_settings_po_receipt_over_tolerance" CHECK ("po_receipt_over_tolerance_bps" BETWEEN 0 AND 5000)`);
    await q.query(`ALTER TABLE "organization_settings" ADD CONSTRAINT "CHK_organization_settings_budget_control_mode" CHECK ("budget_control_mode" IN ('block', 'warn', 'none'))`);
    await q.query(`ALTER TABLE "organization_settings" ADD CONSTRAINT "CHK_organization_settings_budget_tolerance" CHECK ("budget_tolerance_bps" BETWEEN 0 AND 5000)`);
    await q.query(`ALTER TABLE "organization_settings" ADD CONSTRAINT "CHK_organization_settings_max_future_posting_days" CHECK ("max_future_posting_days" BETWEEN 0 AND 366)`);
    await q.query(`ALTER TABLE "organization_settings" ADD CONSTRAINT "CHK_organization_settings_inflation_adjustment_policy" CHECK ("inflation_adjustment_policy" IN ('NONE', 'YEAR_END', 'EVERY_PERIOD'))`);
    await q.query(`ALTER TABLE "organization_settings" ADD CONSTRAINT "CHK_organization_settings_depreciation_convention" CHECK ("default_depreciation_convention" IN ('FULL_MONTH', 'NEXT_MONTH', 'MID_MONTH', 'DAILY'))`);
    await q.query(`ALTER TABLE "organization_settings" ADD CONSTRAINT "CHK_organization_settings_reminder_days" CHECK (cardinality("collections_reminder_days") BETWEEN 1 AND 8 AND -60 <= ALL ("collections_reminder_days") AND 365 >= ALL ("collections_reminder_days"))`);

    for (const table of [...TABLES].reverse()) {
      await q.query(`DROP TABLE "${table}"`);
    }
    await q.query(`DROP TYPE "ledger_settings_exchange_rate_type_enum"`);
    await q.query(`SELECT virtex_install_same_tenant_guards()`);
  }
}

const TABLES = [
  'account_defaults',
  'ledger_settings',
  'fixed_asset_settings',
  'procurement_settings',
  'budget_settings',
  'collections_settings',
  'invoicing_settings',
  'compliance_settings',
  'security_policies',
] as const;

const ACCOUNT_COLUMNS = [
  'default_inventory_id',
  'default_accounts_receivable_id',
  'default_accounts_payable_id',
  'default_sales_revenue_id',
  'default_sales_tax_id',
  'default_excise_tax_payable_id',
  'default_purchase_tax_id',
  'default_service_revenue_id',
  'default_cost_of_goods_sold_id',
  'default_sales_discounts_id',
  'default_service_charge_payable_id',
  'default_tax_withheld_receivable_id',
  'default_tax_withheld_payable_id',
  'default_cash_id',
  'default_bank_id',
  'default_retained_earnings_account_id',
  'default_customer_advances_account_id',
  'default_goods_received_not_invoiced_account_id',
  'default_opening_balance_equity_account_id',
  'default_inventory_adjustment_account_id',
  'default_forex_gain_loss_account_id',
  'default_unrealized_forex_gain_loss_account_id',
  'default_bank_fees_account_id',
  'default_depreciation_expense_account_id',
  'default_accumulated_depreciation_account_id',
  'default_inflation_adjustment_account_id',
  'default_salary_expense_account_id',
  'default_employer_contributions_expense_account_id',
  'default_payroll_net_payable_account_id',
  'default_pension_contributions_payable_account_id',
  'default_health_contributions_payable_account_id',
  'default_other_payroll_contributions_payable_account_id',
  'default_payroll_tax_withholding_payable_account_id',
  'default_intercompany_receivable_id',
  'default_intercompany_payable_id',
  'default_giveaway_expense_account_id',
] as const;

const POLICY_COLUMNS = [
  'exchange_rate_type',
  'fx_rate_tolerance',
  'fx_rate_max_age_days',
  'max_future_posting_days',
  'fiscal_archive_after_years',
  'inflation_adjustment_policy',
  'inflation_index_series_code',
  'default_depreciation_convention',
  'ap_match_price_tolerance_bps',
  'po_receipt_over_tolerance_bps',
  'budget_control_mode',
  'budget_tolerance_bps',
  'collections_automatic_reminders',
  'collections_reminder_days',
  'fiscal_emission_mode',
  'return_dispensations',
  'require_mfa',
] as const;

const OLD_CHECKS = [
  'CK_organization_settings_fiscal_emission_mode',
  'CK_organization_settings_return_dispensations',
  'CHK_organization_settings_po_receipt_over_tolerance',
  'CHK_organization_settings_budget_control_mode',
  'CHK_organization_settings_budget_tolerance',
  'CHK_organization_settings_max_future_posting_days',
  'CHK_organization_settings_inflation_adjustment_policy',
  'CHK_organization_settings_depreciation_convention',
  'CHK_organization_settings_reminder_days',
] as const;
