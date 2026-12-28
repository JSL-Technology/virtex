import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Every quantity is kept with six decimals (audit 2026-12-27, FU-12).
 *
 * Four columns kept fewer: an order of 0.375 kg could not be made, and a component of 0.00005 kg per
 * unit came out as 0.0001. Widened only: what they hold does not change, and the previous version
 * reads and writes them as before.
 */
const NARROW: ReadonlyArray<{ table: string; column: string; before: string }> = [
  { table: 'production_orders', column: 'quantityPlanned', before: 'numeric(10,2)' },
  { table: 'production_orders', column: 'quantityProduced', before: 'numeric(10,2)' },
  { table: 'bill_of_material_items', column: 'quantity', before: 'numeric(10,4)' },
  { table: 'price_list_items', column: 'min_quantity', before: 'numeric(14,4)' },
];

export class QuantitiesOfOneScale1790330000000 implements MigrationInterface {
  name = 'QuantitiesOfOneScale1790330000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    for (const { table, column } of NARROW) {
      await queryRunner.query(`ALTER TABLE "${table}" ALTER COLUMN "${column}" TYPE numeric(18,6)`);
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    for (const { table, column, before } of NARROW) {
      await queryRunner.query(`ALTER TABLE "${table}" ALTER COLUMN "${column}" TYPE ${before}`);
    }
  }
}
