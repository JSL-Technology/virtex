import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The outbox states when it sealed a document instead of letting a retry infer it from the stored
 * XML (audit 2026-12-13, F-10).
 *
 * A retry sends the document sealed first, because that is the one whose security code and signing
 * time the buyer holds printed. Whether a stored payload was sealed is now a column written in the
 * same update as the payload and cleared with it, and a constraint keeps the two together. Every
 * payload stored so far was written by the sealing step and by nothing else, so existing rows are
 * dated by their last update.
 */
export class FiscalSubmissionSealedAt1790130100000 implements MigrationInterface {
  name = 'FiscalSubmissionSealedAt1790130100000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "fiscal_submissions" ADD COLUMN "sealed_at" timestamptz NULL`);
    await q.query(`UPDATE "fiscal_submissions" SET "sealed_at" = COALESCE("sent_at", "updated_at") WHERE "payload" IS NOT NULL`);
    await q.query(`
      ALTER TABLE "fiscal_submissions"
        ADD CONSTRAINT "CHK_fiscal_submissions_sealed" CHECK (("sealed_at" IS NULL) = ("payload" IS NULL))`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "fiscal_submissions" DROP CONSTRAINT IF EXISTS "CHK_fiscal_submissions_sealed"`);
    await q.query(`ALTER TABLE "fiscal_submissions" DROP COLUMN IF EXISTS "sealed_at"`);
  }
}
