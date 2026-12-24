import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A lot's balance may end below zero, as its warehouse's already may.
 *
 * A till that sells without connection hands the sale over later: the customer has the goods and the
 * comprobante, whatever the books said of the shelf (R-05). The warehouse's balance was allowed below
 * zero for that, and the lot's was not, so the sale of a product tracked by lot or serial would have
 * been refused for ever by a constraint of this table. Everything else that takes goods out of a lot is
 * still refused by `StockLotAllocation` before it writes.
 */
export class LotsSoldBeforeRecorded1790260000000 implements MigrationInterface {
  name = 'LotsSoldBeforeRecorded1790260000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "stock_lot_levels" DROP CONSTRAINT IF EXISTS "CHK_stock_lot_levels_quantity"`);
  }

  public async down(q: QueryRunner): Promise<void> {
    // NOT VALID: a lot already below zero is a count that is due, not a reason to stay on this version.
    await q.query(`ALTER TABLE "stock_lot_levels" ADD CONSTRAINT "CHK_stock_lot_levels_quantity" CHECK ("quantity_on_hand" >= 0) NOT VALID`);
  }
}
