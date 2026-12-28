import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Which documents are owed, for the queries that ask it and for the AI engine (audit 2026-12-27,
 * FU-07 and FU-54).
 *
 * - The credit notes of an invoice, found by the invoice: its balance is worked out from them every
 *   time one of its documents changes. Only a document that corrects another has one.
 * - Supplier bills by status, as invoices already were: what the company owes was read over all the
 *   bills it ever recorded.
 * - The engine's two views say which documents are owed. The cash projection used to guess it from
 *   the balance, and so paid the bills still waiting for approval or held by the three-way match.
 *   They also value the balance at the rate the document was booked at, as every other figure does.
 *
 * The columns are added at the end of each view, so the previous version of the engine still reads
 * them, and `balance_in_base_currency` keeps its name and type.
 */
export class OwedDocuments1790300000000 implements MigrationInterface {
  name = 'OwedDocuments1790300000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE INDEX "IDX_invoices_org_original" ON "invoices" ("organization_id", "original_invoice_id") WHERE "original_invoice_id" IS NOT NULL`,
    );
    await queryRunner.query(`CREATE INDEX "IDX_vendor_bills_org_status" ON "vendor_bills" ("organization_id", "status")`);
    await queryRunner.query(
      `CREATE OR REPLACE VIEW "ai_src_issued_invoices" WITH (security_invoker = true) AS ${invoices(
        BOOKED,
        `, (i."status"::text IN ('Pending', 'Partially Paid') AND i."balance" > 0) AS "owed"`,
      )}`,
    );
    await queryRunner.query(
      `CREATE OR REPLACE VIEW "ai_src_posted_bills" WITH (security_invoker = true) AS ${bills(
        BOOKED,
        `, (b."status"::text IN ('OPEN', 'PARTIALLY_PAID') AND b."balance" > 0) AS "owed"`,
      )}`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    // A view cannot lose a column in place: it is made again, with the ones that read it, and the
    // roles get them back.
    const readers: { name: string; definition: string }[] = await queryRunner.query(
      `SELECT name, pg_get_viewdef(name::regclass) AS definition FROM unnest($1::text[]) AS name`,
      [['ai_src_invoice_lines', 'ai_src_customer_receipts']],
    );
    for (const { name } of readers) await queryRunner.query(`DROP VIEW "${name}"`);
    await queryRunner.query(`DROP VIEW "ai_src_issued_invoices"`);
    await queryRunner.query(`DROP VIEW "ai_src_posted_bills"`);
    for (const { name, definition } of [
      { name: 'ai_src_issued_invoices', definition: invoices(BY_TOTALS, '') },
      { name: 'ai_src_posted_bills', definition: bills(BY_TOTALS, '') },
      ...readers,
    ]) {
      await queryRunner.query(`CREATE VIEW "${name}" WITH (security_invoker = true) AS ${definition}`);
      await queryRunner.query(grant(name));
    }
    await queryRunner.query(`DROP INDEX "IDX_vendor_bills_org_status"`);
    await queryRunner.query(`DROP INDEX "IDX_invoices_org_original"`);
  }
}

/** The rate the document was booked at. */
const BOOKED = (d: string): string => `${d}."exchange_rate"`;
/** The one the previous version worked out from the two totals. */
const BY_TOTALS = (d: string): string => `CASE WHEN ${d}."total" > 0 THEN ${d}."total_in_base_currency" / ${d}."total" ELSE 1 END`;

const invoices = (rate: (d: string) => string, owed: string): string => `
  SELECT i."organization_id", i."id", i."invoiceNumber" AS "invoice_number", i."issueDate" AS "issue_date",
         i."dueDate" AS "due_date", i."branch_id", i."customer_id", i."customerName" AS "customer_name",
         i."type"::text AS "type", i."total", i."total_in_base_currency", i."balance",
         (i."balance" * ${rate('i')}) AS "balance_in_base_currency",
         COALESCE(i."discount_total", 0) AS "discount_total", i."created_at",
         (SELECT COUNT(*) FROM "invoice_line_item" l WHERE l."invoiceId" = i."id") AS "line_count"${owed}
    FROM "invoices" i
   WHERE i."status"::text NOT IN ('Draft', 'Void') AND i."voided_at" IS NULL`;

const bills = (rate: (d: string) => string, owed: string): string => `
  SELECT b."organization_id", b."id", b."vendor_id", s."name" AS "vendor_name", b."supplier_fiscal_number", b."date",
         b."dueDate" AS "due_date", b."total", b."total_in_base_currency", b."balance",
         (b."balance" * ${rate('b')}) AS "balance_in_base_currency",
         b."branch_id", b."purchase_order_id"${owed}
    FROM "vendor_bills" b
    LEFT JOIN "suppliers" s ON s."id" = b."vendor_id"
   WHERE b."voided_at" IS NULL AND b."status"::text NOT IN ('VOID', 'REJECTED', 'DRAFT')`;

const grant = (view: string): string => `
  DO $$
  DECLARE reader text;
  BEGIN
    FOREACH reader IN ARRAY ARRAY['virtex_ai_engine', 'virtex_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = reader) THEN
        EXECUTE format('GRANT SELECT ON %I TO %I', '${view}', reader);
      END IF;
    END LOOP;
  END
  $$`;
