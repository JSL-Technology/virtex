import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Conduct towards the fiscal authority as the DGII's *Estándares de Comportamiento Esperado en la
 * Integración* requires it (audit 2026-12-13, F-01, F-02 and F-03).
 *
 * - **F-01, environments.** A company may now be in the authority's PRE-certification environment
 *   (`TEST`, the DGII's TesteCF) as well as certification and production, and each submission
 *   records the environment it was first sent to, so a document issued while testing never reaches
 *   production because the company switched in between. The column holds known values only.
 * - **F-02, refused credentials.** When the authority refuses the company's credentials the company
 *   is suspended in that environment, with the refused certificate and the authority's words,
 *   instead of authenticating again for every pending document.
 * - **F-03, status questions.** Each submission counts the questions asked about a verdict not yet
 *   given, so the interval grows, and records when the questions stopped for a person to review.
 */
export class AuthorityConductStandards1790130000000 implements MigrationInterface {
  name = 'AuthorityConductStandards1790130000000';

  public async up(q: QueryRunner): Promise<void> {
    // A value outside the three was never written by the product; the constraint makes it impossible.
    await q.query(`
      UPDATE "fiscal_regime_settings" SET "environment" = 'CERTIFICATION'
       WHERE "environment" NOT IN ('TEST', 'CERTIFICATION', 'PRODUCTION')`);
    await q.query(`
      ALTER TABLE "fiscal_regime_settings"
        ADD CONSTRAINT "CHK_fiscal_regime_settings_environment"
          CHECK ("environment" IN ('TEST', 'CERTIFICATION', 'PRODUCTION'))`);

    await q.query(`
      ALTER TABLE "fiscal_regime_settings"
        ADD COLUMN "authority_suspended_at" timestamptz NULL,
        ADD COLUMN "authority_suspended_environment" varchar(16) NULL,
        ADD COLUMN "authority_suspended_certificate_id" uuid NULL,
        ADD COLUMN "authority_suspension_reason" text NULL`);
    await q.query(`
      ALTER TABLE "fiscal_regime_settings"
        ADD CONSTRAINT "CHK_fiscal_regime_settings_suspension"
          CHECK (("authority_suspended_at" IS NULL) = ("authority_suspended_environment" IS NULL))`);

    await q.query(`
      ALTER TABLE "fiscal_submissions"
        ADD COLUMN "environment" varchar(16) NULL,
        ADD COLUMN "status_polls" int NOT NULL DEFAULT 0,
        ADD COLUMN "review_required_at" timestamptz NULL`);
    await q.query(`
      ALTER TABLE "fiscal_submissions"
        ADD CONSTRAINT "CHK_fiscal_submissions_status_polls" CHECK ("status_polls" >= 0),
        ADD CONSTRAINT "CHK_fiscal_submissions_environment"
          CHECK ("environment" IS NULL OR "environment" IN ('TEST', 'CERTIFICATION', 'PRODUCTION'))`);
    await q.query(`
      CREATE INDEX "IDX_fiscal_submissions_review" ON "fiscal_submissions" ("organization_id", "review_required_at")
        WHERE "review_required_at" IS NOT NULL`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX IF EXISTS "IDX_fiscal_submissions_review"`);
    await q.query(`
      ALTER TABLE "fiscal_submissions"
        DROP CONSTRAINT IF EXISTS "CHK_fiscal_submissions_environment",
        DROP CONSTRAINT IF EXISTS "CHK_fiscal_submissions_status_polls",
        DROP COLUMN IF EXISTS "review_required_at",
        DROP COLUMN IF EXISTS "status_polls",
        DROP COLUMN IF EXISTS "environment"`);
    await q.query(`
      ALTER TABLE "fiscal_regime_settings"
        DROP CONSTRAINT IF EXISTS "CHK_fiscal_regime_settings_suspension",
        DROP COLUMN IF EXISTS "authority_suspension_reason",
        DROP COLUMN IF EXISTS "authority_suspended_certificate_id",
        DROP COLUMN IF EXISTS "authority_suspended_environment",
        DROP COLUMN IF EXISTS "authority_suspended_at"`);
    // A company left in TEST goes back to certification: the old schema has no pre-certification.
    await q.query(`UPDATE "fiscal_regime_settings" SET "environment" = 'CERTIFICATION' WHERE "environment" = 'TEST'`);
    await q.query(`ALTER TABLE "fiscal_regime_settings" DROP CONSTRAINT IF EXISTS "CHK_fiscal_regime_settings_environment"`);
  }
}
