import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * When an electronic document first went into contingency (Decreto 587-24, arts. 40.1 and 43).
 *
 * The status alone said a document was in contingency NOW; once it was retried into an `ERROR`, or
 * accepted, nothing said it had been issued while the authority could not be reached. That fact
 * decides what its printed representation must say (the art. 40 legend) and how long the issuer had
 * to transmit it (72 hours), so it is kept, and never cleared.
 */
export class FiscalSubmissionContingencySince1789980000000 implements MigrationInterface {
  name = 'FiscalSubmissionContingencySince1789980000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "fiscal_submissions" ADD COLUMN "contingency_since" timestamptz NULL`);
    // What is in contingency today entered it no later than its last attempt.
    await queryRunner.query(
      `UPDATE "fiscal_submissions" SET "contingency_since" = "updated_at" WHERE "status" = 'CONTINGENCY'`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_fiscal_submissions_contingency" ON "fiscal_submissions" ("organization_id", "contingency_since")
        WHERE "contingency_since" IS NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_fiscal_submissions_contingency"`);
    await queryRunner.query(`ALTER TABLE "fiscal_submissions" DROP COLUMN "contingency_since"`);
  }
}
