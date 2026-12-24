import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The authority's messages, shown in the reader's language (see `AuthorityMessagePattern`).
 *
 * The messages themselves are already kept verbatim (QA-25); they are worded for a screen when it
 * reads them, from the market's catalogue, so a document received before this change is shown in
 * the reader's language as well. Two things were not kept, and are from now on:
 *
 *  - **The authority's code beside each message** (`message_codes`, text → code), on the document,
 *    on each exchange and on each archived rejection. The DGII sends one (`mensajes[].codigo`) and
 *    publishes no catalogue of them, so it is evidence to show beside the words, never a meaning.
 *    Earlier rows hold none: what was not kept cannot be recovered, and `{}` says so.
 *  - **The authority's words on a suspension, one by one** (`authority_suspension_messages`). They
 *    were kept joined into one sentence (`authority_suspension_reason`, «… · …»), which no catalogue
 *    can recognise; a suspension in force has them split back where they were joined, and the
 *    placeholder this application wrote when the authority said nothing is not taken for its words.
 *
 * `down` drops the new columns; the joined reason was never removed.
 */
export class AuthorityMessageCodes1790132600000 implements MigrationInterface {
  name = 'AuthorityMessageCodes1790132600000';

  public async up(q: QueryRunner): Promise<void> {
    for (const table of ['fiscal_submissions', 'fiscal_submission_attempts', 'fiscal_submission_rejections']) {
      await q.query(`ALTER TABLE "${table}" ADD COLUMN IF NOT EXISTS "message_codes" jsonb NOT NULL DEFAULT '{}'`);
      await q.query(`
        ALTER TABLE "${table}" ADD CONSTRAINT "CHK_${table}_message_codes"
          CHECK (jsonb_typeof("message_codes") = 'object')`);
      await q.query(
        `COMMENT ON COLUMN "${table}"."message_codes" IS 'The authority''s own code beside each of its messages, by the message''s text, as its answer carried it; empty where it carried none.'`,
      );
    }

    await q.query(`ALTER TABLE "fiscal_regime_settings" ADD COLUMN IF NOT EXISTS "authority_suspension_messages" jsonb NULL`);
    await q.query(`
      ALTER TABLE "fiscal_regime_settings" ADD CONSTRAINT "CHK_fiscal_regime_settings_suspension_messages"
        CHECK ("authority_suspension_messages" IS NULL OR jsonb_typeof("authority_suspension_messages") = 'array')`);
    await q.query(
      `COMMENT ON COLUMN "fiscal_regime_settings"."authority_suspension_messages" IS 'The authority''s words on the refusal that suspended the exchange, one by one and verbatim; null when it is not suspended.'`,
    );
    // A suspension in force: its words, split where they were joined. The placeholders were ours.
    await q.query(`
      UPDATE "fiscal_regime_settings"
         SET "authority_suspension_messages" = CASE
               WHEN "authority_suspension_reason" IS NULL
                 OR "authority_suspension_reason" = 'credentials refused'
                 OR "authority_suspension_reason" ~ '^einvoicing\\.[a-z_.]+$' THEN '[]'::jsonb
               ELSE to_jsonb(string_to_array("authority_suspension_reason", ' · '))
             END
       WHERE "authority_suspended_at" IS NOT NULL`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "fiscal_regime_settings" DROP CONSTRAINT IF EXISTS "CHK_fiscal_regime_settings_suspension_messages"`);
    await q.query(`ALTER TABLE "fiscal_regime_settings" DROP COLUMN IF EXISTS "authority_suspension_messages"`);
    for (const table of ['fiscal_submission_rejections', 'fiscal_submission_attempts', 'fiscal_submissions']) {
      await q.query(`ALTER TABLE "${table}" DROP CONSTRAINT IF EXISTS "CHK_${table}_message_codes"`);
      await q.query(`ALTER TABLE "${table}" DROP COLUMN IF EXISTS "message_codes"`);
    }
  }
}
