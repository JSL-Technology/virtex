import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A supplier bill backed by a document the COMPANY issues — the Dominican E41, E43 or E47 (QA-01).
 *
 * `self_issued_document_type` says which, chosen when the bill is entered. The number is drawn from
 * the company's own range when the bill is posted and written in `supplier_fiscal_number`, where the
 * 606, the IT-1 and every screen read the bill's document whoever issued it; the consecutive and the
 * series it was drawn as, and the date its authorisation expires, are kept apart, as an invoice's
 * are. Three rules hold in the database, not only in the service:
 *
 * - a consecutive belongs to a self-issued bill, and comes with its series and its number;
 * - a self-issued bill in the books has its number: posting one without it is the purchase with no
 *   document this exists to prevent;
 * - before that it has none: the number is drawn, never typed.
 *
 * `issued_elsewhere` says that the number of such a document, typed on a bill, belongs to one the
 * company already issued with another system. Nobody said it of the bills that exist, so it starts
 * false: a draft holding a typed E41 is asked about when it is submitted.
 *
 * One live bill per consecutive: a voided bill keeps the number it carried, which the authority may
 * not have spent and the next document may take.
 */
export class SelfIssuedVendorBills1790132700000 implements MigrationInterface {
  name = 'SelfIssuedVendorBills1790132700000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE "vendor_bills"
        ADD COLUMN "self_issued_document_type" character varying(8) NULL,
        ADD COLUMN "issued_elsewhere" boolean NOT NULL DEFAULT false,
        ADD COLUMN "fiscal_sequence" bigint NULL,
        ADD COLUMN "fiscal_series" character varying(16) NULL,
        ADD COLUMN "fiscal_number_expires_on" date NULL
    `);
    await q.query(`
      ALTER TABLE "vendor_bills"
        ADD CONSTRAINT "CHK_vendor_bills_fiscal_sequence"
        CHECK ("fiscal_sequence" IS NULL OR num_nonnulls("self_issued_document_type", "fiscal_series", "supplier_fiscal_number") = 3)
    `);
    await q.query(`
      ALTER TABLE "vendor_bills"
        ADD CONSTRAINT "CHK_vendor_bills_self_issued_posted"
        CHECK ("self_issued_document_type" IS NULL OR "status" NOT IN ('OPEN', 'PARTIALLY_PAID', 'PAID') OR "fiscal_sequence" IS NOT NULL)
    `);
    await q.query(`
      ALTER TABLE "vendor_bills"
        ADD CONSTRAINT "CHK_vendor_bills_self_issued_number_drawn"
        CHECK ("self_issued_document_type" IS NULL OR "fiscal_sequence" IS NOT NULL OR "supplier_fiscal_number" IS NULL)
    `);
    await q.query(`
      CREATE UNIQUE INDEX "UQ_vendor_bills_fiscal_sequence"
        ON "vendor_bills" ("organization_id", "self_issued_document_type", "fiscal_series", "fiscal_sequence")
        WHERE "fiscal_sequence" IS NOT NULL AND "status" NOT IN ('VOID', 'REJECTED')
    `);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX "UQ_vendor_bills_fiscal_sequence"`);
    await q.query(`ALTER TABLE "vendor_bills" DROP CONSTRAINT "CHK_vendor_bills_self_issued_number_drawn"`);
    await q.query(`ALTER TABLE "vendor_bills" DROP CONSTRAINT "CHK_vendor_bills_self_issued_posted"`);
    await q.query(`ALTER TABLE "vendor_bills" DROP CONSTRAINT "CHK_vendor_bills_fiscal_sequence"`);
    // The number itself stays in `supplier_fiscal_number`, where it was always read.
    await q.query(`
      ALTER TABLE "vendor_bills"
        DROP COLUMN "fiscal_number_expires_on",
        DROP COLUMN "fiscal_series",
        DROP COLUMN "fiscal_sequence",
        DROP COLUMN "issued_elsewhere",
        DROP COLUMN "self_issued_document_type"
    `);
  }
}
