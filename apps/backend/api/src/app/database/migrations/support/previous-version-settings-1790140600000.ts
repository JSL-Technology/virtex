import { QueryRunner } from 'typeorm';

/**
 * The domains' settings tables of DomainOwnedSettings1790140600000, and the copy of their columns
 * `organization_settings` kept for the previous version. Shared with SettingsOnlyInTheirDomains1790202600000,
 * which retires the copy and whose down puts it back. Not in `migrations/`: TypeORM takes every function a
 * file there exports for a migration.
 */

export const TABLES = [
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

export const ACCOUNT_COLUMNS = [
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

/** Which columns of `organization_settings` each domain's table holds now, by the same name. */
export const DOMAIN_COLUMNS: ReadonlyArray<readonly [table: (typeof TABLES)[number], columns: readonly string[]]> = [
  ['account_defaults', ACCOUNT_COLUMNS],
  ['ledger_settings', ['exchange_rate_type', 'fx_rate_tolerance', 'fx_rate_max_age_days', 'max_future_posting_days', 'fiscal_archive_after_years', 'inflation_adjustment_policy', 'inflation_index_series_code']],
  ['fixed_asset_settings', ['default_depreciation_convention']],
  ['procurement_settings', ['ap_match_price_tolerance_bps', 'po_receipt_over_tolerance_bps']],
  ['budget_settings', ['budget_control_mode', 'budget_tolerance_bps']],
  ['collections_settings', ['collections_automatic_reminders', 'collections_reminder_days']],
  ['invoicing_settings', ['fiscal_emission_mode']],
  ['compliance_settings', ['return_dispensations']],
  ['security_policies', ['require_mfa']],
];

/** The one column whose type differs: each table has its own enum of the same four values. */
export const ENUM_COLUMN = 'exchange_rate_type';
export const intoDomain = (expression: string, column: string) =>
  column === ENUM_COLUMN ? `${expression}::text::"ledger_settings_exchange_rate_type_enum"` : expression;
export const intoSettings = (expression: string, column: string) =>
  column === ENUM_COLUMN ? `${expression}::text::"organization_settings_exchange_rate_type_enum"` : expression;
export const quoted = (columns: readonly string[], prefix = '') => columns.map((c) => `${prefix}"${c}"`).join(', ');

/**
 * `organization_settings` keeps the 53 columns the domains took, for the previous version, and the
 * database keeps them equal to the domains' tables whichever version writes.
 *
 * The previous version reads and writes these columns; this one reads and writes the domains'
 * tables. Both may run at once (a rolling deploy), and either may run alone over this schema (going
 * back to the previous image is how a bad release is undone). So:
 *
 *  - A change to these columns of `organization_settings` (the previous version) is written to the
 *    domain's row, which is created if the company had none. Only the domains whose columns changed
 *    are touched.
 *  - A change to a domain's row (this version) is written to `organization_settings`.
 *  - A new `organization_settings` row creates the domains' rows with its values, and never
 *    overwrites one that exists: a company this version created already has its own.
 *  - Each write compares before writing (IS DISTINCT FROM), so the echo of a change finds the other
 *    side equal and stops there: one round trip, never a loop.
 *  - A domain's row is written only while its company exists: deleting a company deletes both
 *    sides by cascade, and a row re-created for a company being deleted would fail its foreign key.
 *
 * The triggers run with the writer's rights: row-level security applies to both sides, and both
 * sides belong to the same company. The domains' tables are stricter (every default account is a
 * foreign key with the same-tenant guard; the ledger's bounds are CHECKs): a value the previous
 * version's API already refused is refused by the database too, and fails that version's write
 * instead of reaching the books.
 *
 * Retired with the columns by SettingsOnlyInTheirDomains1790202600000, whose down puts both back
 * with this same function.
 *
 * Limitation, documented in docs/operacion/releases-y-reversion.md: two people saving the same
 * company's settings at the same moment, one on each version, lock the two sides in opposite
 * order; PostgreSQL detects the deadlock within a second and rolls one of them back, which then
 * has to be saved again. Nothing is written half.
 */
export async function previousVersionKeepsSettings(q: QueryRunner): Promise<void> {
  const all = DOMAIN_COLUMNS.flatMap(([, columns]) => columns);

  // Both sides start equal. The domains' copy is the corrected one: the defaults that named an
  // account of no company's, or of another company's, were cleared there and only there.
  for (const [table, columns] of DOMAIN_COLUMNS) {
    await q.query(`
      UPDATE "organization_settings" s
         SET ${columns.map((c) => `"${c}" = ${intoSettings(`d."${c}"`, c)}`).join(', ')}
        FROM "${table}" d
       WHERE d."organization_id" = s."organization_id"
         AND ROW(${quoted(columns, 's.')}) IS DISTINCT FROM ROW(${columns.map((c) => intoSettings(`d."${c}"`, c)).join(', ')})`);
  }
  const companyExists = `
      PERFORM 1 FROM "organizations" WHERE "id" = NEW."organization_id";
      IF NOT FOUND THEN RETURN NULL; END IF;`;

  const onInsert = DOMAIN_COLUMNS.map(
    ([table, columns]) => `
      INSERT INTO "${table}" ("organization_id", ${quoted(columns)})
      VALUES (NEW."organization_id", ${columns.map((c) => intoDomain(`NEW."${c}"`, c)).join(', ')})
      ON CONFLICT ("organization_id") DO NOTHING;`,
  ).join('');
  // Only the columns that changed: a column the previous version did not touch may hold what the
  // domain already moved on from — an account deleted since, which the domain's foreign key cleared
  // and this column, with none, still names.
  const onUpdate = DOMAIN_COLUMNS.map(([table, columns]) => {
    const changed = (c: string) => `OLD."${c}" IS DISTINCT FROM NEW."${c}"`;
    return `
      IF ${columns.map(changed).join(' OR ')} THEN
        UPDATE "${table}" t
           SET ${columns.map((c) => `"${c}" = CASE WHEN ${changed(c)} THEN ${intoDomain(`NEW."${c}"`, c)} ELSE t."${c}" END`).join(', ')},
               "updated_at" = now()
         WHERE t."organization_id" = NEW."organization_id"
           AND (${columns.map((c) => `(${changed(c)} AND t."${c}" IS DISTINCT FROM ${intoDomain(`NEW."${c}"`, c)})`).join(' OR ')});
        IF NOT FOUND AND NOT EXISTS (SELECT 1 FROM "${table}" WHERE "organization_id" = NEW."organization_id") THEN
          INSERT INTO "${table}" ("organization_id", ${quoted(columns)})
          VALUES (NEW."organization_id", ${columns.map((c) => intoDomain(`NEW."${c}"`, c)).join(', ')})
          ON CONFLICT ("organization_id") DO NOTHING;
        END IF;
      END IF;`;
  }).join('');
  await q.query(`
    CREATE FUNCTION virtex_organization_settings_to_domains() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      ${companyExists}
      IF TG_OP = 'INSERT' THEN
        ${onInsert}
        RETURN NULL;
      END IF;
      ${onUpdate}
      RETURN NULL;
    END $$`);
  await q.query(`
    CREATE TRIGGER "tg_organization_settings_to_domains"
      AFTER INSERT OR UPDATE OF ${quoted(all)} ON "organization_settings"
      FOR EACH ROW EXECUTE FUNCTION virtex_organization_settings_to_domains()`);

  for (const [table, columns] of DOMAIN_COLUMNS) {
    await q.query(`
      CREATE FUNCTION virtex_${table}_to_organization_settings() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        UPDATE "organization_settings" s
           SET ${columns.map((c) => `"${c}" = ${intoSettings(`NEW."${c}"`, c)}`).join(', ')}
         WHERE s."organization_id" = NEW."organization_id"
           AND ROW(${quoted(columns, 's.')}) IS DISTINCT FROM ROW(${columns.map((c) => intoSettings(`NEW."${c}"`, c)).join(', ')});
        RETURN NULL;
      END $$`);
    await q.query(`
      CREATE TRIGGER "tg_${table}_to_organization_settings"
        AFTER INSERT OR UPDATE OF ${quoted(columns)} ON "${table}"
        FOR EACH ROW EXECUTE FUNCTION virtex_${table}_to_organization_settings()`);
  }

  // The catalogue says why each column is still here.
  for (const column of all) {
    await q.query(`COMMENT ON COLUMN "organization_settings"."${column}" IS 'Kept for the previous version, equal to its domain''s table by trigger; see tools/db/awaiting-removal.json.'`);
  }
}

/** Takes away what {@link previousVersionKeepsSettings} added. SettingsOnlyInTheirDomains1790202600000 runs it too. */
export async function dropPreviousVersionSettings(q: QueryRunner): Promise<void> {
  await q.query(`DROP TRIGGER IF EXISTS "tg_organization_settings_to_domains" ON "organization_settings"`);
  await q.query(`DROP FUNCTION IF EXISTS virtex_organization_settings_to_domains()`);
  for (const [table, columns] of DOMAIN_COLUMNS) {
    await q.query(`DROP TRIGGER IF EXISTS "tg_${table}_to_organization_settings" ON "${table}"`);
    await q.query(`DROP FUNCTION IF EXISTS virtex_${table}_to_organization_settings()`);
    for (const column of columns) await q.query(`COMMENT ON COLUMN "organization_settings"."${column}" IS NULL`);
  }
}
