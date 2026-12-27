import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The stock ledger, by the document that moved it.
 *
 * The margin report asks what each till ticket cost, and the ticket does not keep it: the ledger
 * does, one document at a time (`documentUnitCostSql`). Without this index every ticket of the
 * period read the whole kardex. The previous version ignores it.
 */
export class StockMovementsByDocument1790290000000 implements MigrationInterface {
  name = 'StockMovementsByDocument1790290000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE INDEX IF NOT EXISTS "IDX_stock_movements_source"
        ON "stock_movements" ("organization_id", "source_type", "source_id")
    `);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX IF EXISTS "IDX_stock_movements_source"`);
  }
}
