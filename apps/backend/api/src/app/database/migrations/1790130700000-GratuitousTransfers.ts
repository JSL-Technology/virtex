import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Deliveries free of charge (audit 2026-12-13, F-07).
 *
 * The Dominican Código Tributario makes a gratuitous transfer of goods a transfer for the ITBIS
 * (art. 336.2) and demands a comprobante for it (art. 50.k); the Formato e-CF gives it TipoPago 3.
 * The product could only issue a sale, so a sample or a gift went out either as a sale at price
 * zero — no value stated, no tax declared — or as a sale the customer was then said to owe.
 *
 * 1. `invoices.consideration`: ONEROUS (every document there is) or GRATUITOUS, with a CHECK that a
 *    gratuitous one is owed by nobody.
 * 2. The account the goods and the tax they bear are charged to (5350, expense), added to tenants
 *    that already exist in the language their books are kept in, and the settings column that
 *    points at it. New tenants get it from the chart template. Idempotent.
 */
export class GratuitousTransfers1790130700000 implements MigrationInterface {
  name = 'GratuitousTransfers1790130700000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "invoices" ADD COLUMN IF NOT EXISTS "consideration" varchar(16) NOT NULL DEFAULT 'ONEROUS'`);
    await q.query(
      `ALTER TABLE "invoices" ADD CONSTRAINT "CHK_invoices_consideration" CHECK ("consideration" IN ('ONEROUS', 'GRATUITOUS'))`,
    );
    await q.query(
      `ALTER TABLE "invoices" ADD CONSTRAINT "CHK_invoices_gratuitous_owes_nothing"
         CHECK ("consideration" <> 'GRATUITOUS' OR ("net_receivable" = 0 AND "balance" = 0 AND "service_charge" = 0 AND "tax_withheld" = 0 AND "income_tax_withheld" = 0))`,
    );

    await q.query(`
      ALTER TABLE "organization_settings"
        ADD COLUMN IF NOT EXISTS "default_giveaway_expense_account_id" uuid
    `);

    // `books_language` is null on tenants created before it existed; those were all Spanish.
    const name = `
      CASE COALESCE(o."books_language", 'es')
        WHEN 'pt' THEN jsonb_build_object('pt', 'Brindes e Amostras Entregues')
        WHEN 'en' THEN jsonb_build_object('en', 'Gifts and Samples Given Away')
        ELSE jsonb_build_object('es', 'Obsequios y Muestras Entregados')
      END`;

    // Hung off the same parent as cost of goods sold, so it lands in each tenant's expense group.
    await q.query(`
      WITH inserted AS (
        INSERT INTO "accounts"
          ("name", "type", "category", "nature", "isActive", "isPostable", "isSystemAccount",
           "parent_id", "organization_id", "system_role", "version", "code")
        SELECT ${name}, 'EXPENSE'::accounts_type_enum,
               'OPERATING_EXPENSE'::accounts_category_enum, 'DEBIT'::accounts_nature_enum,
               true, true, false,
               sibling."parent_id", o."id", 'GIVEAWAY_EXPENSE', 1, '5350'
        FROM "organizations" o
        JOIN "accounts" sibling
          ON sibling."organization_id" = o."id" AND sibling."system_role" = 'COST_OF_GOODS_SOLD'
        WHERE NOT EXISTS (
          SELECT 1 FROM "accounts" a
          WHERE a."organization_id" = o."id" AND a."system_role" = 'GIVEAWAY_EXPENSE'
        )
        AND NOT EXISTS (
          SELECT 1 FROM "accounts" a WHERE a."organization_id" = o."id" AND a."code" = '5350'
        )
        RETURNING "id"
      )
      INSERT INTO "account_segments" ("order", "value", "account_id")
      SELECT 0, '5350', "id" FROM inserted
    `);

    await q.query(`
      UPDATE "organization_settings" s
      SET "default_giveaway_expense_account_id" = a."id"
      FROM "accounts" a
      WHERE a."organization_id" = s."organization_id"
        AND a."system_role" = 'GIVEAWAY_EXPENSE'
        AND s."default_giveaway_expense_account_id" IS NULL
    `);
  }

  public async down(q: QueryRunner): Promise<void> {
    const gratuitous = await q.query(`SELECT count(*)::int AS n FROM "invoices" WHERE "consideration" = 'GRATUITOUS'`);
    if (Number(gratuitous[0]?.n ?? 0) > 0) {
      throw new Error(
        `GratuitousTransfers: ${gratuitous[0].n} documento(s) gratuitos emitidos; revertir borraría qué son. Nada se revirtió.`,
      );
    }
    await q.query(`ALTER TABLE "invoices" DROP CONSTRAINT IF EXISTS "CHK_invoices_gratuitous_owes_nothing"`);
    await q.query(`ALTER TABLE "invoices" DROP CONSTRAINT IF EXISTS "CHK_invoices_consideration"`);
    await q.query(`ALTER TABLE "invoices" DROP COLUMN IF EXISTS "consideration"`);
    await q.query(`ALTER TABLE "organization_settings" DROP COLUMN IF EXISTS "default_giveaway_expense_account_id"`);
    await q.query(`
      DELETE FROM "accounts" a
      WHERE a."system_role" = 'GIVEAWAY_EXPENSE'
        AND NOT EXISTS (SELECT 1 FROM "journal_entry_lines" l WHERE l."account_id" = a."id")
    `);
  }
}
