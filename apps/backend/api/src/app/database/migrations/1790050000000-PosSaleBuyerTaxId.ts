import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The buyer's tax identifier on a till sale.
 *
 * A buyer who gives their RNC or cédula at the till receives the document that credits them the
 * ITBIS (crédito fiscal, E31 / B01), not a consumo: the identifier is part of that document and of
 * the 607 line that reports it, and of the credit note of a later return. Recorded as the cashier
 * keyed it, without separators; null on a consumer sale.
 */
export class PosSaleBuyerTaxId1790050000000 implements MigrationInterface {
  name = 'PosSaleBuyerTaxId1790050000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "pos_sales" ADD COLUMN IF NOT EXISTS "customer_tax_id" varchar(20)`);
    // A sale that names a tax identifier names the buyer too: the crédito fiscal states both.
    await queryRunner.query(
      `ALTER TABLE "pos_sales" ADD CONSTRAINT "CHK_pos_sales_buyer_named" CHECK ("customer_tax_id" IS NULL OR "customerName" IS NOT NULL)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "pos_sales" DROP CONSTRAINT IF EXISTS "CHK_pos_sales_buyer_named"`);
    await queryRunner.query(`ALTER TABLE "pos_sales" DROP COLUMN IF EXISTS "customer_tax_id"`);
  }
}
