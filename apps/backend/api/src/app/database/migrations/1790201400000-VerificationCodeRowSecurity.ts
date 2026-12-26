import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `verification_codes` gets row-level security, and the application reaches it only through bounded
 * functions (AUDIT-008, 5e).
 *
 * ## What was wrong
 *
 *   - The table had no policy. Any request of any company could read every person's one-time codes
 *     (their hashes, the address or phone they were sent to), reset their attempt counters or
 *     delete them.
 *   - The brute-force limit could be bypassed. Each attempt read the row, added one to `attempts` in
 *     memory and saved it. Concurrent attempts all read the same count: 30 concurrent wrong guesses
 *     against a code limited to 5 were all evaluated, and the row was left at `attempts = 1`
 *     (measured in PostgreSQL 16 as `virtex_app`, before this migration).
 *   - Issuing was a DELETE and then an INSERT. Two concurrent sends left two live codes.
 *   - Nothing removed a code that was never used. Abandoned rows, with the address or phone, stayed
 *     forever.
 *   - The two lookups (`user_id` and `type`; `target` and `type`) had no index.
 *
 * ## The model
 *
 * A code belongs to a person (`user_id`: confirming their email or phone, the second factor of
 * their sign-in) or to an address or phone nobody has claimed yet (`user_id` null: the sign-up).
 * Both are reached the same way, by kind and by owner, through three functions:
 *
 *   - `verification_code_issue(kind, for_person, to_target, code_hash, code_payload, expires_at)`:
 *     replaces the owner's code of that kind with a new one. Serialised per owner and kind with a
 *     transaction-level advisory lock, so concurrent sends leave exactly one.
 *   - `verification_code_attempt(kind, for_person, to_target)`: counts one attempt on the owner's
 *     codes of that kind in a single UPDATE and returns them with the count each now has. Two
 *     attempts never see the same count, so the limit holds under any concurrency. What the
 *     application does with the count (the limit, the expiry) is decided in one place,
 *     `VerificationCodeStore`.
 *   - `verification_code_discard(kind, for_person, to_target)`: removes the owner's codes of that
 *     kind, once used, expired or exhausted.
 *
 * With `for_person`, the owner is the person the connection claims (`app.current_user_id`), and the
 * functions refuse if there is none. Without it, the owner is `to_target`, an address or phone
 * nobody holds yet: only codes with no person are reached. The code's hash leaves the database only
 * to the caller who named the owner; a hash is not the code.
 *
 * `verification_codes_purge_expired()` removes what expired more than an hour ago. The hour keeps
 * the "code expired" answer for someone who types one a little late.
 *
 * The functions are owned by `virtex_verification_codes`, which logs in as nobody and does not
 * bypass row-level security. Its policies admit codes with no person and those of the claimed
 * person (`verification_codes_issued`), and the purge of expired codes
 * (`verification_codes_expired_purge`). The application has no policy of its own here: every access
 * of this version goes through the functions.
 *
 * ## Deployment and recovery
 *
 *   - `up` changes no data: two partial indexes, the role (if missing), its grants, the functions
 *     and the policies, and RLS enabled and FORCED, in the migration's transaction. The indexes are
 *     built inside the transaction; the table holds only live and abandoned one-time codes.
 *   - The previous version over this schema (a rollback, docs/operacion/releases-y-reversion.md):
 *     its connections do not declare their person (`session-declarations.ts`), so
 *     `previous_version_sessions` gives them what their own schema did on this table, which had no
 *     row-level security. Its codes keep working, with its own race on the attempt count. This
 *     version's connections always declare it, and `TenantIsolationCheck` refuses to start without
 *     the declaration: the policy opens nothing to them. The next version drops it
 *     (tools/db/awaiting-removal.json).
 *   - `down` drops the policies, the functions and the indexes, revokes the role's grants and
 *     disables RLS: the table is exactly as before, no row lost. The role stays, as the other
 *     function owners do. A bad release is undone by starting the previous image over this schema,
 *     not by reverting this migration (docs/operacion/releases-y-reversion.md).
 */
export class VerificationCodeRowSecurity1790201400000 implements MigrationInterface {
  name = 'VerificationCodeRowSecurity1790201400000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const PERSON = `NULLIF(current_setting('app.current_user_id', true), '')::uuid`;
    const KIND = 'public.verification_codes_type_enum';

    await queryRunner.query(
      `CREATE INDEX "IDX_verification_codes_person_kind" ON "verification_codes" ("user_id", "type") WHERE "user_id" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_verification_codes_target_kind" ON "verification_codes" ("target", "type") WHERE "user_id" IS NULL`,
    );

    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_verification_codes') THEN
          CREATE ROLE virtex_verification_codes NOLOGIN NOBYPASSRLS;
        END IF;
      END
      $$
    `);
    await queryRunner.query(`GRANT USAGE ON SCHEMA public TO virtex_verification_codes`);
    await queryRunner.query(
      `GRANT SELECT ("id", "user_id", "target", "code", "payload", "type", "expiresAt", "attempts") ON "verification_codes" TO virtex_verification_codes`,
    );
    await queryRunner.query(
      `GRANT INSERT ("user_id", "target", "code", "payload", "type", "expiresAt") ON "verification_codes" TO virtex_verification_codes`,
    );
    await queryRunner.query(`GRANT UPDATE ("attempts", "last_attempt_at") ON "verification_codes" TO virtex_verification_codes`);
    await queryRunner.query(`GRANT DELETE ON "verification_codes" TO virtex_verification_codes`);

    // The owner a call names: the claimed person, or an address or phone nobody holds yet.
    const OWNER_CHECKS = `
        IF kind IS NULL THEN
          RAISE EXCEPTION 'verification codes are reached by their kind' USING ERRCODE = 'invalid_parameter_value';
        END IF;
        IF for_person IS NULL THEN
          RAISE EXCEPTION 'verification codes are reached by their owner' USING ERRCODE = 'invalid_parameter_value';
        END IF;
        IF for_person AND person IS NULL THEN
          RAISE EXCEPTION 'a person''s verification codes are reached as that person, and none is claimed'
            USING ERRCODE = 'insufficient_privilege';
        END IF;
        IF NOT for_person AND (to_target IS NULL OR to_target = '') THEN
          RAISE EXCEPTION 'a verification code with no person is reached by its address or phone'
            USING ERRCODE = 'invalid_parameter_value';
        END IF;`;
    const OF_OWNER = `v.type = kind AND CASE WHEN for_person THEN v.user_id = person ELSE v.user_id IS NULL AND v.target = to_target END`;

    await queryRunner.query(`
      CREATE FUNCTION public.verification_code_issue(
        kind ${KIND}, for_person boolean, to_target text, code_hash text, code_payload text, expires_at timestamptz
      )
        RETURNS void
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        person uuid := ${PERSON};
      BEGIN
        ${OWNER_CHECKS}
        IF code_hash IS NULL OR code_hash = '' OR expires_at IS NULL THEN
          RAISE EXCEPTION 'verification_code_issue needs the code''s hash and its expiry' USING ERRCODE = 'invalid_parameter_value';
        END IF;
        -- One live code per owner and kind: concurrent sends wait for each other.
        PERFORM pg_advisory_xact_lock(
          hashtextextended('verification_codes:' || kind::text || ':' || CASE WHEN for_person THEN person::text ELSE to_target END, 0)
        );
        DELETE FROM public.verification_codes AS v WHERE ${OF_OWNER};
        INSERT INTO public.verification_codes (user_id, target, code, payload, type, "expiresAt")
        VALUES (CASE WHEN for_person THEN person END, to_target, code_hash, code_payload, kind, expires_at);
      END
      $$
    `);
    await queryRunner.query(`
      CREATE FUNCTION public.verification_code_attempt(kind ${KIND}, for_person boolean, to_target text)
        RETURNS TABLE (code_hash text, code_target text, code_payload text, code_attempts integer, code_expires_at timestamptz)
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        person uuid := ${PERSON};
      BEGIN
        ${OWNER_CHECKS}
        RETURN QUERY
          UPDATE public.verification_codes AS v
             SET attempts = v.attempts + 1, last_attempt_at = now()
           WHERE ${OF_OWNER}
          RETURNING v.code::text, v.target::text, v.payload::text, v.attempts, v."expiresAt";
      END
      $$
    `);
    await queryRunner.query(`
      CREATE FUNCTION public.verification_code_discard(kind ${KIND}, for_person boolean, to_target text)
        RETURNS void
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        person uuid := ${PERSON};
      BEGIN
        ${OWNER_CHECKS}
        DELETE FROM public.verification_codes AS v WHERE ${OF_OWNER};
      END
      $$
    `);
    await queryRunner.query(`
      CREATE FUNCTION public.verification_codes_purge_expired()
        RETURNS integer
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        removed integer;
      BEGIN
        DELETE FROM public.verification_codes AS v WHERE v."expiresAt" < now() - interval '1 hour';
        GET DIAGNOSTICS removed = ROW_COUNT;
        RETURN removed;
      END
      $$
    `);
    const SIGNATURES = [
      `public.verification_code_issue(${KIND}, boolean, text, text, text, timestamptz)`,
      `public.verification_code_attempt(${KIND}, boolean, text)`,
      `public.verification_code_discard(${KIND}, boolean, text)`,
      `public.verification_codes_purge_expired()`,
    ];
    for (const signature of SIGNATURES) {
      await queryRunner.query(`ALTER FUNCTION ${signature} OWNER TO virtex_verification_codes`);
      await queryRunner.query(`REVOKE ALL ON FUNCTION ${signature} FROM PUBLIC`);
      await queryRunner.query(`
        DO $$
        BEGIN
          IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
            GRANT EXECUTE ON FUNCTION ${signature} TO virtex_app;
          END IF;
        END
        $$
      `);
    }

    await queryRunner.query(`ALTER TABLE "verification_codes" ENABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "verification_codes" FORCE ROW LEVEL SECURITY`);
    const ISSUED = `"user_id" IS NULL OR "user_id" = ${PERSON}`;
    await queryRunner.query(
      `CREATE POLICY verification_codes_issued ON "verification_codes" TO virtex_verification_codes USING (${ISSUED}) WITH CHECK (${ISSUED})`,
    );
    await queryRunner.query(
      `CREATE POLICY verification_codes_expired_purge ON "verification_codes" FOR DELETE TO virtex_verification_codes USING ("expiresAt" < now() - interval '1 hour')`,
    );
    // The previous version's connections, which never declare their person: what their own schema
    // gave them on this table (see the deployment notes above).
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          CREATE POLICY previous_version_sessions ON "verification_codes" TO virtex_app
            USING (NOT public.virtex_session_declares_person())
            WITH CHECK (NOT public.virtex_session_declares_person());
        END IF;
      END
      $$
    `);
    // The schema's owner maintains every row here too, as on every table under row-level security
    // (SchemaOwnerMaintainsEveryRow1790134400000); verify:rls refuses a table without it.
    await queryRunner.query(`SELECT virtex_let_owner_maintain()`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const KIND = 'public.verification_codes_type_enum';
    for (const policy of ['previous_version_sessions', 'verification_codes_expired_purge', 'verification_codes_issued', 'schema_owner']) {
      await queryRunner.query(`DROP POLICY IF EXISTS ${policy} ON "verification_codes"`);
    }
    await queryRunner.query(`ALTER TABLE "verification_codes" NO FORCE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "verification_codes" DISABLE ROW LEVEL SECURITY`);
    for (const signature of [
      `public.verification_codes_purge_expired()`,
      `public.verification_code_discard(${KIND}, boolean, text)`,
      `public.verification_code_attempt(${KIND}, boolean, text)`,
      `public.verification_code_issue(${KIND}, boolean, text, text, text, timestamptz)`,
    ]) {
      await queryRunner.query(`DROP FUNCTION IF EXISTS ${signature}`);
    }
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_verification_codes') THEN
          REVOKE ALL ON "verification_codes" FROM virtex_verification_codes;
        END IF;
      END
      $$
    `);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_verification_codes_target_kind"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_verification_codes_person_kind"`);
  }
}
