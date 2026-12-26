import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Tells apart the numbers set aside after the database was restored to an earlier instant (audit
 * 2026-12-18, R-14).
 *
 * The counter of every authorised range lives in the database, so a restore turns it back too: the
 * next document would take a number the authority already received on one the restore lost.
 * `einvoicing/recovery/lost-fiscal-numbers.ts` moves the counters past them and keeps each number here,
 * where it can only be declared void or taken back by the till sale that turns up carrying it.
 *
 * A number that may only be declared void is kept as lapsed since 1900 (`valid_until`). The version
 * before this one does not know `void_only`, and after a rollback it would issue the number again;
 * a lapsed one no version takes. Its real expiry is its range's.
 */
export class FiscalNumbersAfterRecovery1790134300000 implements MigrationInterface {
  name = 'FiscalNumbersAfterRecovery1790134300000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "fiscal_reusable_numbers" ADD "recovered_to" timestamptz`);
    await queryRunner.query(
      `COMMENT ON COLUMN "fiscal_reusable_numbers"."recovered_to" IS 'The database was restored to this instant, and a document lost with it may carry the number: it may be declared void once the authority does not have it, never issued.'`,
    );
    await queryRunner.query(
      `ALTER TABLE "fiscal_reusable_numbers" ADD CONSTRAINT "CHK_fiscal_reusable_numbers_recovered" CHECK ("recovered_to" IS NULL OR "void_only")`,
    );
    await queryRunner.query(`UPDATE "fiscal_reusable_numbers" SET "valid_until" = '1900-01-01' WHERE "void_only"`);
    await queryRunner.query(
      `ALTER TABLE "fiscal_reusable_numbers" ADD CONSTRAINT "CHK_fiscal_reusable_numbers_void_only_lapsed" CHECK (NOT "void_only" OR ("valid_until" IS NOT NULL AND "valid_until" = '1900-01-01'))`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "fiscal_reusable_numbers" DROP CONSTRAINT "CHK_fiscal_reusable_numbers_void_only_lapsed"`);
    await queryRunner.query(`ALTER TABLE "fiscal_reusable_numbers" DROP CONSTRAINT "CHK_fiscal_reusable_numbers_recovered"`);
    await queryRunner.query(`ALTER TABLE "fiscal_reusable_numbers" DROP COLUMN "recovered_to"`);
  }
}
