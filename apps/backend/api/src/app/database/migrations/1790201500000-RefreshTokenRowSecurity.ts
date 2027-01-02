import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `refresh_tokens` gets row-level security of its own (AUDIT-008, 5e).
 *
 * ## What was wrong
 *
 * A row is one link of a person's session: when and where it was opened (masked and encrypted IP,
 * device, place), whether it was "remembered", whether it is an impersonation and by whom, and the
 * hash of the token that renews it. The table had no policy: any request of any company could list
 * every person's sessions and where they came from, revoke them, or mark a revoked one live again.
 * What kept them apart was a `WHERE user_id = …` in `SessionService`.
 *
 * ## The policies
 *
 *   - `refresh_tokens_own` (all commands): the claimed person's own sessions (`app.current_user_id`,
 *     ADR-0043). Signing in, renewing, listing, ending one or the others: all of it is the
 *     person's, and runs as them.
 *   - `refresh_tokens_registry`, for `virtex_session_registry` only: see below.
 *
 * ## What is asked about somebody else's sessions: four bounded functions
 *
 *   - `refresh_session_is_revoked(session)`: whether a session is over (every row revoked or
 *     expired, or none left). The guard asks it before the request is authenticated, about the
 *     session its access token names. It answers yes or no and nothing else; with no session id,
 *     yes.
 *   - `refresh_sessions_end_all(person)`: ends every session of `person` and raises their token
 *     version, in one statement, and returns the sessions it ended. Allowed to the person, and to a
 *     company `person` is a member of (removing, blocking or signing out a member). It reads the
 *     memberships under their own policy as the claimed company (`memberships_company_reads`), so a
 *     company reaches its members and nobody else.
 *   - `refresh_tokens_purge(cutoff, batch)`: removes up to `batch` rows that expired, or were
 *     revoked, before `cutoff`. The nightly sweep, with nobody claimed. `cutoff` may not be in the
 *     future: a live session is never swept.
 *   - `refresh_session_origin(session)`: the encrypted address a session came from, for the
 *     account's home company only (`users.organization_id`, the claimed company). The forensic read
 *     behind `users:sessions_forensics` and a step-up.
 *
 * The functions are owned by `virtex_session_registry`, which logs in as nobody, does not bypass
 * row-level security, and may read only the columns they need, update only `is_revoked` and
 * `revoked_at` (and `user_security.token_version`), and delete. Each function's WHERE is what
 * bounds it.
 *
 * `refresh_session_origin` reads `users` and `refresh_sessions_end_all` raises
 * `user_security.token_version` as `virtex_session_registry`. If those tables get policies of their
 * own, the role needs one there, or the forensic read finds nothing and ending a member's sessions
 * fails: the migration that adds them must include it.
 *
 * ## Deployment and recovery
 *
 *   - `up` changes no data: the role (if missing), its grants, the functions and the policies, and
 *     RLS enabled and FORCED, in the migration's transaction.
 *   - The previous version over this schema (a rollback, docs/operacion/releases-y-reversion.md):
 *     its connections do not declare their person (`session-declarations.ts`), so
 *     `previous_version_sessions` gives them what their own schema did on this table, which had no
 *     row-level security. Without it nobody could sign in (the new session row is refused) and no
 *     session could be renewed. This version's connections always declare it, and
 *     `TenantIsolationCheck` refuses to start without the declaration: the policy opens nothing to
 *     them. The next version drops it (tools/db/awaiting-removal.json).
 *   - `down` drops the policies and the functions, revokes the role's grants and disables RLS: the
 *     table is exactly as before, no row lost. The role stays, as the other function owners do. A
 *     bad release is undone by starting the previous image over this schema, not by reverting this
 *     migration (docs/operacion/releases-y-reversion.md).
 */
export class RefreshTokenRowSecurity1790201500000 implements MigrationInterface {
  name = 'RefreshTokenRowSecurity1790201500000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const PERSON = `NULLIF(current_setting('app.current_user_id', true), '')::uuid`;
    const COMPANY = `NULLIF(current_setting('app.current_organization', true), '')::uuid`;

    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_session_registry') THEN
          CREATE ROLE virtex_session_registry NOLOGIN NOBYPASSRLS;
        END IF;
      END
      $$
    `);
    await queryRunner.query(`GRANT USAGE ON SCHEMA public TO virtex_session_registry`);
    await queryRunner.query(
      `GRANT SELECT ("id", "session_id", "user_id", "is_revoked", "revoked_at", "expiresAt", "created_at", "last_active_at", "encrypted_ip") ON "refresh_tokens" TO virtex_session_registry`,
    );
    await queryRunner.query(`GRANT UPDATE ("is_revoked", "revoked_at") ON "refresh_tokens" TO virtex_session_registry`);
    await queryRunner.query(`GRANT DELETE ON "refresh_tokens" TO virtex_session_registry`);
    await queryRunner.query(`GRANT SELECT ("user_id", "organization_id") ON "user_organizations" TO virtex_session_registry`);
    await queryRunner.query(`GRANT SELECT ("id", "organization_id") ON "users" TO virtex_session_registry`);
    // Raising the version reads it (`token_version + 1`), which needs SELECT on the column too.
    await queryRunner.query(`GRANT SELECT ("user_id", "token_version"), UPDATE ("token_version") ON "user_security" TO virtex_session_registry`);

    await queryRunner.query(`
      CREATE FUNCTION public.refresh_session_is_revoked(session uuid)
        RETURNS boolean
        LANGUAGE plpgsql
        STABLE
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      BEGIN
        IF session IS NULL THEN
          RETURN true;
        END IF;
        RETURN NOT EXISTS (
          SELECT 1 FROM public.refresh_tokens AS rt
           WHERE rt.session_id = session AND NOT rt.is_revoked AND rt."expiresAt" >= now()
        );
      END
      $$
    `);
    await queryRunner.query(`
      CREATE FUNCTION public.refresh_sessions_end_all(person uuid)
        RETURNS SETOF uuid
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        acting_person uuid := ${PERSON};
        acting_company uuid := ${COMPANY};
        allowed boolean;
      BEGIN
        IF person IS NULL THEN
          RAISE EXCEPTION 'refresh_sessions_end_all needs the person whose sessions end' USING ERRCODE = 'invalid_parameter_value';
        END IF;
        -- Never NULL: with nobody claimed, "person = acting_person" is NULL, and "IF NOT (NULL OR
        -- false)" does not raise. Each term below is true or false.
        allowed := coalesce(person = acting_person, false)
          OR (acting_company IS NOT NULL AND EXISTS (
                SELECT 1 FROM public.user_organizations AS m
                 WHERE m.user_id = person AND m.organization_id = acting_company));
        IF NOT allowed THEN
          RAISE EXCEPTION 'a person''s sessions are ended by that person or by a company they belong to'
            USING ERRCODE = 'insufficient_privilege';
        END IF;
        UPDATE public.user_security AS s SET token_version = s.token_version + 1 WHERE s.user_id = person;
        RETURN QUERY
          WITH ended AS (
            UPDATE public.refresh_tokens AS rt
               SET is_revoked = true, revoked_at = now()
             WHERE rt.user_id = person AND NOT rt.is_revoked
            RETURNING rt.session_id
          )
          SELECT DISTINCT ended.session_id FROM ended;
      END
      $$
    `);
    await queryRunner.query(`
      CREATE FUNCTION public.refresh_tokens_purge(cutoff timestamptz, batch integer)
        RETURNS integer
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        removed integer;
      BEGIN
        IF cutoff IS NULL OR cutoff > now() THEN
          RAISE EXCEPTION 'refresh_tokens_purge sweeps only what ended before now' USING ERRCODE = 'invalid_parameter_value';
        END IF;
        IF batch IS NULL OR batch < 1 OR batch > 10000 THEN
          RAISE EXCEPTION 'refresh_tokens_purge sweeps between 1 and 10000 rows at a time' USING ERRCODE = 'invalid_parameter_value';
        END IF;
        DELETE FROM public.refresh_tokens AS rt
         WHERE rt.id IN (
           SELECT old.id FROM public.refresh_tokens AS old
            WHERE old."expiresAt" < cutoff OR (old.is_revoked AND old.revoked_at < cutoff)
            LIMIT batch
         );
        GET DIAGNOSTICS removed = ROW_COUNT;
        RETURN removed;
      END
      $$
    `);
    await queryRunner.query(`
      CREATE FUNCTION public.refresh_session_origin(session uuid)
        RETURNS TABLE (owner_id uuid, encrypted_origin text, recorded_at timestamptz)
        LANGUAGE plpgsql
        STABLE
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        acting_company uuid := ${COMPANY};
      BEGIN
        IF acting_company IS NULL THEN
          RAISE EXCEPTION 'where a session came from is read by the account''s company, and none is claimed'
            USING ERRCODE = 'insufficient_privilege';
        END IF;
        RETURN QUERY
          SELECT rt.user_id, rt.encrypted_ip::text, coalesce(rt.last_active_at, rt.created_at)
            FROM public.refresh_tokens AS rt
            JOIN public.users AS u ON u.id = rt.user_id
           WHERE rt.session_id = session AND u.organization_id = acting_company
           ORDER BY rt.created_at DESC
           LIMIT 1;
      END
      $$
    `);
    for (const signature of [
      'public.refresh_session_is_revoked(uuid)',
      'public.refresh_sessions_end_all(uuid)',
      'public.refresh_tokens_purge(timestamptz, integer)',
      'public.refresh_session_origin(uuid)',
    ]) {
      await queryRunner.query(`ALTER FUNCTION ${signature} OWNER TO virtex_session_registry`);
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

    await queryRunner.query(`ALTER TABLE "refresh_tokens" ENABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "refresh_tokens" FORCE ROW LEVEL SECURITY`);
    const OWN = `"user_id" = ${PERSON}`;
    await queryRunner.query(`CREATE POLICY refresh_tokens_own ON "refresh_tokens" USING (${OWN}) WITH CHECK (${OWN})`);
    // The four functions above, each bounded by its own WHERE.
    await queryRunner.query(`CREATE POLICY refresh_tokens_registry ON "refresh_tokens" TO virtex_session_registry USING (true) WITH CHECK (true)`);
    // The previous version's connections, which never declare their person: what their own schema
    // gave them on this table (see the deployment notes above).
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          CREATE POLICY previous_version_sessions ON "refresh_tokens" TO virtex_app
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
    for (const policy of ['previous_version_sessions', 'refresh_tokens_registry', 'refresh_tokens_own', 'schema_owner']) {
      await queryRunner.query(`DROP POLICY IF EXISTS ${policy} ON "refresh_tokens"`);
    }
    await queryRunner.query(`ALTER TABLE "refresh_tokens" NO FORCE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "refresh_tokens" DISABLE ROW LEVEL SECURITY`);
    for (const signature of [
      'public.refresh_session_origin(uuid)',
      'public.refresh_tokens_purge(timestamptz, integer)',
      'public.refresh_sessions_end_all(uuid)',
      'public.refresh_session_is_revoked(uuid)',
    ]) {
      await queryRunner.query(`DROP FUNCTION IF EXISTS ${signature}`);
    }
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_session_registry') THEN
          REVOKE ALL ON "refresh_tokens" FROM virtex_session_registry;
          REVOKE ALL ON "user_organizations" FROM virtex_session_registry;
          REVOKE ALL ON "users" FROM virtex_session_registry;
          REVOKE ALL ON "user_security" FROM virtex_session_registry;
        END IF;
      END
      $$
    `);
  }
}
