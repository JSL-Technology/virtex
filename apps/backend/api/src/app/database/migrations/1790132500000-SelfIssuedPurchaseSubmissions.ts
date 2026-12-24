import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A submission, and an archived rejection, may carry the document the COMPANY issues for a
 * purchase: the Dominican E41, E43 or E47 backing a supplier bill (QA-01, R-02).
 *
 * The bill is the document, as a till sale is: nothing is copied into an invoice, which would post
 * the purchase twice and report it in the 607 as a sale. `vendor_bill_id` joins the columns of which
 * exactly one names the document, RESTRICT like the others — a document's transmission record
 * outlives nothing it describes — and under the same-tenant guard every tenant reference carries.
 */
export class SelfIssuedPurchaseSubmissions1790132500000 implements MigrationInterface {
  name = 'SelfIssuedPurchaseSubmissions1790132500000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "fiscal_submissions" ADD COLUMN "vendor_bill_id" uuid NULL`);
    await q.query(`
      ALTER TABLE "fiscal_submissions"
        ADD CONSTRAINT "FK_fiscal_submissions_vendor_bill" FOREIGN KEY ("vendor_bill_id")
        REFERENCES "vendor_bills"("id") ON DELETE RESTRICT ON UPDATE NO ACTION
    `);
    await q.query(`ALTER TABLE "fiscal_submissions" DROP CONSTRAINT "CHK_fiscal_submissions_one_document"`);
    await q.query(`
      ALTER TABLE "fiscal_submissions"
        ADD CONSTRAINT "CHK_fiscal_submissions_one_document"
        CHECK (num_nonnulls("invoice_id", "pos_sale_id", "pos_sale_return_id", "vendor_bill_id") = 1)
    `);
    await q.query(`CREATE UNIQUE INDEX "UQ_fiscal_submissions_vendor_bill" ON "fiscal_submissions" ("vendor_bill_id")`);

    await q.query(`ALTER TABLE "fiscal_submission_rejections" ADD COLUMN "vendor_bill_id" uuid NULL`);
    await q.query(`
      ALTER TABLE "fiscal_submission_rejections"
        ADD CONSTRAINT "FK_fiscal_submission_rejections_vendor_bill" FOREIGN KEY ("vendor_bill_id")
        REFERENCES "vendor_bills"("id") ON DELETE RESTRICT ON UPDATE NO ACTION
    `);
    await q.query(`ALTER TABLE "fiscal_submission_rejections" DROP CONSTRAINT "CHK_fiscal_submission_rejections_one_document"`);
    await q.query(`
      ALTER TABLE "fiscal_submission_rejections"
        ADD CONSTRAINT "CHK_fiscal_submission_rejections_one_document"
        CHECK (num_nonnulls("invoice_id", "pos_sale_id", "pos_sale_return_id", "vendor_bill_id") = 1)
    `);
    await q.query(`
      CREATE INDEX "IDX_fiscal_submission_rejections_vendor_bill" ON "fiscal_submission_rejections" ("vendor_bill_id")
        WHERE "vendor_bill_id" IS NOT NULL
    `);

    // The same-tenant guard on the two new references; idempotent.
    await q.query(`SELECT virtex_install_same_tenant_guards()`);
  }

  public async down(q: QueryRunner): Promise<void> {
    for (const [table, constraint] of [
      ['fiscal_submission_rejections', 'FK_fiscal_submission_rejections_vendor_bill'],
      ['fiscal_submissions', 'FK_fiscal_submissions_vendor_bill'],
    ]) {
      await q.query(`
        DO $$ BEGIN
          EXECUTE format('DROP TRIGGER IF EXISTS %I ON "${table}"', 'tg_same_tenant_' || substr(md5('${constraint}'), 1, 24));
        END $$`);
    }

    // A purchase's archived rejections and submissions cannot be expressed without the column.
    await q.query(`DELETE FROM "fiscal_submission_rejections" WHERE "vendor_bill_id" IS NOT NULL`);
    await q.query(`DROP INDEX IF EXISTS "IDX_fiscal_submission_rejections_vendor_bill"`);
    await q.query(`ALTER TABLE "fiscal_submission_rejections" DROP CONSTRAINT "CHK_fiscal_submission_rejections_one_document"`);
    await q.query(`
      ALTER TABLE "fiscal_submission_rejections"
        ADD CONSTRAINT "CHK_fiscal_submission_rejections_one_document"
        CHECK (num_nonnulls("invoice_id", "pos_sale_id", "pos_sale_return_id") = 1)
    `);
    await q.query(`ALTER TABLE "fiscal_submission_rejections" DROP CONSTRAINT "FK_fiscal_submission_rejections_vendor_bill"`);
    await q.query(`ALTER TABLE "fiscal_submission_rejections" DROP COLUMN "vendor_bill_id"`);

    await q.query(`DELETE FROM "fiscal_submissions" WHERE "vendor_bill_id" IS NOT NULL`);
    await q.query(`DROP INDEX IF EXISTS "UQ_fiscal_submissions_vendor_bill"`);
    await q.query(`ALTER TABLE "fiscal_submissions" DROP CONSTRAINT "CHK_fiscal_submissions_one_document"`);
    await q.query(`
      ALTER TABLE "fiscal_submissions"
        ADD CONSTRAINT "CHK_fiscal_submissions_one_document"
        CHECK (num_nonnulls("invoice_id", "pos_sale_id", "pos_sale_return_id") = 1)
    `);
    await q.query(`ALTER TABLE "fiscal_submissions" DROP CONSTRAINT "FK_fiscal_submissions_vendor_bill"`);
    await q.query(`ALTER TABLE "fiscal_submissions" DROP COLUMN "vendor_bill_id"`);
  }
}
