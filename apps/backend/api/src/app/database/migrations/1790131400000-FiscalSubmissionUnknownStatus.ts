import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `UNKNOWN`: a document that may have reached the authority, whose fate nobody knows yet (audit
 * 2026-12-13, H-02).
 *
 * A send that timed out after the request left, a connection reset while the answer was on its
 * way, a worker that died between the POST and writing down the answer: the authority may hold the
 * document — and may have accepted it — or may not. Until now that state had no name. It was folded
 * into `CONTINGENCY`, which also means «the authority could not be reached at all», so a retry could
 * not tell a document nobody received from one that may already be filed, and in certification,
 * where the DGII publishes no lookup by e-NCF, the retry sent it again blind.
 *
 * Added on its own: a value added to an enum cannot be used in the transaction that adds it, and
 * migrations run one transaction each (`migrationsTransactionMode: 'each'`). The next migration
 * uses it.
 */
export class FiscalSubmissionUnknownStatus1790131400000 implements MigrationInterface {
  name = 'FiscalSubmissionUnknownStatus1790131400000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TYPE "public"."fiscal_submissions_status_enum" ADD VALUE IF NOT EXISTS 'UNKNOWN'`);
    // The events about documents (commercial approval, annulment of a range) share the statuses:
    // a range annulment that timed out is just as unknown.
    await q.query(`ALTER TYPE "public"."fiscal_document_events_status_enum" ADD VALUE IF NOT EXISTS 'UNKNOWN'`);
  }

  public async down(): Promise<void> {
    // PostgreSQL cannot drop one value of an enum. A row in `UNKNOWN` is a document whose fate is
    // being reconciled: dropping the value would have to rewrite that fact into a false one.
  }
}
