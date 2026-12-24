import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A supplier bill's line keeps the quantity and the price it was billed with, up to six decimals,
 * and a total as large as the bill's.
 *
 * Quantity and price were cut to two decimals on the way into the table while the total was computed
 * from what had been typed: 1.375 gallons at 293.60 were stored as 1.38 × 293.60 = 403.70. Reading
 * the bill back did not multiply out, and an electronic document built from its lines (QA-01) has
 * to. And a line of 100 million or more did not fit at all.
 */
export class VendorBillLinePrecision1790132800000 implements MigrationInterface {
  name = 'VendorBillLinePrecision1790132800000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE "vendor_bill_line"
        ALTER COLUMN "quantity" TYPE numeric(18,6),
        ALTER COLUMN "unitPrice" TYPE numeric(18,6),
        ALTER COLUMN "total" TYPE numeric(18,2)
    `);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE "vendor_bill_line"
        ALTER COLUMN "quantity" TYPE numeric(10,2),
        ALTER COLUMN "unitPrice" TYPE numeric(10,2),
        ALTER COLUMN "total" TYPE numeric(10,2)
    `);
  }
}
