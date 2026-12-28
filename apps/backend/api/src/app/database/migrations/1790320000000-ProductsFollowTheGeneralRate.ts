import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A taxed product stores a rate only when it has one of its own (audit 2026-12-27, FU-09).
 *
 * Every product kept a copy of the general rate, so the day the law changed it the whole catalogue
 * went on with the old one: each sale would have been refused until somebody edited every product.
 * Null now says «the general rate of the document's date»; what is left is the reduced rate of a
 * specific good. The previous version reads the null as 0, which it already took for the same thing.
 */
export class ProductsFollowTheGeneralRate1790320000000 implements MigrationInterface {
  name = 'ProductsFollowTheGeneralRate1790320000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "products" ALTER COLUMN "tax_rate" DROP DEFAULT, ALTER COLUMN "tax_rate" DROP NOT NULL`);
    await queryRunner.query(
      `UPDATE "products" p SET "tax_rate" = NULL
        WHERE p."tax_treatment" <> 'TAXED' OR p."tax_rate" = 0
           OR p."tax_rate" * 100 = ${GENERAL_RATE_TODAY}`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE "products" p
          SET "tax_rate" = CASE WHEN p."tax_treatment" = 'TAXED' THEN COALESCE(${GENERAL_RATE_TODAY} / 100, 0) ELSE 0 END
        WHERE p."tax_rate" IS NULL`,
    );
    await queryRunner.query(`ALTER TABLE "products" ALTER COLUMN "tax_rate" SET DEFAULT 0, ALTER COLUMN "tax_rate" SET NOT NULL`);
  }
}

/** The general rate of the country of the company that owns `p`, as a percentage. */
const GENERAL_RATE_TODAY = `(
  SELECT s."rate" FROM "statutory_tax_rates" s JOIN "organizations" o ON o."country" = s."country_code"
   WHERE o."id" = p."organization_id" AND s."is_general"
     AND s."effective_from" <= CURRENT_DATE AND (s."effective_to" IS NULL OR s."effective_to" >= CURRENT_DATE)
)`;
