import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A version counter on purchase orders and requisitions, for decisions taken on what was seen.
 *
 * An order awaiting approval could be edited, and the approver then approved whatever it said at
 * the click (QA-003). Editing is now confined to drafts, but a draft can be withdrawn, edited and
 * resubmitted while an approver still has the earlier version on screen. The approval now carries
 * the version it was taken on and is refused when the order has moved on (`assertExpectedVersion`).
 *
 * Existing rows start at 1: nobody holds an older version of them.
 */
export class PurchasingDocumentVersions1789940000000 implements MigrationInterface {
  name = 'PurchasingDocumentVersions1789940000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "purchase_orders" ADD COLUMN IF NOT EXISTS "version" integer NOT NULL DEFAULT 1`);
    await q.query(`ALTER TABLE "purchase_requisitions" ADD COLUMN IF NOT EXISTS "version" integer NOT NULL DEFAULT 1`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "purchase_requisitions" DROP COLUMN IF EXISTS "version"`);
    await q.query(`ALTER TABLE "purchase_orders" DROP COLUMN IF EXISTS "version"`);
  }
}
