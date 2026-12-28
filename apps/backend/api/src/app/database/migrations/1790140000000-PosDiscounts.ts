import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Discounts at the till (audit 2026-11-07, INV-04).
 *
 * The till could not grant a discount at all: a cashier who had to honour one rang the item at its
 * full price and gave the difference back in cash, off the books and off the receipt. A line now
 * carries its discount (in `pos_sales.items`, as JSON like the rest of the line), its tax is charged
 * on the amount after it, the receipt and the e-CF state it, and the sale posts its revenue gross
 * with the discount to the sales discounts account, as an invoice's document discount does.
 *
 *  - `pos_sales.discount_total`: the discounts on the sale's lines, already off its `subtotal`.
 *    Every sale rung before this has none.
 *  - `organization_settings.pos_cashier_discount_limit_bps`: the largest discount a cashier grants
 *    on a line, in basis points of its amount before it; a larger one is a supervisor's
 *    (`pos:manage_shifts`). 0 for every company, existing or new: no cashier grants a discount
 *    of their own until the company sets how much.
 *
 * Idempotent.
 */
export class PosDiscounts1790140000000 implements MigrationInterface {
  name = 'PosDiscounts1790140000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "pos_sales" ADD COLUMN IF NOT EXISTS "discount_total" numeric(14,2) NOT NULL DEFAULT 0`);
    await q.query(`ALTER TABLE "pos_sales" DROP CONSTRAINT IF EXISTS "CHK_pos_sales_discount_total"`);
    await q.query(`ALTER TABLE "pos_sales" ADD CONSTRAINT "CHK_pos_sales_discount_total" CHECK ("discount_total" >= 0)`);

    await q.query(`
      ALTER TABLE "organization_settings"
        ADD COLUMN IF NOT EXISTS "pos_cashier_discount_limit_bps" integer NOT NULL DEFAULT 0`);
    await q.query(`ALTER TABLE "organization_settings" DROP CONSTRAINT IF EXISTS "CHK_organization_settings_pos_cashier_discount_limit"`);
    await q.query(`
      ALTER TABLE "organization_settings"
        ADD CONSTRAINT "CHK_organization_settings_pos_cashier_discount_limit"
          CHECK ("pos_cashier_discount_limit_bps" BETWEEN 0 AND 10000)`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "organization_settings" DROP CONSTRAINT IF EXISTS "CHK_organization_settings_pos_cashier_discount_limit"`);
    await q.query(`ALTER TABLE "organization_settings" DROP COLUMN IF EXISTS "pos_cashier_discount_limit_bps"`);
    await q.query(`ALTER TABLE "pos_sales" DROP CONSTRAINT IF EXISTS "CHK_pos_sales_discount_total"`);
    await q.query(`ALTER TABLE "pos_sales" DROP COLUMN IF EXISTS "discount_total"`);
  }
}
