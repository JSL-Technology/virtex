import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The document-level terms a person states on an invoice are kept, not only their result.
 *
 * An invoice recorded the discount, the service charge and the withholding as amounts, never the
 * rates that produced them. A draft is rebuilt from what was stated every time it is edited, so
 * editing one silently dropped a 10 % document discount or a service charge: the edit screen had no
 * way to know they had been there. Quotes already keep `document_discount_rate`; invoices now keep
 * it too, with the service charge rate, and the withholding rates when they were stated against
 * the regime (with the reason that already lives in `withholding_override_reason`).
 *
 * Existing rows are filled from their amounts. Each recovered rate is the one that reproduces the
 * stored amount, rounded to four decimals (a percentage with two), which is how people state them.
 */
export class InvoiceStatedTerms1790131100000 implements MigrationInterface {
  name = 'InvoiceStatedTerms1790131100000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE "invoices"
        ADD COLUMN IF NOT EXISTS "document_discount_rate" numeric(7,6) NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS "service_charge_rate" numeric(7,6) NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS "withholding_override_tax_rate" numeric(7,6) NULL,
        ADD COLUMN IF NOT EXISTS "withholding_override_income_tax_rate" numeric(7,6) NULL`);

    await q.query(`
      WITH lines AS (
        SELECT "invoiceId" AS id,
               SUM("line_subtotal") AS subtotal,
               SUM("document_discount_amount") AS document_discount
          FROM "invoice_line_item"
         GROUP BY "invoiceId"
      )
      UPDATE "invoices" i SET
        "document_discount_rate" = CASE WHEN l.subtotal > 0
          THEN LEAST(ROUND(l.document_discount / l.subtotal, 4), 0.999999) ELSE 0 END,
        "service_charge_rate" = CASE WHEN l.subtotal - l.document_discount > 0
          THEN LEAST(ROUND(i."service_charge" / (l.subtotal - l.document_discount), 4), 0.5) ELSE 0 END,
        "withholding_override_tax_rate" = CASE WHEN i."withholding_override_reason" IS NOT NULL AND i."tax" > 0
          THEN LEAST(ROUND(i."tax_withheld" / i."tax", 4), 1) END,
        "withholding_override_income_tax_rate" = CASE WHEN i."withholding_override_reason" IS NOT NULL
          AND l.subtotal - l.document_discount > 0
          THEN LEAST(ROUND(i."income_tax_withheld" / (l.subtotal - l.document_discount), 4), 1) END
        FROM lines l
       WHERE l.id = i."id"`);

    await q.query(`
      ALTER TABLE "invoices"
        ADD CONSTRAINT "CHK_invoices_document_discount_rate" CHECK ("document_discount_rate" >= 0 AND "document_discount_rate" < 1),
        ADD CONSTRAINT "CHK_invoices_service_charge_rate" CHECK ("service_charge_rate" >= 0 AND "service_charge_rate" <= 0.5),
        ADD CONSTRAINT "CHK_invoices_withholding_override_rates" CHECK (
          ("withholding_override_tax_rate" IS NULL OR "withholding_override_tax_rate" BETWEEN 0 AND 1)
          AND ("withholding_override_income_tax_rate" IS NULL OR "withholding_override_income_tax_rate" BETWEEN 0 AND 1))`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE "invoices"
        DROP CONSTRAINT IF EXISTS "CHK_invoices_withholding_override_rates",
        DROP CONSTRAINT IF EXISTS "CHK_invoices_service_charge_rate",
        DROP CONSTRAINT IF EXISTS "CHK_invoices_document_discount_rate",
        DROP COLUMN IF EXISTS "withholding_override_income_tax_rate",
        DROP COLUMN IF EXISTS "withholding_override_tax_rate",
        DROP COLUMN IF EXISTS "service_charge_rate",
        DROP COLUMN IF EXISTS "document_discount_rate"`);
  }
}
