import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A company's books' currency, and the currency of a statutory payroll amount, are stated — never
 * assumed by the database.
 *
 * `organization_settings.base_currency` defaulted to `USD` and `payroll_statutory_references
 * .currency_code` to `DOP`. Every writer states both (provisioning writes the market's currency;
 * the payroll parameters screen the country's), so a default only ever served a writer that forgot
 * — and then filed a Dominican company's books in dollars, or a Guatemalan minimum wage in pesos.
 * Without the default such an insert is refused. The codes are also held to ISO 4217's shape; a
 * row that is not is reported by name rather than rewritten.
 */
export class BaseCurrencyWithoutDefault1790130300000 implements MigrationInterface {
  name = 'BaseCurrencyWithoutDefault1790130300000';

  public async up(q: QueryRunner): Promise<void> {
    const malformed: Array<{ organization_id: string; base_currency: string }> = await q.query(
      `SELECT "organization_id", "base_currency" FROM "organization_settings" WHERE "base_currency" !~ '^[A-Z]{3}$'`,
    );
    if (malformed.length > 0) {
      throw new Error(
        `organization_settings.base_currency is not an ISO 4217 code for: ${malformed
          .map((row) => `${row.organization_id} (${row.base_currency})`)
          .join(', ')}. Correct them before migrating.`,
      );
    }
    await q.query(`ALTER TABLE "organization_settings" ALTER COLUMN "base_currency" DROP DEFAULT`);
    await q.query(
      `ALTER TABLE "organization_settings" ADD CONSTRAINT "CHK_organization_settings_base_currency" CHECK ("base_currency" ~ '^[A-Z]{3}$')`,
    );
    await q.query(`UPDATE "payroll_statutory_references" SET "currency_code" = UPPER("currency_code") WHERE "currency_code" <> UPPER("currency_code")`);
    await q.query(`ALTER TABLE "payroll_statutory_references" ALTER COLUMN "currency_code" DROP DEFAULT`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "payroll_statutory_references" ALTER COLUMN "currency_code" SET DEFAULT 'DOP'`);
    await q.query(`ALTER TABLE "organization_settings" DROP CONSTRAINT IF EXISTS "CHK_organization_settings_base_currency"`);
    await q.query(`ALTER TABLE "organization_settings" ALTER COLUMN "base_currency" SET DEFAULT 'USD'`);
  }
}
