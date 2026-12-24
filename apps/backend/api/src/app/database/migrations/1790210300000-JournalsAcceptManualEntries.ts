import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Which journals take an entry a person writes (audit 2026-12-21, C-10).
 *
 * A manual entry was accepted in Sales, Payroll or the Close, so what those journals held could not be
 * tied to their documents. The journals of a process now take only that process's entries; the general,
 * bank and cash journals take a person's; a journal the company created takes them unless it says not.
 *
 * The codes are written out: a migration states what it did on the day it ran, and does not change
 * when the catalogue (`SYSTEM_JOURNALS`) does. Entries already posted by hand in one of these journals
 * stay where they are.
 */
export class JournalsAcceptManualEntries1790210300000 implements MigrationInterface {
  name = 'JournalsAcceptManualEntries1790210300000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "journals" ADD COLUMN IF NOT EXISTS "accepts_manual_entries" boolean NOT NULL DEFAULT true`);
    await q.query(`
      UPDATE "journals" SET "accepts_manual_entries" = false
       WHERE "code" IN ('VENTAS', 'COMPRAS', 'COBROS', 'PAGOS', 'NOMINA', 'DEPREC', 'CIERRE', 'CONCIL', 'ACT-FIJOS', 'AJU-INF')
    `);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "journals" DROP COLUMN IF EXISTS "accepts_manual_entries"`);
  }
}
