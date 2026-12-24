import { MigrationInterface, QueryRunner } from 'typeorm';
import { REISSUED_COUNTS } from './support/fiscal-attempts-1790132650000';

/**
 * Which of a submission's attempts were made for the document it carries now.
 *
 * `attempts` numbers the claims on a submission: it fences the workers off one another and names the
 * exchanges of its ledger, one row per claim and kind (`UQ_fiscal_submission_attempts_claim`).
 * Reissuing a rejected document set it back to zero, so that the corrected one started with a fresh
 * budget of retries — and its first claims took the numbers the rejected document's exchanges
 * already had. Each was thrown away as a stolen claim, unsent and unsaid, and the document waited
 * five minutes for every attempt the rejected one had had.
 *
 * The count now never goes back. `attempts_before` holds what it stood at when the document was last
 * replaced: what is left over it is the current document's own, which is what its retries are
 * measured by.
 *
 * A submission reissued before this has its ledger ahead of its count: the count is moved past it,
 * so the next claim takes a number nobody had.
 */
export class FiscalAttemptsPerDocument1790132650000 implements MigrationInterface {
  name = 'FiscalAttemptsPerDocument1790132650000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "fiscal_submissions" ADD COLUMN "attempts_before" integer NOT NULL DEFAULT 0`);
    for (const count of REISSUED_COUNTS) await q.query(count);
    await q.query(`
      ALTER TABLE "fiscal_submissions"
        ADD CONSTRAINT "CHK_fiscal_submissions_attempts_before" CHECK ("attempts_before" >= 0 AND "attempts_before" <= "attempts")
    `);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "fiscal_submissions" DROP CONSTRAINT "CHK_fiscal_submissions_attempts_before"`);
    // The count stays where it is: going back is what lost the attempts.
    await q.query(`ALTER TABLE "fiscal_submissions" DROP COLUMN "attempts_before"`);
  }
}
