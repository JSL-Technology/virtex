import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A fiscal number given back by a document that was withdrawn or annulled may be declared void
 * instead of issued again (QA-15).
 *
 * Such a number goes first the next time its type is numbered. Where the company will issue no more
 * of that type, or its range was retired or lapsed, nothing ever took it: it stayed an unexplained
 * gap in the sequence, and it could not be declared either, because only the numbers past the last
 * one issued could.
 *
 *  - `fiscal_reusable_numbers.voided_at`: when the company closed it to declare it void. From then
 *    on it is never handed out.
 *  - A number is reused or voided, never both.
 *  - The index of the free ones leaves the voided out.
 */
export class ReleasedNumberVoid1790133100000 implements MigrationInterface {
  name = 'ReleasedNumberVoid1790133100000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "fiscal_reusable_numbers" ADD COLUMN IF NOT EXISTS "voided_at" timestamptz NULL`);
    await q.query(`
      COMMENT ON COLUMN "fiscal_reusable_numbers"."voided_at" IS
        'When the company closed the number to declare it void to its authority; it is never handed out from then on.'
    `);
    await q.query(`
      ALTER TABLE "fiscal_reusable_numbers"
        ADD CONSTRAINT "CHK_fiscal_reusable_numbers_one_fate" CHECK ("reused_at" IS NULL OR "voided_at" IS NULL)
    `);
    await q.query(`DROP INDEX IF EXISTS "IDX_fiscal_reusable_numbers_free"`);
    await q.query(`
      CREATE INDEX "IDX_fiscal_reusable_numbers_free"
          ON "fiscal_reusable_numbers" ("organization_id", "country_code", "document_type", "sequence")
       WHERE "reused_at" IS NULL AND "voided_at" IS NULL
    `);
  }

  public async down(q: QueryRunner): Promise<void> {
    // Without the column a voided number is a free one again, and the next document would take a
    // number the authority was told would never be used.
    const [voided]: Array<{ n: number }> = await q.query(
      `SELECT count(*)::int AS n FROM "fiscal_reusable_numbers" WHERE "voided_at" IS NOT NULL`,
    );
    if (voided.n > 0) {
      throw new Error(
        `ReleasedNumberVoid: ${voided.n} number(s) were declared void; reverting would hand them out again. Not reverted.`,
      );
    }
    await q.query(`DROP INDEX IF EXISTS "IDX_fiscal_reusable_numbers_free"`);
    await q.query(`
      CREATE INDEX "IDX_fiscal_reusable_numbers_free"
          ON "fiscal_reusable_numbers" ("organization_id", "country_code", "document_type", "sequence")
       WHERE "reused_at" IS NULL
    `);
    await q.query(`ALTER TABLE "fiscal_reusable_numbers" DROP CONSTRAINT IF EXISTS "CHK_fiscal_reusable_numbers_one_fate"`);
    await q.query(`ALTER TABLE "fiscal_reusable_numbers" DROP COLUMN IF EXISTS "voided_at"`);
  }
}
