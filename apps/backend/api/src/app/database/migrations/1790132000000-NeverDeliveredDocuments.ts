import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A way out for an electronic document its authority never received (QA-05).
 *
 * Six e-NCF of the QA run were numbered, failed the pre-flight validation and stayed in `ERROR`:
 * retried every few hours with the same data, impossible to correct, and «annullable» only by a full
 * credit note citing a document the DGII never had. They now have the two ways out a rejected one
 * has (audit 2026-12-12, N-02): corrected and sent under the same number, or withdrawn — the sale
 * undone and the number back to its range.
 *
 *  - `fiscal_submissions.refusal`: why the regime refused to build the document, as keys and data.
 *    It was appended to `messages` as prose, once per attempt, under «Mensajes de DGII» — though the
 *    DGII never saw the document (QA-25).
 *  - `fiscal_submission_rejections.cause` and `.refusal`: the archive of an attempt that did not
 *    stand now says whether the authority rejected it or never received it.
 *  - `invoices.cancellation_mode` admits `WITHDRAWN`, and a withdrawn document's number leaves the
 *    unique index, as a rejected one's does: it is reissued.
 *  - `pos_sales.fiscal_rejected_at` becomes `fiscally_void_at`: a ticket voided because the
 *    authority holds no valid e-CF for it, rejected or never received.
 */
export class NeverDeliveredDocuments1790132000000 implements MigrationInterface {
  name = 'NeverDeliveredDocuments1790132000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "fiscal_submissions" ADD COLUMN IF NOT EXISTS "refusal" jsonb NULL`);
    await q.query(`
      ALTER TABLE "fiscal_submissions" ADD CONSTRAINT "CHK_fiscal_submissions_refusal"
        CHECK ("refusal" IS NULL OR jsonb_typeof("refusal" -> 'issues') = 'array')`);

    await q.query(`
      ALTER TABLE "fiscal_submission_rejections"
        ADD COLUMN IF NOT EXISTS "cause" varchar(16) NOT NULL DEFAULT 'REJECTED',
        ADD COLUMN IF NOT EXISTS "refusal" jsonb NULL`);
    await q.query(`
      ALTER TABLE "fiscal_submission_rejections" ADD CONSTRAINT "CHK_fiscal_submission_rejections_cause"
        CHECK ("cause" IN ('REJECTED', 'NEVER_DELIVERED'))`);

    await q.query(`ALTER TABLE "invoices" DROP CONSTRAINT "CHK_invoices_cancellation_mode"`);
    await q.query(`
      ALTER TABLE "invoices" ADD CONSTRAINT "CHK_invoices_cancellation_mode"
        CHECK ("cancellation_mode" IS NULL OR "cancellation_mode" IN ('VOID', 'REPORTED', 'CREDIT_NOTE', 'REJECTED', 'WITHDRAWN'))`);
    await q.query(`DROP INDEX IF EXISTS "UQ_invoices_org_fiscal_number"`);
    await q.query(`
      CREATE UNIQUE INDEX "UQ_invoices_org_fiscal_number"
        ON "invoices" ("organization_id", "fiscal_number")
        WHERE "fiscal_number" IS NOT NULL AND "cancellation_mode" IS DISTINCT FROM 'REJECTED' AND "cancellation_mode" IS DISTINCT FROM 'WITHDRAWN'`);

    await q.query(`DROP INDEX IF EXISTS "UQ_pos_sales_org_fiscal_number"`);
    await q.query(`ALTER TABLE "pos_sales" RENAME COLUMN "fiscal_rejected_at" TO "fiscally_void_at"`);
    await q.query(`
      CREATE UNIQUE INDEX "UQ_pos_sales_org_fiscal_number"
        ON "pos_sales" ("organization_id", "fiscal_number")
        WHERE "fiscal_number" IS NOT NULL AND "fiscally_void_at" IS NULL`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX IF EXISTS "UQ_pos_sales_org_fiscal_number"`);
    await q.query(`ALTER TABLE "pos_sales" RENAME COLUMN "fiscally_void_at" TO "fiscal_rejected_at"`);
    await q.query(`
      CREATE UNIQUE INDEX "UQ_pos_sales_org_fiscal_number"
        ON "pos_sales" ("organization_id", "fiscal_number")
        WHERE "fiscal_number" IS NOT NULL AND "fiscal_rejected_at" IS NULL`);

    // A withdrawn document was annulled because the authority never received it: the nearest
    // earlier fact is «annulled because the authority holds no valid document», which `REJECTED`
    // stood for. Its number stays out of the unique index either way.
    await q.query(`UPDATE "invoices" SET "cancellation_mode" = 'REJECTED' WHERE "cancellation_mode" = 'WITHDRAWN'`);
    await q.query(`DROP INDEX IF EXISTS "UQ_invoices_org_fiscal_number"`);
    await q.query(`
      CREATE UNIQUE INDEX "UQ_invoices_org_fiscal_number"
        ON "invoices" ("organization_id", "fiscal_number")
        WHERE "fiscal_number" IS NOT NULL AND "cancellation_mode" IS DISTINCT FROM 'REJECTED'`);
    await q.query(`ALTER TABLE "invoices" DROP CONSTRAINT "CHK_invoices_cancellation_mode"`);
    await q.query(`
      ALTER TABLE "invoices" ADD CONSTRAINT "CHK_invoices_cancellation_mode"
        CHECK ("cancellation_mode" IS NULL OR "cancellation_mode" IN ('VOID', 'REPORTED', 'CREDIT_NOTE', 'REJECTED'))`);

    await q.query(`ALTER TABLE "fiscal_submission_rejections" DROP CONSTRAINT IF EXISTS "CHK_fiscal_submission_rejections_cause"`);
    await q.query(`ALTER TABLE "fiscal_submission_rejections" DROP COLUMN IF EXISTS "refusal", DROP COLUMN IF EXISTS "cause"`);

    await q.query(`ALTER TABLE "fiscal_submissions" DROP CONSTRAINT IF EXISTS "CHK_fiscal_submissions_refusal"`);
    await q.query(`ALTER TABLE "fiscal_submissions" DROP COLUMN IF EXISTS "refusal"`);
  }
}
