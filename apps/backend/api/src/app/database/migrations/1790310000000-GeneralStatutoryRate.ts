import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Which of a country's consumption taxes is the general one becomes a fact of its row (audit
 * 2026-12-27, FU-09).
 *
 * It was worked out in three ways: from how the code of the tax ends (`…_GENERAL`, `…_BASIC`), from
 * the first tax of the country's pack, and from the first above zero. The rates of the packs were a
 * second copy of this table, with no dates. The table says it now, and refuses a second general tax
 * in the same period, so «the rate of a taxed product on this date» has one answer.
 */
export class GeneralStatutoryRate1790310000000 implements MigrationInterface {
  name = 'GeneralStatutoryRate1790310000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "statutory_tax_rates" ADD COLUMN "is_general" boolean NOT NULL DEFAULT false`);
    await queryRunner.query(
      `UPDATE "statutory_tax_rates" SET "is_general" = true WHERE "tax_code" LIKE '%\\_GENERAL' OR "tax_code" LIKE '%\\_BASIC'`,
    );
    // A product with no rate of its own is taxed at this one: at zero it would not be a tax.
    await queryRunner.query(
      `ALTER TABLE "statutory_tax_rates" ADD CONSTRAINT "CHK_statutory_tax_rates_general" CHECK (NOT "is_general" OR "rate" > 0)`,
    );
    await queryRunner.query(noOverlap(`(r."tax_code" = NEW."tax_code" OR (r."is_general" AND NEW."is_general"))`));
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(noOverlap(`r."tax_code" = NEW."tax_code"`));
    await queryRunner.query(`ALTER TABLE "statutory_tax_rates" DROP CONSTRAINT "CHK_statutory_tax_rates_general"`);
    await queryRunner.query(`ALTER TABLE "statutory_tax_rates" DROP COLUMN "is_general"`);
  }
}

/** The function behind `TR_statutory_tax_rates_no_overlap`: two periods of `same` that share a day are refused. */
const noOverlap = (same: string) => `
  CREATE OR REPLACE FUNCTION virtex_statutory_tax_rates_no_overlap() RETURNS trigger AS $$
  BEGIN
    IF EXISTS (
      SELECT 1 FROM "statutory_tax_rates" r
       WHERE r."country_code" = NEW."country_code" AND ${same} AND r."id" <> NEW."id"
         AND daterange(r."effective_from", r."effective_to", '[]') && daterange(NEW."effective_from", NEW."effective_to", '[]')
    ) THEN
      RAISE EXCEPTION 'statutory_tax_rates: % % overlaps an existing period', NEW."country_code", NEW."tax_code"
        USING ERRCODE = '23P01';
    END IF;
    RETURN NEW;
  END $$ LANGUAGE plpgsql`;
