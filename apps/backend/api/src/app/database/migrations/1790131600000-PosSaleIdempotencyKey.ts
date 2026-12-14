import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The till's `Idempotency-Key`, kept on the sale it produced (audit 2026-12-14, P-01).
 *
 * The idempotency record and the sale were written in different transactions: a process that died,
 * or a write that failed, after the sale committed and before the record was marked completed left
 * the key «in progress» for ever. Every retry was refused with 409, and the cashier's way out —
 * ringing the cart again — produced a second sale, a second comprobante and a second stock movement.
 *
 * Stored on the sale, in the sale's own transaction, the key now proves the sale happened: a retry
 * that finds it returns that sale, and the unique index makes two concurrent ones impossible.
 */
export class PosSaleIdempotencyKey1790131600000 implements MigrationInterface {
  name = 'PosSaleIdempotencyKey1790131600000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "pos_sales" ADD COLUMN IF NOT EXISTS "idempotency_key" varchar(255) NULL`);
    await q.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_pos_sales_org_idempotency_key" ON "pos_sales" ("organization_id", "idempotency_key") WHERE "idempotency_key" IS NOT NULL`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX IF EXISTS "UQ_pos_sales_org_idempotency_key"`);
    await q.query(`ALTER TABLE "pos_sales" DROP COLUMN IF EXISTS "idempotency_key"`);
  }
}
