import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `products."costingMethod"` goes (the contraction of OneCostingMethod1790133800000).
 *
 * Only the weighted average was ever computed, and since that migration the column admits no other
 * value and nothing of this version reads it. It was kept because the previous version named it in
 * every read of a product. That version was never published (no `v*` tag; release.yml publishes only
 * from one), so there is nothing to go back to and the column only says something false: that a
 * product could be costed another way.
 *
 * Down puts the column back, every product on the weighted average, with its check and its comment;
 * it returns as the last column of the table.
 */
export class RetireCostingMethodColumn1790202300000 implements MigrationInterface {
  name = 'RetireCostingMethodColumn1790202300000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "products" DROP CONSTRAINT "CHK_products_costing_method"`);
    await q.query(`ALTER TABLE "products" DROP COLUMN "costingMethod"`);
    await q.query(`DROP TYPE "public"."products_costingmethod_enum"`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TYPE "public"."products_costingmethod_enum" AS ENUM('FIFO', 'LIFO', 'WEIGHTED_AVERAGE', 'STANDARD')`);
    await q.query(`ALTER TABLE "products" ADD "costingMethod" "public"."products_costingmethod_enum" NOT NULL DEFAULT 'WEIGHTED_AVERAGE'`);
    await q.query(`ALTER TABLE "products" ADD CONSTRAINT "CHK_products_costing_method" CHECK ("costingMethod" = 'WEIGHTED_AVERAGE')`);
    await q.query(`COMMENT ON COLUMN "products"."costingMethod" IS 'Without use: only the weighted average is computed. Kept for the previous version; see tools/db/awaiting-removal.json.'`);
  }
}
