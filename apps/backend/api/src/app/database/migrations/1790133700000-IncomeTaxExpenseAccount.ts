import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The account of the year's income tax (5950) for the companies already provisioned.
 *
 * The opening chart had the liability («Impuesto sobre la Renta por Pagar», 2150) and not its
 * counterpart, so the tax of the year had nowhere of its own to be charged to. New companies get
 * the account from the chart template; this adds it to the ones that still keep that chart — the
 * template's own «other expenses» (5900) under its own expense group (5000) — and to nobody who
 * brought a chart of their own or already has an account for this tax. Idempotent.
 *
 * It does not refile the accounts a company opened for this tax under another category: that is the
 * company's classification. The IR-2 draft names them and says what to change.
 */
export class IncomeTaxExpenseAccount1790133700000 implements MigrationInterface {
  name = 'IncomeTaxExpenseAccount1790133700000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      WITH inserted AS (
        INSERT INTO "accounts"
          ("name", "type", "category", "nature", "isActive", "isPostable", "isSystemAccount",
           "parent_id", "organization_id", "version", "code")
        SELECT jsonb_build_object('es', 'Impuesto sobre la Renta', 'en', 'Income Tax Expense', 'pt', 'Despesa com IRPJ e CSLL'),
               'EXPENSE'::accounts_type_enum, 'INCOME_TAX_EXPENSE'::accounts_category_enum,
               'DEBIT'::accounts_nature_enum, true, true, false,
               other."parent_id", other."organization_id", 1, '5950'
          FROM "accounts" other
          JOIN "accounts" heading ON heading."id" = other."parent_id" AND heading."code" = '5000'
         WHERE other."code" = '5900'
           AND other."category" = 'NON_OPERATING_EXPENSE'
           AND (SELECT count(*) FROM "account_segments" s WHERE s."account_id" = other."id") = 1
           AND NOT EXISTS (
             SELECT 1 FROM "accounts" a
              WHERE a."organization_id" = other."organization_id"
                AND (a."code" = '5950'
                     OR (a."type" = 'EXPENSE' AND a."name"::text ~* '(impuesto (sobre|a) la renta|impuesto a las ganancias|\\misr\\M|income tax|irpj)'))
           )
        RETURNING "id"
      )
      INSERT INTO "account_segments" ("order", "value", "account_id")
      SELECT 0, '5950', "id" FROM inserted
    `);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`
      DELETE FROM "accounts" a
       WHERE a."code" = '5950' AND a."category" = 'INCOME_TAX_EXPENSE'
         AND NOT EXISTS (SELECT 1 FROM "journal_entry_lines" l WHERE l."account_id" = a."id")
    `);
  }
}
