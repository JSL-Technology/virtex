import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The lines of a receipt and of a payment, found by the document they belong to (audit 2026-12-28, SD-07).
 *
 * Neither column had an index. A statement of account asks for the lines of each receipt, and each
 * time read the lines of every company; and a deleted receipt looked for its own the same way.
 */
const INDEXES: ReadonlyArray<{ name: string; table: string; column: string }> = [
  { name: 'IDX_customer_payment_lines_payment', table: 'customer_payment_lines', column: 'payment_id' },
  { name: 'IDX_vendor_payments_batch', table: 'vendor_payment', column: 'payment_batch_id' },
];

export class LinesOfAReceipt1790350000000 implements MigrationInterface {
  name = 'LinesOfAReceipt1790350000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    for (const { name, table, column } of INDEXES) {
      await queryRunner.query(`CREATE INDEX "${name}" ON "${table}" ("${column}")`);
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    for (const { name } of INDEXES) {
      await queryRunner.query(`DROP INDEX "${name}"`);
    }
  }
}
