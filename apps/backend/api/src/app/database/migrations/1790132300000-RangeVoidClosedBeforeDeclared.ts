import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A void of unused numbers is closed here first, and declared to the authority afterwards (R-18).
 *
 * `voidRange` held the range's row lock, and a pooled connection, for the whole HTTP exchange with
 * the DGII: every invoice of the type waited behind it, for as long as the authority took to answer.
 * Now the stretch is closed in a short transaction that also records the declaration, and the
 * declaration is sent with no transaction open, retried until the authority takes it.
 *
 *  - `stretch_closed_at`: when the stretch was closed here. A void from before this change was
 *    closed only once the authority took it, so it stays null: nothing says its numbers are closed.
 *  - `in_flight_until`: the lease of a transmission in progress, so the person asking again and the
 *    reconciler never send one declaration twice at once.
 *  - `notice`: this application's own notice, apart from the authority's words (QA-25). A failure
 *    used to write its own text into `messages`; the declarations that never reached the authority
 *    carry that text there, and it is moved to `notice`.
 *  - A partial index on what the reconciler reads: the voids closed here and not yet taken.
 */
export class RangeVoidClosedBeforeDeclared1790132300000 implements MigrationInterface {
  name = 'RangeVoidClosedBeforeDeclared1790132300000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "fiscal_document_events" ADD COLUMN IF NOT EXISTS "stretch_closed_at" timestamptz NULL`);
    await q.query(`ALTER TABLE "fiscal_document_events" ADD COLUMN IF NOT EXISTS "in_flight_until" timestamptz NULL`);
    await q.query(`ALTER TABLE "fiscal_document_events" ADD COLUMN IF NOT EXISTS "notice" jsonb NULL`);
    await q.query(`
      COMMENT ON COLUMN "fiscal_document_events"."stretch_closed_at" IS
        'When the stretch was closed here, before the authority was told; null for a verdict and for a void from before closing came first.'
    `);
    await q.query(`
      COMMENT ON COLUMN "fiscal_document_events"."in_flight_until" IS
        'Until when a transmission of this declaration is in progress; no second one starts before it lapses.'
    `);
    await q.query(`
      COMMENT ON COLUMN "fiscal_document_events"."notice" IS
        'This application''s notice on the declaration, one per cause (key, params, since, at, occurrences); never the authority''s words.'
    `);
    await q.query(`
      CREATE INDEX IF NOT EXISTS "IDX_fiscal_document_events_void_undeclared" ON "fiscal_document_events" ("organization_id")
       WHERE "kind" = 'NUMBER_RANGE_VOID' AND "stretch_closed_at" IS NOT NULL AND "status" IN ('PENDING', 'CONTINGENCY')
    `);

    // What a failure wrote into `messages` before anything reached the authority was this
    // application's own text: a catalogue key, or the text of an error.
    await q.query(`
      UPDATE "fiscal_document_events"
         SET "notice" = jsonb_build_object(
               'messageKey', CASE WHEN "messages"->>0 ~ '^[a-z][a-z0-9_]*(\\.[a-z0-9_]+)+$' THEN "messages"->>0
                                  WHEN "status" = 'CONTINGENCY' THEN 'einvoicing.events.authority_unreachable'
                                  ELSE 'einvoicing.events.step_failed' END,
               'params', CASE WHEN "messages"->>0 ~ '^[a-z][a-z0-9_]*(\\.[a-z0-9_]+)+$' OR "status" = 'CONTINGENCY' THEN '{}'::jsonb
                              ELSE jsonb_build_object('detail', "messages"->>0) END,
               'since', to_char("updated_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
               'at', to_char("updated_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
               'occurrences', 1),
             "messages" = '[]'::jsonb
       WHERE "status" IN ('ERROR', 'CONTINGENCY')
         AND "sent_at" IS NULL AND "tracking_id" IS NULL
         AND jsonb_typeof("messages") = 'array' AND jsonb_array_length("messages") > 0
    `);
  }

  public async down(q: QueryRunner): Promise<void> {
    // The notices go back into `messages`, where a failure used to write them, as their key or text.
    await q.query(`
      UPDATE "fiscal_document_events"
         SET "messages" = jsonb_build_array(COALESCE("notice"->'params'->>'detail', "notice"->>'messageKey'))
       WHERE "notice" IS NOT NULL AND jsonb_array_length(COALESCE("messages", '[]'::jsonb)) = 0
    `);
    await q.query(`DROP INDEX IF EXISTS "IDX_fiscal_document_events_void_undeclared"`);
    await q.query(`ALTER TABLE "fiscal_document_events" DROP COLUMN IF EXISTS "notice"`);
    await q.query(`ALTER TABLE "fiscal_document_events" DROP COLUMN IF EXISTS "in_flight_until"`);
    await q.query(`ALTER TABLE "fiscal_document_events" DROP COLUMN IF EXISTS "stretch_closed_at"`);
  }
}
