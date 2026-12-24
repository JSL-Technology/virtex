import { MigrationInterface, QueryRunner } from 'typeorm';
import { LegacySubmission, authorityWordsOf, asLines, sortLegacyMessages } from './support/fiscal-notices-1790132200000';

/**
 * Who says what about an electronic document (QA-25).
 *
 * `fiscal_submissions.messages` was meant to be the authority's words, and every attempt appended to
 * it whatever the step had to say: the authority's answers, this application's own notices worded in
 * the language of whoever ran the job («No se pudo contactar a la autoridad fiscal…»), and before
 * QA-05 the reasons a regime refused to build the document. The QA run read seven copies of one error
 * under «Mensajes de DGII» for a document the DGII never saw, and «No se pudo contactar…» beside an
 * acceptance.
 *
 *  - `fiscal_submissions.messages`: the authority's words on its latest answer, and only those.
 *  - `fiscal_submissions.notice`: this application's notice, one per cause (key, params, since, at,
 *    occurrences); cleared when the cause is resolved.
 *  - `fiscal_submission_attempts.messages` and `.notice`: what each exchange heard and said, so
 *    replacing the latest answer loses nothing.
 *
 * What was stored is sorted out as it was written — by the texts this application wrote, frozen here
 * as they were (a migration describes the data it found, not the catalogue as it reads today):
 *
 *  - a document that never reached its authority (no handle, never sent, in a status the authority
 *    never answered) holds nothing the authority said, so every line it carries was ours;
 *  - elsewhere, a line that is a catalogue key, or one of the texts below, was ours; the rest is the
 *    authority's, kept once each in the order it first appeared;
 *  - an unfinished document's last notice of ours becomes its `notice`, with the data its text
 *    carried and how many times it was repeated;
 *  - a document refused by the pre-flight validation before QA-05 (its reasons flattened into
 *    prose, their data lost) is due again at once: the outbox rebuilds the refusal from the document
 *    itself, with every reason and its data, or sends it if it now passes.
 *
 * `down` drops the new columns. The lines removed are not put back: they were never the authority's.
 */
export class FiscalNoticesApartFromAuthorityWords1790132200000 implements MigrationInterface {
  name = 'FiscalNoticesApartFromAuthorityWords1790132200000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "fiscal_submissions" ADD COLUMN IF NOT EXISTS "notice" jsonb NULL`);
    await q.query(`
      ALTER TABLE "fiscal_submissions" ADD CONSTRAINT "CHK_fiscal_submissions_notice"
        CHECK ("notice" IS NULL OR jsonb_typeof("notice" -> 'messageKey') = 'string')`);
    await q.query(`COMMENT ON COLUMN "fiscal_submissions"."messages" IS 'The authority''s own words on its latest answer about the document, verbatim; each exchange''s are on its attempt.'`);
    await q.query(`COMMENT ON COLUMN "fiscal_submissions"."notice" IS 'This application''s notice on where the document stands, one per cause (key, params, since, at, occurrences); null when there is none.'`);

    await q.query(`
      ALTER TABLE "fiscal_submission_attempts"
        ADD COLUMN IF NOT EXISTS "messages" jsonb NOT NULL DEFAULT '[]',
        ADD COLUMN IF NOT EXISTS "notice" jsonb NULL`);
    await q.query(`COMMENT ON COLUMN "fiscal_submission_attempts"."messages" IS 'What the authority said in this exchange, verbatim; empty where it said nothing or was not reached.'`);
    await q.query(`COMMENT ON COLUMN "fiscal_submission_attempts"."notice" IS 'This application''s own notice on the exchange (catalogue key and params), never the authority''s words.'`);

    await this.sortSubmissions(q);
    await this.sortRejections(q);

    // Refused before QA-05: due now, so the refusal is rebuilt with its data, or the document sent.
    await q.query(`
      UPDATE "fiscal_submissions"
         SET "next_attempt_at" = NULL, "review_required_at" = NULL, "updated_at" = now()
       WHERE "status" = 'ERROR' AND "refusal" IS NULL AND "tracking_id" IS NULL AND "sent_at" IS NULL
         AND "last_error" LIKE 'e-CF rejected by pre-flight validation:%'`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "fiscal_submission_attempts" DROP COLUMN IF EXISTS "notice", DROP COLUMN IF EXISTS "messages"`);
    await q.query(`COMMENT ON COLUMN "fiscal_submissions"."messages" IS NULL`);
    await q.query(`ALTER TABLE "fiscal_submissions" DROP CONSTRAINT IF EXISTS "CHK_fiscal_submissions_notice"`);
    await q.query(`ALTER TABLE "fiscal_submissions" DROP COLUMN IF EXISTS "notice"`);
  }

  /** Every submission that carries messages, in batches by id so no batch holds the table. */
  private async sortSubmissions(q: QueryRunner): Promise<void> {
    let after = '00000000-0000-0000-0000-000000000000';
    for (;;) {
      const rows: LegacySubmission[] = await q.query(
        `SELECT "id", "status", "messages", "tracking_id" AS "trackingId", "sent_at" AS "sentAt", "updated_at" AS "updatedAt"
           FROM "fiscal_submissions"
          WHERE "id" > $1 AND jsonb_array_length("messages") > 0
          ORDER BY "id" LIMIT 500`,
        [after],
      );
      if (!rows.length) return;
      for (const row of rows) {
        const sorted = sortLegacyMessages(row);
        await q.query(
          `UPDATE "fiscal_submissions" SET "messages" = $2::jsonb, "notice" = COALESCE("notice", $3::jsonb) WHERE "id" = $1`,
          [row.id, JSON.stringify(sorted.messages), sorted.notice ? JSON.stringify(sorted.notice) : null],
        );
      }
      after = rows[rows.length - 1].id;
    }
  }

  /** The archive of attempts that did not stand keeps the authority's words, and only those. */
  private async sortRejections(q: QueryRunner): Promise<void> {
    let after = '00000000-0000-0000-0000-000000000000';
    for (;;) {
      const rows: Array<{ id: string; messages: unknown }> = await q.query(
        `SELECT "id", "messages" FROM "fiscal_submission_rejections"
          WHERE "id" > $1 AND jsonb_array_length("messages") > 0 ORDER BY "id" LIMIT 500`,
        [after],
      );
      if (!rows.length) return;
      for (const row of rows) {
        const words = authorityWordsOf(asLines(row.messages));
        await q.query(`UPDATE "fiscal_submission_rejections" SET "messages" = $2::jsonb WHERE "id" = $1`, [row.id, JSON.stringify(words)]);
      }
      after = rows[rows.length - 1].id;
    }
  }
}
