import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A document's currency is stated by whoever writes it — never assumed by the database.
 *
 * Seven columns still carried a currency as their default: `USD` on invoices, vendor bills,
 * customer payments and purchase orders, `DOP` on payroll runs, payslips and employee salaries.
 * Every writer in the product states the currency (the document's, or the company's base or payroll
 * currency resolved from its market), so a default only served a writer that forgot — and then
 * recorded a Dominican sale in dollars or a Mexican salary in pesos dominicanos, silently. Without
 * the default such an insert is refused, and each code is held to ISO 4217's shape. Rows that are
 * not are reported by table and id rather than rewritten.
 *
 * Continues 1790130300000-BaseCurrencyWithoutDefault, which did the same for the books' currency.
 */
const COLUMNS: ReadonlyArray<{ table: string; constraint: string; previous: string }> = [
  { table: 'invoices', constraint: 'CHK_invoices_currency_code', previous: 'USD' },
  { table: 'vendor_bills', constraint: 'CHK_vendor_bills_currency_code', previous: 'USD' },
  { table: 'customer_payments', constraint: 'CHK_customer_payments_currency_code', previous: 'USD' },
  { table: 'purchase_orders', constraint: 'CHK_purchase_orders_currency_code', previous: 'USD' },
  { table: 'payroll_runs', constraint: 'CHK_payroll_runs_currency_code', previous: 'DOP' },
  { table: 'payslips', constraint: 'CHK_payslips_currency_code', previous: 'DOP' },
  { table: 'employee_compensations', constraint: 'CHK_employee_compensations_currency_code', previous: 'DOP' },
];

export class DocumentCurrencyWithoutDefault1790130800000 implements MigrationInterface {
  name = 'DocumentCurrencyWithoutDefault1790130800000';

  public async up(q: QueryRunner): Promise<void> {
    const malformed: string[] = [];
    for (const { table } of COLUMNS) {
      // A lower-case code is the same code: normalised, not refused.
      await q.query(`UPDATE "${table}" SET "currency_code" = UPPER("currency_code") WHERE "currency_code" <> UPPER("currency_code")`);
      const rows: Array<{ id: string; currency_code: string | null }> = await q.query(
        `SELECT "id", "currency_code" FROM "${table}" WHERE "currency_code" IS NULL OR "currency_code" !~ '^[A-Z]{3}$' LIMIT 20`,
      );
      for (const row of rows) malformed.push(`${table} ${row.id} (${row.currency_code ?? 'null'})`);
    }
    if (malformed.length > 0) {
      throw new Error(`currency_code is not an ISO 4217 code for: ${malformed.join(', ')}. Correct them before migrating.`);
    }
    for (const { table, constraint } of COLUMNS) {
      await q.query(`ALTER TABLE "${table}" ALTER COLUMN "currency_code" DROP DEFAULT`);
      await q.query(`ALTER TABLE "${table}" ADD CONSTRAINT "${constraint}" CHECK ("currency_code" ~ '^[A-Z]{3}$')`);
    }
  }

  public async down(q: QueryRunner): Promise<void> {
    for (const { table, constraint, previous } of COLUMNS) {
      await q.query(`ALTER TABLE "${table}" DROP CONSTRAINT IF EXISTS "${constraint}"`);
      await q.query(`ALTER TABLE "${table}" ALTER COLUMN "currency_code" SET DEFAULT '${previous}'`);
    }
  }
}
