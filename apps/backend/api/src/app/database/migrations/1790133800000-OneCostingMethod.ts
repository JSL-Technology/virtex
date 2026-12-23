import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * One costing method, because only one was ever computed (audit 2026-12-18, R-22).
 *
 * `products."costingMethod"` offered FIFO, LIFO and STANDARD besides WEIGHTED_AVERAGE. Nothing
 * implemented them: a product carrying one kept the cost it had the day it was set, receipt after
 * receipt, with no warning, and its cost of sales was wrong from then on. IAS 2 §25 does not admit
 * LIFO at all. No screen, import or endpoint ever let anyone choose.
 *
 * Nothing reads the column any more, and the database takes no other value. It is not dropped yet:
 * the version before this one names it in every read of a product, so without it that version could
 * not issue an invoice, and going back to it is the way out of a bad release
 * (docs/operacion/releases-y-reversion.md). It goes with the next version, and until then
 * `tools/db/awaiting-removal.json` lists it.
 *
 * If a row was changed by hand, its cost is stale and this would hide it. The migration stops and
 * names the products instead: whoever set the value has to decide their cost.
 */
export class OneCostingMethod1790133800000 implements MigrationInterface {
  name = 'OneCostingMethod1790133800000';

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
    await q.query(`ALTER TABLE products ADD CONSTRAINT "CHK_products_costing_method" CHECK ("costingMethod" = 'WEIGHTED_AVERAGE')`);
    await q.query(`COMMENT ON COLUMN products."costingMethod" IS 'Without use: only the weighted average is computed. Kept for the previous version; see tools/db/awaiting-removal.json.'`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE products DROP CONSTRAINT "CHK_products_costing_method"`);
    await q.query(`COMMENT ON COLUMN products."costingMethod" IS 'Método de costeo para el producto.'`);
  }
}
