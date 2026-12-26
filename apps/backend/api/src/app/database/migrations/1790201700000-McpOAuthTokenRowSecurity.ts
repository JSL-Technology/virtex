import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `mcp_oauth_tokens` gets row-level security of its own (AUDIT-008, 5e).
 *
 * ## What was wrong
 *
 * A row is a token an external agent holds to act as a person in one company: only its SHA-256,
 * its kind (a one-hour access token, a 30-day refresh token), the authorisation it belongs to (its
 * family), the agent and the scope. The table had no policy: any request of any company could list
 * every person's connected agents, revive a revoked token or revoke someone else's. Two more:
 *
 *   - Rotating a refresh token was two statements: claim the presented one, then insert the new
 *     pair. A spent token presented again revokes the whole family, but a revocation that ran
 *     between the winner's claim and its insert missed the pair the winner then wrote: the
 *     authorisation a reuse should end lived on (RFC 9700 §4.14.2).
 *   - Nothing removed a token once it lapsed: every authorisation stayed for good.
 *
 * ## The policies
 *
 *   - `mcp_oauth_tokens_own` (all commands): the claimed person's tokens. The first pair is written
 *     as the person whose code was redeemed; listing and revoking one's connected agents is a
 *     request of the person.
 *   - `mcp_oauth_tokens_registry`, for `virtex_mcp_oauth_tokens` only: see below.
 *
 * ## Before anyone is authenticated: four bounded functions
 *
 *   - `mcp_oauth_token_resolve(hash)`: on every MCP call, the live access token whose hash this is:
 *     whose, in which company, for which agent and scope. It records its use at most every five
 *     minutes.
 *   - `mcp_oauth_token_rotate(hash, client, asked_scope, access_hash, refresh_hash, access_seconds,
 *     refresh_seconds)`: locks the presented refresh token. Unknown, or another agent's: nothing. Spent:
 *     revokes its whole family. Lapsed: nothing. A scope wider than granted: refused, without
 *     spending it. Otherwise it spends it and writes the new pair, in the same statement, so a
 *     concurrent reuse either finds the pair and revokes it or waits for it.
 *   - `mcp_oauth_token_revoke(hash)`: RFC 7009. The family of the token whose hash this is, revoked.
 *   - `mcp_oauth_tokens_purge_expired()`: removes the authorisations whose every token lapsed more
 *     than a day ago. While any token of a family lives, its spent ones stay: they are what detects
 *     a reuse.
 *
 * Their owner, `virtex_mcp_oauth_tokens`, logs in as nobody, does not bypass row-level security, may
 * read the columns the functions compare, update only `revoked_at` and `last_used_at`, insert a
 * rotation's pair, and delete. Each function's WHERE is what bounds it: a pair is written only for
 * the person, company, agent and family of the refresh token presented. Expiries are the database's
 * clock, the one they are compared on. Hashes are compared as `character(64)`, their type, so each
 * lookup is an index lookup.
 *
 * ## Deployment and recovery
 *
 *   - `up` changes no data: the role (if missing), its grants, the functions and the policies, and
 *     RLS enabled and FORCED, in the migration's transaction.
 *   - The previous version over this schema (a rollback, docs/operacion/releases-y-reversion.md):
 *     its connections do not declare their person (`session-declarations.ts`), so
 *     `previous_version_sessions` gives them what their own schema did on this table, which had no
 *     row-level security. Without it no agent could obtain, renew or use a token. This version's
 *     connections always declare it, and `TenantIsolationCheck` refuses to start without the
 *     declaration: the policy opens nothing to them. The next version drops it
 *     (tools/db/awaiting-removal.json).
 *   - `down` drops the policies and the functions, revokes the role's grants and disables RLS: the
 *     table is exactly as before, no row lost. The role stays, as the other function owners do.
 */
export class McpOAuthTokenRowSecurity1790201700000 implements MigrationInterface {
  name = 'McpOAuthTokenRowSecurity1790201700000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const PERSON = `NULLIF(current_setting('app.current_user_id', true), '')::uuid`;

    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_mcp_oauth_tokens') THEN
          CREATE ROLE virtex_mcp_oauth_tokens NOLOGIN NOBYPASSRLS;
        END IF;
      END
      $$
    `);
    await queryRunner.query(`GRANT USAGE ON SCHEMA public TO virtex_mcp_oauth_tokens`);
    await queryRunner.query(
      `GRANT SELECT ("id", "token_hash", "kind", "family_id", "client_id", "user_id", "organization_id", "scope", "expires_at", "revoked_at", "last_used_at") ON "mcp_oauth_tokens" TO virtex_mcp_oauth_tokens`,
    );
    await queryRunner.query(`GRANT UPDATE ("revoked_at", "last_used_at") ON "mcp_oauth_tokens" TO virtex_mcp_oauth_tokens`);
    await queryRunner.query(
      `GRANT INSERT ("token_hash", "kind", "family_id", "client_id", "user_id", "organization_id", "scope", "expires_at") ON "mcp_oauth_tokens" TO virtex_mcp_oauth_tokens`,
    );
    await queryRunner.query(`GRANT DELETE ON "mcp_oauth_tokens" TO virtex_mcp_oauth_tokens`);

    await queryRunner.query(`
      CREATE FUNCTION public.mcp_oauth_token_resolve(hash text)
        RETURNS TABLE (token_user uuid, token_organization uuid, token_client text, token_scope text, token_family uuid)
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        live record;
      BEGIN
        IF hash IS NULL OR hash = '' THEN
          RAISE EXCEPTION 'mcp_oauth_token_resolve needs the hash of the token presented' USING ERRCODE = 'invalid_parameter_value';
        END IF;
        SELECT t.id, t.user_id, t.organization_id, t.client_id, t.scope, t.family_id, t.last_used_at
          INTO live
          FROM public.mcp_oauth_tokens AS t
         WHERE t.token_hash = hash::bpchar AND t.kind = 'ACCESS' AND t.revoked_at IS NULL AND t.expires_at > now();
        IF NOT FOUND THEN
          RETURN;
        END IF;
        IF live.last_used_at IS NULL OR live.last_used_at < now() - interval '5 minutes' THEN
          UPDATE public.mcp_oauth_tokens AS t SET last_used_at = now() WHERE t.id = live.id;
        END IF;
        RETURN QUERY SELECT live.user_id, live.organization_id, live.client_id::text, live.scope::text, live.family_id;
      END
      $$
    `);
    await queryRunner.query(`
      CREATE FUNCTION public.mcp_oauth_token_rotate(
          hash text, client text, asked_scope text, access_hash text, refresh_hash text, access_seconds integer, refresh_seconds integer)
        RETURNS TABLE (token_outcome text, token_scope text)
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        presented record;
        granted text[];
        asked text[];
      BEGIN
        IF hash IS NULL OR hash = '' OR access_hash IS NULL OR refresh_hash IS NULL OR access_hash = refresh_hash THEN
          RAISE EXCEPTION 'mcp_oauth_token_rotate needs the presented hash and two distinct new ones' USING ERRCODE = 'invalid_parameter_value';
        END IF;
        IF access_seconds IS NULL OR access_seconds NOT BETWEEN 60 AND 86400
           OR refresh_seconds IS NULL OR refresh_seconds NOT BETWEEN 3600 AND 7776000 THEN
          RAISE EXCEPTION 'mcp_oauth_token_rotate: lifetimes out of bounds' USING ERRCODE = 'invalid_parameter_value';
        END IF;
        SELECT t.id, t.family_id, t.client_id, t.user_id, t.organization_id, t.scope, t.expires_at, t.revoked_at
          INTO presented
          FROM public.mcp_oauth_tokens AS t
         WHERE t.token_hash = hash::bpchar AND t.kind = 'REFRESH'
           FOR UPDATE;
        IF NOT FOUND OR presented.client_id IS DISTINCT FROM client THEN
          RETURN QUERY SELECT 'unknown'::text, NULL::text;
          RETURN;
        END IF;
        IF presented.revoked_at IS NOT NULL THEN
          -- A spent refresh token presented again: someone else has a copy. Everything from it goes,
          -- including a pair a concurrent rotation wrote: that rotation held this row's lock, so
          -- its pair is committed and visible to this statement.
          UPDATE public.mcp_oauth_tokens AS t SET revoked_at = now()
           WHERE t.family_id = presented.family_id AND t.revoked_at IS NULL;
          RETURN QUERY SELECT 'reused'::text, NULL::text;
          RETURN;
        END IF;
        IF presented.expires_at < now() THEN
          RETURN QUERY SELECT 'expired'::text, NULL::text;
          RETURN;
        END IF;
        granted := string_to_array(presented.scope::text, ' ');
        asked := coalesce(string_to_array(nullif(asked_scope, ''), ' '), granted);
        IF NOT (asked <@ granted) THEN
          RETURN QUERY SELECT 'wider-scope'::text, NULL::text;
          RETURN;
        END IF;
        UPDATE public.mcp_oauth_tokens AS t SET revoked_at = now() WHERE t.id = presented.id;
        INSERT INTO public.mcp_oauth_tokens (token_hash, kind, family_id, client_id, user_id, organization_id, scope, expires_at)
        VALUES
          (access_hash::bpchar, 'ACCESS', presented.family_id, presented.client_id, presented.user_id, presented.organization_id,
           array_to_string(asked, ' '), now() + make_interval(secs => access_seconds)),
          (refresh_hash::bpchar, 'REFRESH', presented.family_id, presented.client_id, presented.user_id, presented.organization_id,
           array_to_string(asked, ' '), now() + make_interval(secs => refresh_seconds));
        RETURN QUERY SELECT 'rotated'::text, array_to_string(asked, ' ');
      END
      $$
    `);
    await queryRunner.query(`
      CREATE FUNCTION public.mcp_oauth_token_revoke(hash text)
        RETURNS integer
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        family uuid;
        revoked integer;
      BEGIN
        IF hash IS NULL OR hash = '' THEN
          RETURN 0;
        END IF;
        SELECT t.family_id INTO family FROM public.mcp_oauth_tokens AS t WHERE t.token_hash = hash::bpchar;
        IF NOT FOUND THEN
          RETURN 0;
        END IF;
        UPDATE public.mcp_oauth_tokens AS t SET revoked_at = now() WHERE t.family_id = family AND t.revoked_at IS NULL;
        GET DIAGNOSTICS revoked = ROW_COUNT;
        RETURN revoked;
      END
      $$
    `);
    await queryRunner.query(`
      CREATE FUNCTION public.mcp_oauth_tokens_purge_expired()
        RETURNS integer
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        removed integer;
      BEGIN
        DELETE FROM public.mcp_oauth_tokens AS t
         WHERE t.family_id IN (
           SELECT f.family_id FROM public.mcp_oauth_tokens AS f
            GROUP BY f.family_id
           HAVING max(f.expires_at) < now() - interval '1 day'
         );
        GET DIAGNOSTICS removed = ROW_COUNT;
        RETURN removed;
      END
      $$
    `);
    const signatures = [
      'public.mcp_oauth_token_resolve(text)',
      'public.mcp_oauth_token_rotate(text, text, text, text, text, integer, integer)',
      'public.mcp_oauth_token_revoke(text)',
      'public.mcp_oauth_tokens_purge_expired()',
    ];
    for (const signature of signatures) {
      await queryRunner.query(`ALTER FUNCTION ${signature} OWNER TO virtex_mcp_oauth_tokens`);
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

    await queryRunner.query(`ALTER TABLE "mcp_oauth_tokens" ENABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "mcp_oauth_tokens" FORCE ROW LEVEL SECURITY`);
    const OWN = `"user_id" = ${PERSON}`;
    await queryRunner.query(`CREATE POLICY mcp_oauth_tokens_own ON "mcp_oauth_tokens" USING (${OWN}) WITH CHECK (${OWN})`);
    // The four functions above, each bounded by its own WHERE.
    await queryRunner.query(`CREATE POLICY mcp_oauth_tokens_registry ON "mcp_oauth_tokens" TO virtex_mcp_oauth_tokens USING (true) WITH CHECK (true)`);
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          CREATE POLICY previous_version_sessions ON "mcp_oauth_tokens" TO virtex_app
            USING (NOT public.virtex_session_declares_person())
            WITH CHECK (NOT public.virtex_session_declares_person());
        END IF;
      END
      $$
    `);
    await queryRunner.query(`SELECT virtex_let_owner_maintain()`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const policy of ['previous_version_sessions', 'mcp_oauth_tokens_registry', 'mcp_oauth_tokens_own', 'schema_owner']) {
      await queryRunner.query(`DROP POLICY IF EXISTS ${policy} ON "mcp_oauth_tokens"`);
    }
    await queryRunner.query(`ALTER TABLE "mcp_oauth_tokens" NO FORCE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "mcp_oauth_tokens" DISABLE ROW LEVEL SECURITY`);
    for (const signature of [
      'public.mcp_oauth_tokens_purge_expired()',
      'public.mcp_oauth_token_revoke(text)',
      'public.mcp_oauth_token_rotate(text, text, text, text, text, integer, integer)',
      'public.mcp_oauth_token_resolve(text)',
    ]) {
      await queryRunner.query(`DROP FUNCTION IF EXISTS ${signature}`);
    }
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_mcp_oauth_tokens') THEN
          REVOKE ALL ON "mcp_oauth_tokens" FROM virtex_mcp_oauth_tokens;
        END IF;
      END
      $$
    `);
  }
}
