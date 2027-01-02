import { MigrationInterface, QueryRunner } from 'typeorm';

/** Marks the ledger rows this migration writes, so down finds them and nothing else. */
const RECORDED_BY = 'FiscalLedgerRecordsEarlierTransmissions1790203400000';

/**
 * The delivery ledger records every transmission of a document, including those made before the
 * ledger existed (L-5).
 *
 * ## What was wrong
 *
 * FiscalSubmissionDeliveryLedger1790131500000 started the ledger and wrote, for each document that
 * already existed, a transition with the reason `migration.history_starts_here` and its attempt count.
 * It wrote no attempt for those earlier transmissions, so the ledger did not say they had happened.
 * `FiscalSubmissionService.priorDelivery` made up for it with a second query: no attempt in the
 * ledger, more than one claim, and that marker among the transitions meant «possibly delivered». A
 * reason text was a key of the logic, and the ledger was not the whole truth about what left.
 *
 * ## What changes
 *
 * Each of those earlier transmissions is written to the ledger as what it is: a TRANSMIT attempt,
 * closed when the ledger began, whose delivery is UNKNOWN. The rule that reads the ledger already
 * answers «possibly delivered» for an UNKNOWN delivery, so the reading does not change, and the code
 * no longer looks for the marker. The marker transitions stay: they are history, and the table only
 * grows.
 *
 * ## Deploy and recovery
 *
 *   - An attempt already in the ledger for the same document, number and kind is left as it is.
 *   - On a database where the ledger began before any document existed, as on every one this product
 *     has run on, there is nothing to write.
 *   - Down removes the attempts this migration wrote, found by `evidence.recordedBy`, under the
 *     retention override the fiscal records' guard provides for this, set for its own transaction.
 */
export class FiscalLedgerRecordsEarlierTransmissions1790203400000 implements MigrationInterface {
  name = 'FiscalLedgerRecordsEarlierTransmissions1790203400000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `
      INSERT INTO "fiscal_submission_attempts"
             ("organization_id", "submission_id", "attempt", "kind", "started_at", "finished_at", "delivery", "evidence")
      SELECT m."organization_id", m."submission_id", n.attempt, 'TRANSMIT', m."created_at", m."created_at", 'UNKNOWN',
             jsonb_build_object('recordedBy', $1::text, 'before', 'migration.history_starts_here')
        FROM "fiscal_submission_transitions" m
       CROSS JOIN LATERAL generate_series(1, m."attempt") AS n(attempt)
       WHERE m."reason" = 'migration.history_starts_here' AND m."attempt" > 0
      ON CONFLICT ("submission_id", "attempt", "kind") DO NOTHING
      `,
      [RECORDED_BY],
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`SET LOCAL virtex.fiscal_retention_override = 'on'`);
    await q.query(`DELETE FROM "fiscal_submission_attempts" WHERE "evidence" ->> 'recordedBy' = $1`, [RECORDED_BY]);
  }
}
