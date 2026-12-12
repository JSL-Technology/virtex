import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A till sale owes the authority its e-CF like an invoice does (audit 2026-12-10, C-06).
 *
 * The Dominican till handed out only B02, a pre-printed consumo receipt; since the e-CF became
 * mandatory a consumer sale is an E32, transmitted to the DGII (as a summary RFCE under RD$250,000).
 * The outbox was keyed by invoice. A submission now belongs to exactly one invoice OR one till sale:
 * the till sale is not copied into an invoice, which would post its revenue, tax and stock twice
 * and count it twice in the 607.
 */
export class PosSaleFiscalSubmissions1789960000000 implements MigrationInterface {
  name = 'PosSaleFiscalSubmissions1789960000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "fiscal_submissions" ADD COLUMN "pos_sale_id" uuid`);
    await q.query(`ALTER TABLE "fiscal_submissions" ALTER COLUMN "invoice_id" DROP NOT NULL`);
    await q.query(`
      ALTER TABLE "fiscal_submissions"
        ADD CONSTRAINT "FK_fiscal_submissions_pos_sale" FOREIGN KEY ("pos_sale_id")
        REFERENCES "pos_sales"("id") ON DELETE RESTRICT ON UPDATE NO ACTION
    `);
    await q.query(`
      ALTER TABLE "fiscal_submissions"
        ADD CONSTRAINT "CHK_fiscal_submissions_one_document" CHECK (num_nonnulls("invoice_id", "pos_sale_id") = 1)
    `);
    await q.query(`CREATE UNIQUE INDEX "UQ_fiscal_submissions_pos_sale" ON "fiscal_submissions" ("pos_sale_id")`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DELETE FROM "fiscal_submissions" WHERE "pos_sale_id" IS NOT NULL`);
    await q.query(`DROP INDEX "UQ_fiscal_submissions_pos_sale"`);
    await q.query(`ALTER TABLE "fiscal_submissions" DROP CONSTRAINT "CHK_fiscal_submissions_one_document"`);
    await q.query(`ALTER TABLE "fiscal_submissions" DROP CONSTRAINT "FK_fiscal_submissions_pos_sale"`);
    await q.query(`ALTER TABLE "fiscal_submissions" ALTER COLUMN "invoice_id" SET NOT NULL`);
    await q.query(`ALTER TABLE "fiscal_submissions" DROP COLUMN "pos_sale_id"`);
  }
}
