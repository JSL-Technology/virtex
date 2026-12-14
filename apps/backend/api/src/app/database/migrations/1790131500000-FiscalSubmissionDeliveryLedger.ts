import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Every exchange with the authority, and every change of a document's state, written down where a
 * retry, an auditor and a person reconciling can read it (audit 2026-12-13, H-02).
 *
 * ## What this exists to stop from happening again
 *
 * Whether the document may already be at the authority was inferred from a counter of claims
 * (`attempts`) and from a status that meant two things. Nothing recorded that a request had LEFT:
 * a worker that died after the POST, or a database that failed after the answer came back, left a
 * row that looked exactly like one never sent. The retry then had to guess, and in certification it
 * guessed «send again».
 *
 *  - `fiscal_submission_attempts`: one row per transmission and per status query, opened BEFORE the
 *    request leaves (so a crash mid-exchange leaves an open row, which means «possibly delivered»),
 *    closed with what is known of the delivery — not delivered, delivered, or unknown — the HTTP
 *    status, the handle and the evidence. Unique per submission, claim and kind: one claim
 *    transmits once.
 *  - `fiscal_submission_transitions`: every change of status, tracking handle, review mark or
 *    retransmission authorization, written by a trigger, so no code path can change a document's
 *    state without leaving the fact behind; with the actor and reason the change was made under.
 *  - `fiscal_submissions.payload_sha256`: the digest of the sealed document, computed by the
 *    database. A sealed payload can be cleared (a corrected rejection is sealed afresh) but never
 *    rewritten in place: the trigger refuses it.
 *  - `fiscal_submissions.outcome_unknown_since`: since when the document's fate is unknown.
 *  - `fiscal_submissions.retransmission_authorized_*`: a person's explicit, recorded decision to
 *    send again a document whose fate cannot be established — the only way an uncertain document is
 *    resent where the authority offers nothing to ask.
 *
 * The ledger and the history go with their submission (ON DELETE CASCADE): the submission itself
 * can only be deleted under the fiscal retention exception, and its evidence follows it, never
 * outlives it pointing at nothing. Each is guarded by the same retention trigger on its own.
 */
export class FiscalSubmissionDeliveryLedger1790131500000 implements MigrationInterface {
  name = 'FiscalSubmissionDeliveryLedger1790131500000';

  public async up(q: QueryRunner): Promise<void> {
    const TENANT = `(NULLIF(current_setting('app.current_organization', true), ''))::uuid`;

    // ── The sealed document's digest, and its immutability ─────────────────────────────────────
    await q.query(`ALTER TABLE "fiscal_submissions" ADD COLUMN IF NOT EXISTS "payload_sha256" varchar(64) NULL`);
    await q.query(`ALTER TABLE "fiscal_submissions" ADD COLUMN IF NOT EXISTS "outcome_unknown_since" timestamptz NULL`);
    await q.query(`ALTER TABLE "fiscal_submissions" ADD COLUMN IF NOT EXISTS "retransmission_authorized_at" timestamptz NULL`);
    await q.query(`ALTER TABLE "fiscal_submissions" ADD COLUMN IF NOT EXISTS "retransmission_authorized_by" uuid NULL`);
    await q.query(`ALTER TABLE "fiscal_submissions" ADD COLUMN IF NOT EXISTS "retransmission_authorization_reason" text NULL`);
    await q.query(`
      UPDATE "fiscal_submissions" SET "payload_sha256" = encode(sha256(convert_to("payload", 'UTF8')), 'hex')
       WHERE "payload" IS NOT NULL AND "payload_sha256" IS NULL`);
    await q.query(`
      ALTER TABLE "fiscal_submissions" ADD CONSTRAINT "CHK_fiscal_submissions_payload_digest"
        CHECK (("payload" IS NULL) = ("payload_sha256" IS NULL))`);
    await q.query(`
      ALTER TABLE "fiscal_submissions" ADD CONSTRAINT "CHK_fiscal_submissions_retransmission_authorization"
        CHECK (("retransmission_authorized_at" IS NULL) = ("retransmission_authorized_by" IS NULL)
           AND ("retransmission_authorized_at" IS NULL) = ("retransmission_authorization_reason" IS NULL))`);
    await q.query(`
      CREATE INDEX "IDX_fiscal_submissions_unknown" ON "fiscal_submissions" ("organization_id", "outcome_unknown_since")
        WHERE "status" = 'UNKNOWN'`);

    await q.query(`
      CREATE OR REPLACE FUNCTION "virtex_seal_fiscal_payload"() RETURNS trigger AS $$
      BEGIN
        IF TG_OP = 'UPDATE' AND OLD."payload" IS NOT NULL AND NEW."payload" IS NOT NULL
           AND NEW."payload" IS DISTINCT FROM OLD."payload" THEN
          RAISE EXCEPTION 'fiscal submission %: a sealed document is never rewritten; clear it to seal a corrected one', OLD."id"
            USING ERRCODE = 'check_violation';
        END IF;
        NEW."payload_sha256" := CASE WHEN NEW."payload" IS NULL THEN NULL
                                     ELSE encode(sha256(convert_to(NEW."payload", 'UTF8')), 'hex') END;
        RETURN NEW;
      END
      $$ LANGUAGE plpgsql`);
    await q.query(`DROP TRIGGER IF EXISTS "trg_fiscal_submissions_seal" ON "fiscal_submissions"`);
    await q.query(`
      CREATE TRIGGER "trg_fiscal_submissions_seal" BEFORE INSERT OR UPDATE OF "payload", "payload_sha256" ON "fiscal_submissions"
        FOR EACH ROW EXECUTE FUNCTION "virtex_seal_fiscal_payload"()`);

    // ── The exchange ledger ─────────────────────────────────────────────────────────────────────
    await q.query(`
      CREATE TABLE "fiscal_submission_attempts" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL,
        "submission_id" uuid NOT NULL,
        "attempt" integer NOT NULL,
        "kind" varchar(16) NOT NULL,
        "environment" varchar(16) NULL,
        "payload_sha256" varchar(64) NULL,
        "started_at" timestamptz NOT NULL DEFAULT now(),
        "finished_at" timestamptz NULL,
        "delivery" varchar(16) NULL,
        "outcome" varchar(32) NULL,
        "http_status" integer NULL,
        "tracking_id" varchar(128) NULL,
        "authorized_by" uuid NULL,
        "evidence" jsonb NULL,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_fiscal_submission_attempts" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_fiscal_submission_attempts_kind" CHECK ("kind" IN ('TRANSMIT', 'STATUS')),
        CONSTRAINT "CHK_fiscal_submission_attempts_delivery"
          CHECK ("delivery" IS NULL OR "delivery" IN ('NOT_DELIVERED', 'DELIVERED', 'UNKNOWN')),
        CONSTRAINT "CHK_fiscal_submission_attempts_closed" CHECK (("finished_at" IS NULL) = ("delivery" IS NULL)),
        CONSTRAINT "CHK_fiscal_submission_attempts_attempt" CHECK ("attempt" >= 1),
        CONSTRAINT "FK_fiscal_submission_attempts_organization" FOREIGN KEY ("organization_id")
          REFERENCES "organizations"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_fiscal_submission_attempts_submission" FOREIGN KEY ("submission_id")
          REFERENCES "fiscal_submissions"("id") ON DELETE CASCADE
      )`);
    await q.query(
      `CREATE UNIQUE INDEX "UQ_fiscal_submission_attempts_claim" ON "fiscal_submission_attempts" ("submission_id", "attempt", "kind")`,
    );
    await q.query(
      `CREATE INDEX "IDX_fiscal_submission_attempts_submission" ON "fiscal_submission_attempts" ("organization_id", "submission_id", "started_at")`,
    );
    await q.query(
      `CREATE INDEX "IDX_fiscal_submission_attempts_open" ON "fiscal_submission_attempts" ("organization_id", "started_at") WHERE "finished_at" IS NULL`,
    );

    // ── The transition history ──────────────────────────────────────────────────────────────────
    await q.query(`
      CREATE TABLE "fiscal_submission_transitions" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "organization_id" uuid NOT NULL,
        "submission_id" uuid NOT NULL,
        "from_status" varchar(32) NULL,
        "to_status" varchar(32) NOT NULL,
        "tracking_id" varchar(128) NULL,
        "attempt" integer NOT NULL DEFAULT 0,
        "reason" text NULL,
        "actor_id" uuid NULL,
        "review_required" boolean NOT NULL DEFAULT false,
        "evidence" jsonb NULL,
        "created_at" timestamptz NOT NULL DEFAULT clock_timestamp(),
        CONSTRAINT "PK_fiscal_submission_transitions" PRIMARY KEY ("id"),
        CONSTRAINT "FK_fiscal_submission_transitions_organization" FOREIGN KEY ("organization_id")
          REFERENCES "organizations"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_fiscal_submission_transitions_submission" FOREIGN KEY ("submission_id")
          REFERENCES "fiscal_submissions"("id") ON DELETE CASCADE
      )`);
    await q.query(
      `CREATE INDEX "IDX_fiscal_submission_transitions_submission" ON "fiscal_submission_transitions" ("organization_id", "submission_id", "created_at")`,
    );

    await q.query(`
      CREATE OR REPLACE FUNCTION "virtex_record_fiscal_submission_transition"() RETURNS trigger AS $$
      BEGIN
        IF TG_OP = 'INSERT'
           OR NEW."status" IS DISTINCT FROM OLD."status"
           OR NEW."tracking_id" IS DISTINCT FROM OLD."tracking_id"
           OR (NEW."review_required_at" IS NULL) IS DISTINCT FROM (OLD."review_required_at" IS NULL)
           OR NEW."retransmission_authorized_at" IS DISTINCT FROM OLD."retransmission_authorized_at" THEN
          INSERT INTO "fiscal_submission_transitions"
            ("organization_id", "submission_id", "from_status", "to_status", "tracking_id", "attempt", "reason", "actor_id", "review_required", "evidence")
          VALUES (
            NEW."organization_id", NEW."id",
            CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD."status"::text END,
            NEW."status"::text, NEW."tracking_id", NEW."attempts",
            COALESCE(NULLIF(current_setting('virtex.fiscal_transition_reason', true), ''), NEW."last_error"),
            NULLIF(current_setting('virtex.fiscal_transition_actor', true), '')::uuid,
            NEW."review_required_at" IS NOT NULL,
            jsonb_strip_nulls(jsonb_build_object(
              'lastError', NEW."last_error",
              'sequenceConsumed', NEW."sequence_consumed",
              'payloadSha256', NEW."payload_sha256",
              'environment', NEW."environment",
              'outcomeUnknownSince', NEW."outcome_unknown_since",
              'retransmissionAuthorizedBy', NEW."retransmission_authorized_by",
              'retransmissionAuthorizationReason', NEW."retransmission_authorization_reason"
            ))
          );
        END IF;
        RETURN NULL;
      END
      $$ LANGUAGE plpgsql`);
    await q.query(`DROP TRIGGER IF EXISTS "trg_fiscal_submissions_transition" ON "fiscal_submissions"`);
    await q.query(`
      CREATE TRIGGER "trg_fiscal_submissions_transition" AFTER INSERT OR UPDATE ON "fiscal_submissions"
        FOR EACH ROW EXECUTE FUNCTION "virtex_record_fiscal_submission_transition"()`);

    // The state every existing document is in now, so its history starts somewhere.
    await q.query(`
      INSERT INTO "fiscal_submission_transitions" ("organization_id", "submission_id", "from_status", "to_status", "tracking_id", "attempt", "reason", "evidence")
      SELECT "organization_id", "id", NULL, "status"::text, "tracking_id", "attempts", 'migration.history_starts_here',
             jsonb_build_object('lastError', "last_error")
        FROM "fiscal_submissions"`);

    for (const table of ['fiscal_submission_attempts', 'fiscal_submission_transitions']) {
      await q.query(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY`);
      await q.query(`ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY`);
      await q.query(`DROP POLICY IF EXISTS tenant_isolation ON "${table}"`);
      await q.query(`
        CREATE POLICY tenant_isolation ON "${table}"
          USING ("organization_id" = ${TENANT}) WITH CHECK ("organization_id" = ${TENANT})`);
      await q.query(`
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
            GRANT SELECT, INSERT, UPDATE ON "${table}" TO virtex_app;
          END IF;
        END
        $$;`);
      // Evidence of what was declared and when: held for the fiscal retention period.
      await q.query(`DROP TRIGGER IF EXISTS "trg_${table}_fiscal_retention" ON "${table}"`);
      await q.query(`
        CREATE TRIGGER "trg_${table}_fiscal_retention" BEFORE DELETE ON "${table}"
          FOR EACH ROW EXECUTE FUNCTION "virtex_guard_fiscal_record_delete"('created_at', '')`);
    }

    // A transition is a fact: written once, never edited.
    await q.query(`
      CREATE OR REPLACE FUNCTION "virtex_fiscal_transition_immutable"() RETURNS trigger AS $$
      BEGIN
        RAISE EXCEPTION 'fiscal submission transitions are append-only' USING ERRCODE = 'check_violation';
      END
      $$ LANGUAGE plpgsql`);
    await q.query(`DROP TRIGGER IF EXISTS "trg_fiscal_submission_transitions_immutable" ON "fiscal_submission_transitions"`);
    await q.query(`
      CREATE TRIGGER "trg_fiscal_submission_transitions_immutable" BEFORE UPDATE ON "fiscal_submission_transitions"
        FOR EACH ROW EXECUTE FUNCTION "virtex_fiscal_transition_immutable"()`);

    // Each points at a submission of the same company only.
    await q.query(`SELECT virtex_install_same_tenant_guards()`);
  }

  public async down(q: QueryRunner): Promise<void> {
    // The attempts and transitions are the evidence of what was sent to the authority, and when. A
    // revert would drop them with their tables; once any exist, the way back is the previous image
    // over this schema (`docs/operacion/releases-y-reversion.md`), never this.
    const [kept] = await q.query(`
      SELECT (SELECT count(*) FROM "fiscal_submission_attempts")::int
           + (SELECT count(*) FROM "fiscal_submission_transitions")::int AS n`);
    if (Number(kept?.n ?? 0) > 0) {
      throw new Error(
        `FiscalSubmissionDeliveryLedger: ${kept.n} delivery record(s) exist; reverting would destroy the evidence ` +
          'of what was sent to the fiscal authority. Not reverted.',
      );
    }
    await q.query(`DROP TRIGGER IF EXISTS "trg_fiscal_submissions_transition" ON "fiscal_submissions"`);
    await q.query(`DROP TRIGGER IF EXISTS "trg_fiscal_submissions_seal" ON "fiscal_submissions"`);
    await q.query(`DROP FUNCTION IF EXISTS "virtex_record_fiscal_submission_transition"()`);
    await q.query(`DROP FUNCTION IF EXISTS "virtex_seal_fiscal_payload"()`);
    await q.query(`DROP TABLE IF EXISTS "fiscal_submission_transitions"`);
    await q.query(`DROP FUNCTION IF EXISTS "virtex_fiscal_transition_immutable"()`);
    await q.query(`DROP TABLE IF EXISTS "fiscal_submission_attempts"`);
    await q.query(`DROP INDEX IF EXISTS "IDX_fiscal_submissions_unknown"`);
    await q.query(`ALTER TABLE "fiscal_submissions" DROP CONSTRAINT IF EXISTS "CHK_fiscal_submissions_retransmission_authorization"`);
    await q.query(`ALTER TABLE "fiscal_submissions" DROP CONSTRAINT IF EXISTS "CHK_fiscal_submissions_payload_digest"`);
    for (const column of [
      'retransmission_authorization_reason',
      'retransmission_authorized_by',
      'retransmission_authorized_at',
      'outcome_unknown_since',
      'payload_sha256',
    ]) {
      await q.query(`ALTER TABLE "fiscal_submissions" DROP COLUMN IF EXISTS "${column}"`);
    }
  }
}
