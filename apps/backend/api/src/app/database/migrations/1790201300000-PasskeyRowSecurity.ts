import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `passkeys` gets row-level security of its own (AUDIT-008, 5e).
 *
 * ## What was wrong
 *
 * A passkey is one person's sign-in credential: its id, its public key and the counter that tells
 * a cloned authenticator apart. The table had no policy, so any request of any company could list
 * every person's credentials, rename or revoke them, or register one in somebody else's name. What
 * kept them apart was a `WHERE "userId" = …` in `WebAuthnService`.
 *
 * ## The policies
 *
 *   - `passkeys_own` (all commands): the claimed person's own credentials (`app.current_user_id`,
 *     ADR-0043), and nobody else's. Registering, listing, renaming and revoking are the person's,
 *     and so is recording a sign-in once the credential has been proven.
 *   - `passkeys_sign_in_reads` (SELECT), for `virtex_passkey_sign_in` only: see below.
 *
 * ## Before anybody is signed in: `passkey_for_sign_in(credential)`
 *
 * A passkey sign-in starts with nobody claimed. The authenticator presents a credential id, and the
 * server needs that credential's public key to check the signature. The function answers for that
 * one id and nothing wider: the credential's id, its person, its public key, its counter and its
 * transports. It does not return the owner's label, the authenticator model or the dates. It is
 * owned by `virtex_passkey_sign_in`, which logs in as nobody, does not bypass row-level security,
 * and may read only those columns. A public key is not a secret and the id was presented by the
 * caller, so the function reveals nothing the caller could use.
 *
 * Normally an id names one credential, but nothing in the schema makes it unique. The function
 * returns every row with that id, and the service refuses to sign in when there is more than one,
 * instead of picking one.
 *
 * ## Deployment and recovery
 *
 *   - `up` changes no data: the role (if missing), its grants, the function and the policies, and
 *     RLS enabled and FORCED, in the migration's transaction.
 *   - This version reads a credential to sign in through the function, and writes the sign-in
 *     (counter, last use) as the person it has just proven.
 *   - The previous version over this schema (a rollback, docs/operacion/releases-y-reversion.md):
 *     its connections do not declare their person (`session-declarations.ts`), so
 *     `previous_version_sessions` gives them what their own schema did on this table, which had no
 *     row-level security. Without it the passkey sign-in found no credential and the account screen
 *     listed none. This version's connections always declare it, and `TenantIsolationCheck` refuses
 *     to start without the declaration: the policy opens nothing to them. The next version drops it
 *     (tools/db/awaiting-removal.json).
 *   - `down` drops the policies and the function, revokes the role's grants and disables RLS: the
 *     table is exactly as before, no row lost. The role stays, as the other function owners do. A
 *     bad release is undone by starting the previous image over this schema, not by reverting this
 *     migration (docs/operacion/releases-y-reversion.md).
 */
export class PasskeyRowSecurity1790201300000 implements MigrationInterface {
  name = 'PasskeyRowSecurity1790201300000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const PERSON = `NULLIF(current_setting('app.current_user_id', true), '')::uuid`;

    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_passkey_sign_in') THEN
          CREATE ROLE virtex_passkey_sign_in NOLOGIN NOBYPASSRLS;
        END IF;
      END
      $$
    `);
    await queryRunner.query(`GRANT USAGE ON SCHEMA public TO virtex_passkey_sign_in`);
    await queryRunner.query(
      `GRANT SELECT ("id", "userId", "credentialID", "publicKey", "counter", "transports") ON "passkeys" TO virtex_passkey_sign_in`,
    );

    await queryRunner.query(`
      CREATE FUNCTION public.passkey_for_sign_in(credential varchar)
        RETURNS TABLE (id uuid, user_id uuid, credential_id varchar, public_key text, counter integer, transports text)
        LANGUAGE plpgsql
        STABLE
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      BEGIN
        IF credential IS NULL OR credential = '' THEN
          RAISE EXCEPTION 'passkey_for_sign_in needs the credential id the authenticator presented'
            USING ERRCODE = 'invalid_parameter_value';
        END IF;
        RETURN QUERY
          SELECT p.id, p."userId", p."credentialID", p."publicKey", p.counter, p.transports
            FROM public.passkeys AS p
           WHERE p."credentialID" = credential;
      END
      $$
    `);
    await queryRunner.query(`ALTER FUNCTION public.passkey_for_sign_in(varchar) OWNER TO virtex_passkey_sign_in`);
    await queryRunner.query(`REVOKE ALL ON FUNCTION public.passkey_for_sign_in(varchar) FROM PUBLIC`);
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          GRANT EXECUTE ON FUNCTION public.passkey_for_sign_in(varchar) TO virtex_app;
        END IF;
      END
      $$
    `);

    await queryRunner.query(`ALTER TABLE "passkeys" ENABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "passkeys" FORCE ROW LEVEL SECURITY`);
    const OWN = `"userId" = ${PERSON}`;
    await queryRunner.query(`CREATE POLICY passkeys_own ON "passkeys" USING (${OWN}) WITH CHECK (${OWN})`);
    // The sign-in function, for the one credential it is asked about (it names the id).
    await queryRunner.query(`CREATE POLICY passkeys_sign_in_reads ON "passkeys" FOR SELECT TO virtex_passkey_sign_in USING (true)`);
    // The previous version's connections, which never declare their person: what their own schema
    // gave them on this table (see the deployment notes above).
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          CREATE POLICY previous_version_sessions ON "passkeys" TO virtex_app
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
    for (const policy of ['previous_version_sessions', 'passkeys_sign_in_reads', 'passkeys_own', 'schema_owner']) {
      await queryRunner.query(`DROP POLICY IF EXISTS ${policy} ON "passkeys"`);
    }
    await queryRunner.query(`ALTER TABLE "passkeys" NO FORCE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "passkeys" DISABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS public.passkey_for_sign_in(varchar)`);
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_passkey_sign_in') THEN
          REVOKE ALL ON "passkeys" FROM virtex_passkey_sign_in;
        END IF;
      END
      $$
    `);
  }
}
