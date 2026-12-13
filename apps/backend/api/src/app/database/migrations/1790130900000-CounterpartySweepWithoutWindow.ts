import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Every accepted e-CF a buyer receives is delivered, however long after its acceptance (audit
 * 2026-12-13, F-04).
 *
 * The sweep that fills the delivery outbox read only filings answered in the last thirty days, so
 * one accepted while it was not running — a stopped worker, an outage of the directory, a deploy
 * that lasted a month — was never delivered, and asking again for it answered «not found». A window
 * was how the sweep kept its query small. It now marks what it has looked at
 * (`counterparty_swept_at`) and reads, through a partial index, only what it has not.
 *
 * Filings that already have a delivery were looked at: they are marked so. Every other accepted
 * filing stays unmarked and is looked at by the next pass, which is what recovers the ones the
 * window left behind.
 */
export class CounterpartySweepWithoutWindow1790130900000 implements MigrationInterface {
  name = 'CounterpartySweepWithoutWindow1790130900000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "fiscal_submissions" ADD COLUMN IF NOT EXISTS "counterparty_swept_at" timestamptz NULL`);
    await q.query(
      `UPDATE "fiscal_submissions" s SET "counterparty_swept_at" = d."created_at"
         FROM "fiscal_counterparty_deliveries" d
        WHERE d."organization_id" = s."organization_id" AND d."submission_id" = s."id" AND s."counterparty_swept_at" IS NULL`,
    );
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_fiscal_submissions_counterparty_unswept" ON "fiscal_submissions" ("organization_id", "country_code")
        WHERE "counterparty_swept_at" IS NULL AND "status" IN ('ACCEPTED', 'ACCEPTED_WITH_OBSERVATIONS')`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX IF EXISTS "IDX_fiscal_submissions_counterparty_unswept"`);
    await q.query(`ALTER TABLE "fiscal_submissions" DROP COLUMN IF EXISTS "counterparty_swept_at"`);
  }
}
