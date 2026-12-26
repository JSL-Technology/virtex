import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `mcp_oauth_codes` gets row-level security of its own (AUDIT-008, 5e).
 *
 * ## What was wrong
 *
 * A row is a person's consent, in one company, for an external agent: which agent, where to send
 * the person back, what it may do, and the PKCE challenge the code is redeemed against. The table
 * had no policy: any request of any company could list everyone's consents, or mark a used code
 * unused. And nothing deleted a code once it lapsed: a code lives for one minute, and its row (the
 * person, the company, the agent's address) stayed forever.
 *
 * ## The policies
 *
 *   - `mcp_oauth_codes_issued` (all commands): the claimed person's codes in the claimed company.
 *     Issuing one is the consent screen, a request of the company the person acts for.
 *   - `mcp_oauth_codes_redeem`, for `virtex_mcp_oauth_codes` only: see below.
 *
 * ## Before anyone is authenticated: two bounded functions
 *
 *   - `mcp_oauth_code_redeem(hash, client, redirect, challenge)`: the agent presents its code at
 *     the token endpoint, with nobody signed in. The function locks the code by its hash (the hash
 *     of a 256-bit random secret) and redeems it only for the client and address it was issued to,
 *     and only if `challenge` (the S256 of the verifier, computed by the caller) is the one agreed
 *     at consent. It answers what happened, and for a redeemed code, whose and what scope. Locking
 *     it is what makes "once" hold under a race: the second presenter waits and finds it used.
 *     A wrong client, address or verifier does not spend the code.
 *   - `mcp_oauth_codes_purge_expired()`: removes the codes that lapsed more than an hour ago, used
 *     or not, of anyone. `McpOAuthCodeRetentionService` calls it every hour.
 *
 * Their owner, `virtex_mcp_oauth_codes`, logs in as nobody, does not bypass row-level security, may
 * read only the columns the redemption compares, update only `used_at`, and delete. Each function's
 * WHERE is what bounds it. The verifier never reaches the database: only its S256, which is the
 * public challenge itself.
 *
 * ## Deployment and recovery
 *
 *   - `up` changes no data: the role (if missing), its grants, the functions and the policies, and
 *     RLS enabled and FORCED, in the migration's transaction.
 *   - The previous version over this schema (a rollback, docs/operacion/releases-y-reversion.md):
 *     its connections do not declare their person (`session-declarations.ts`), so
 *     `previous_version_sessions` gives them what their own schema did on this table, which had no
 *     row-level security. Without it no agent could exchange a code. This version's connections
 *     always declare it, and `TenantIsolationCheck` refuses to start without the declaration: the
 *     policy opens nothing to them. The next version drops it (tools/db/awaiting-removal.json).
 *   - `down` drops the policies and the functions, revokes the role's grants and disables RLS: the
 *     table is exactly as before, no row lost. The role stays, as the other function owners do.
 */
export class McpOAuthCodeRowSecurity1790201600000 implements MigrationInterface {
  name = 'McpOAuthCodeRowSecurity1790201600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const PERSON = `NULLIF(current_setting('app.current_user_id', true), '')::uuid`;
    const COMPANY = `NULLIF(current_setting('app.current_organization', true), '')::uuid`;

    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_mcp_oauth_codes') THEN
          CREATE ROLE virtex_mcp_oauth_codes NOLOGIN NOBYPASSRLS;
        END IF;
      END
      $$
    `);
    await queryRunner.query(`GRANT USAGE ON SCHEMA public TO virtex_mcp_oauth_codes`);
    await queryRunner.query(
      `GRANT SELECT ("code_hash", "client_id", "user_id", "organization_id", "redirect_uri", "code_challenge", "scope", "expires_at", "used_at") ON "mcp_oauth_codes" TO virtex_mcp_oauth_codes`,
    );
    await queryRunner.query(`GRANT UPDATE ("used_at") ON "mcp_oauth_codes" TO virtex_mcp_oauth_codes`);
    await queryRunner.query(`GRANT DELETE ON "mcp_oauth_codes" TO virtex_mcp_oauth_codes`);

    await queryRunner.query(`
      CREATE FUNCTION public.mcp_oauth_code_redeem(hash text, client text, redirect text, challenge text)
        RETURNS TABLE (code_outcome text, code_user uuid, code_organization uuid, code_scope text)
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        issued record;
      BEGIN
        IF hash IS NULL OR hash = '' THEN
          RAISE EXCEPTION 'mcp_oauth_code_redeem needs the hash of the code presented' USING ERRCODE = 'invalid_parameter_value';
        END IF;
        SELECT c.client_id, c.redirect_uri, c.code_challenge, c.user_id, c.organization_id, c.scope, c.expires_at, c.used_at
          INTO issued
          FROM public.mcp_oauth_codes AS c
         -- The column is character(64): compared with text, the column is cast and the key is read
         -- in full; compared as character, it is a lookup.
         WHERE c.code_hash = hash::bpchar
           FOR UPDATE;
        IF NOT FOUND OR issued.used_at IS NOT NULL OR issued.expires_at < now() THEN
          RETURN QUERY SELECT 'invalid'::text, NULL::uuid, NULL::uuid, NULL::text;
          RETURN;
        END IF;
        IF issued.client_id IS DISTINCT FROM client OR issued.redirect_uri IS DISTINCT FROM redirect THEN
          RETURN QUERY SELECT 'wrong-client'::text, NULL::uuid, NULL::uuid, NULL::text;
          RETURN;
        END IF;
        IF challenge IS NULL OR issued.code_challenge IS DISTINCT FROM challenge THEN
          RETURN QUERY SELECT 'wrong-verifier'::text, NULL::uuid, NULL::uuid, NULL::text;
          RETURN;
        END IF;
        UPDATE public.mcp_oauth_codes AS c SET used_at = now() WHERE c.code_hash = hash::bpchar;
        RETURN QUERY SELECT 'redeemed'::text, issued.user_id, issued.organization_id, issued.scope::text;
      END
      $$
    `);
    await queryRunner.query(`
      CREATE FUNCTION public.mcp_oauth_codes_purge_expired()
        RETURNS integer
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        removed integer;
      BEGIN
        DELETE FROM public.mcp_oauth_codes AS c WHERE c.expires_at < now() - interval '1 hour';
        GET DIAGNOSTICS removed = ROW_COUNT;
        RETURN removed;
      END
      $$
    `);
    for (const signature of ['public.mcp_oauth_code_redeem(text, text, text, text)', 'public.mcp_oauth_codes_purge_expired()']) {
      await queryRunner.query(`ALTER FUNCTION ${signature} OWNER TO virtex_mcp_oauth_codes`);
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

    await queryRunner.query(`ALTER TABLE "mcp_oauth_codes" ENABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "mcp_oauth_codes" FORCE ROW LEVEL SECURITY`);
    const ISSUED = `"user_id" = ${PERSON} AND "organization_id" = ${COMPANY}`;
    await queryRunner.query(`CREATE POLICY mcp_oauth_codes_issued ON "mcp_oauth_codes" USING (${ISSUED}) WITH CHECK (${ISSUED})`);
    // The two functions above, each bounded by its own WHERE.
    await queryRunner.query(`CREATE POLICY mcp_oauth_codes_redeem ON "mcp_oauth_codes" TO virtex_mcp_oauth_codes USING (true) WITH CHECK (true)`);
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          CREATE POLICY previous_version_sessions ON "mcp_oauth_codes" TO virtex_app
            USING (NOT public.virtex_session_declares_person())
            WITH CHECK (NOT public.virtex_session_declares_person());
        END IF;
      END
      $$
    `);
    await queryRunner.query(`SELECT virtex_let_owner_maintain()`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const policy of ['previous_version_sessions', 'mcp_oauth_codes_redeem', 'mcp_oauth_codes_issued', 'schema_owner']) {
      await queryRunner.query(`DROP POLICY IF EXISTS ${policy} ON "mcp_oauth_codes"`);
    }
    await queryRunner.query(`ALTER TABLE "mcp_oauth_codes" NO FORCE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "mcp_oauth_codes" DISABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS public.mcp_oauth_codes_purge_expired()`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS public.mcp_oauth_code_redeem(text, text, text, text)`);
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_mcp_oauth_codes') THEN
          REVOKE ALL ON "mcp_oauth_codes" FROM virtex_mcp_oauth_codes;
        END IF;
      END
      $$
    `);
  }
}
