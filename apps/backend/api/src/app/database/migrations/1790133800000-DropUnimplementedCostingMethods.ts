import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * One costing method, because only one was ever computed (audit 2026-12-18, R-22).
 *
 * `products."costingMethod"` offered FIFO, LIFO and STANDARD besides WEIGHTED_AVERAGE. Nothing
 * implemented them: a product carrying one kept the cost it had the day it was set, receipt after
 * receipt, with no warning, and its cost of sales was wrong from then on. IAS 2 §25 does not admit
 * LIFO at all. No screen, import or endpoint ever let anyone choose, so the column goes.
 *
 * If a row was changed by hand, its cost is stale and dropping the column would hide it. The
 * migration stops and names the products instead: whoever set the value has to decide their cost.
 */
export class DropUnimplementedCostingMethods1790133800000 implements MigrationInterface {
  name = 'DropUnimplementedCostingMethods1790133800000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      DO $$
      DECLARE affected text;
      BEGIN
        SELECT string_agg(id::text, ', ') INTO affected
          FROM (SELECT id FROM products WHERE "costingMethod" <> 'WEIGHTED_AVERAGE' ORDER BY id LIMIT 20) AS odd;
        IF affected IS NOT NULL THEN
          RAISE EXCEPTION 'Products with a costing method Virtex never computed: %', affected
            USING HINT = 'Their cost did not follow their receipts. Correct "cost", set "costingMethod" to WEIGHTED_AVERAGE and run the migration again.';
        END IF;
      END $$`);
    await q.query(`ALTER TABLE products DROP COLUMN "costingMethod"`);
    await q.query(`DROP TYPE "public"."products_costingmethod_enum"`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      `CREATE TYPE "public"."products_costingmethod_enum" AS ENUM('FIFO', 'LIFO', 'WEIGHTED_AVERAGE', 'STANDARD')`,
    );
    await q.query(
      `ALTER TABLE products ADD COLUMN "costingMethod" "public"."products_costingmethod_enum" NOT NULL DEFAULT 'WEIGHTED_AVERAGE'`,
    );
    await q.query(`COMMENT ON COLUMN products."costingMethod" IS 'Método de costeo para el producto.'`);
  }
}
