import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `WITHDRAWN`: an electronic document the authority never received, annulled without being sent
 * (QA-05).
 *
 * QA issued an E44 with ITBIS to a free-zone buyer, an E45 with a withholding and three E46: each
 * got its e-NCF and then failed the validation that runs before sending, attempt after attempt.
 * The DGII never received any of them, so their numbers were not spent there — but the product had
 * no state for «annulled, never sent»: `REJECTED` is the authority's word, and an `ERROR` is retried.
 * The next migration uses the value.
 *
 * Added on its own: a value added to an enum cannot be used in the transaction that adds it, and
 * migrations run one transaction each (`migrationsTransactionMode: 'each'`).
 */
export class FiscalSubmissionWithdrawnStatus1790131900000 implements MigrationInterface {
  name = 'FiscalSubmissionWithdrawnStatus1790131900000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TYPE "public"."fiscal_submissions_status_enum" ADD VALUE IF NOT EXISTS 'WITHDRAWN'`);
    // The events about documents share the statuses (`FiscalDocumentEvent.status`).
    await q.query(`ALTER TYPE "public"."fiscal_document_events_status_enum" ADD VALUE IF NOT EXISTS 'WITHDRAWN'`);
  }

  public async down(): Promise<void> {
    // PostgreSQL cannot drop one value of an enum. A row in `WITHDRAWN` is a document annulled
    // without being sent: dropping the value would have to rewrite that fact into a false one.
  }
}
