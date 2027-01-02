import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * `user_security` gets row-level security of its own (AUDIT-008, 5e).
 *
 * ## What was wrong
 *
 * A row is a person's credentials: their password hash, the version every token of theirs carries,
 * the failed-attempt budget and its lockout, the reset and unlock links (as hashes), the second
 * factor's secret, its spent time-step and its backup codes, a pending change of address. The table
 * had no policy: any request of any company could read every person's hash and TOTP secret, or
 * write them. And:
 *
 *   - Whether a person had a row at all was left to each caller: six paths created it lazily
 *     (`if (!user.security) user.security = new UserSecurity()`), one behind a swallowed error. A
 *     person without one could not have their tokens invalidated by a version bump.
 *   - `password_reset_expires` was `timestamp without time zone`: a wall-clock time in whatever zone
 *     the process that wrote it ran in, compared with one taken in whatever zone the reader runs in.
 *
 * ## The policies
 *
 *   - `user_security_own` (SELECT), `user_security_own_changes` (UPDATE) and
 *     `user_security_own_opening` (INSERT): the claimed person's row. Their principal is read as
 *     them; everything a signed-in person does to their own credentials (their password, their
 *     second factor, their address) is a request of theirs; a reset link or a first factor, once
 *     verified, is acted on as the person it proved.
 *   - Nobody deletes a row: it goes with its person (`ON DELETE CASCADE`).
 *   - `user_security_credentials`, for `virtex_user_credentials` only, and
 *     `user_security_session_registry`, for `virtex_session_registry` only (its
 *     `refresh_sessions_end_all` bumps the token version, `RefreshTokenRowSecurity1790201500000`):
 *     each bounded by its grants and its functions' WHERE.
 *
 * ## Every person has one row
 *
 * The constraint trigger `users_open_credential` creates the row of a person who has none, at the
 * end of the transaction that created the person: deferred, so a transaction that writes the row
 * itself (a signup with the password chosen, the previous version's cascade) keeps it and the
 * trigger does nothing. The rows missing today are created here.
 *
 * ## Before anyone is authenticated: bounded functions of `virtex_user_credentials`
 *
 *   - `user_sign_in_credential(person)`: the hash and the lockout end a password sign-in compares.
 *   - `user_sign_in_failed(person, max_attempts, lockout_seconds)`: one failed attempt counted, and the
 *     lockout engaged when the budget is spent, in one statement; and whether it was already on.
 *   - `user_unlock_link_issue(person, token_hash, ttl_seconds)`: the hash of an unlock link, written
 *     only while the account is locked. Returns when the lockout ends; NULL when it is not locked.
 *   - `user_unlock_link_redeem(token_hash)`: the lockout, the budget and the link cleared, for the
 *     unexpired link whose hash this is. Returns whose.
 *   - `user_password_reset_issue(person, token_hash, ttl_seconds)`: the hash of a reset link. In a
 *     company's request, only for a person whose home that company is, or for the person themself.
 *   - `user_password_reset_holder(token_hash)`: whose unexpired reset link this is. What the reset
 *     does with it then is done as that person, and spends the link in the same statement as it
 *     writes the new hash.
 *
 * Their owner logs in as nobody, does not bypass row-level security, reads only the columns those
 * functions compare, updates only the budget, the lockout and the two links, and inserts only a
 * person's empty row. It never reads or writes a second factor or an address change, and never
 * writes a password hash.
 *
 * ## What they do not bound
 *
 * They bound what a connection acting for nobody, or for another context, can reach: a request of
 * one company does not read another person's hash, nothing before authentication reads a second
 * factor, and a company sends a reset link only to a person whose home it is. They do not bound
 * the application's own code: running as `virtex_app`, it can issue a reset link with nobody
 * claimed and redeem it as the person. Row-level security does not defend against the server; what
 * calls these functions is bounded by review, `verify:security` and the audit trail.
 *
 * ## Deployment and recovery
 *
 *   - `up` creates the rows that are missing (one per person, every column at its default) and
 *     converts `password_reset_expires` to `timestamptz`, reading the stored wall-clock times as
 *     UTC, the zone of the images this application ships in; a link written by a process in
 *     another zone expires early or late by the difference, once, within its hour. With the
 *     migration's time zone at UTC PostgreSQL converts the column without rewriting the table.
 *     Then the role, its grants, the functions, the trigger, the index on the reset link and the
 *     policies, with RLS enabled and FORCED, in the migration's transaction.
 *   - The previous version over this schema (a rollback, docs/operacion/releases-y-reversion.md):
 *     its connections do not declare their person (`session-declarations.ts`), so
 *     `previous_version_sessions` gives them what their own schema did on this table, which had no
 *     row-level security. Its cascade writes a new person's row inside the transaction that creates
 *     the person, so the deferred trigger finds it and does nothing; it writes and compares the
 *     reset expiry as `Date` parameters, which a `timestamptz` column stores and compares as the
 *     instants they are. The next version drops the policy (tools/db/awaiting-removal.json).
 *   - `down` drops the policies, the trigger, the functions and the index, revokes the role's
 *     grants, disables RLS and converts the expiry back to `timestamp` (as UTC wall-clock time). The
 *     rows it created stay: a row at its defaults is what a lazily created one was.
 */
export class UserSecurityRowSecurity1790201800000 implements MigrationInterface {
  name = 'UserSecurityRowSecurity1790201800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const PERSON = `NULLIF(current_setting('app.current_user_id', true), '')::uuid`;

    // Every person has a row: the ones missing today, at their defaults.
    await queryRunner.query(`
      INSERT INTO "user_security" ("user_id")
      SELECT u."id" FROM "users" AS u
       WHERE NOT EXISTS (SELECT 1 FROM "user_security" AS s WHERE s."user_id" = u."id")
    `);

    // An instant, not a wall-clock time. Read as UTC; with the session at UTC, no table rewrite.
    await queryRunner.query(`SET LOCAL TimeZone = 'UTC'`);
    await queryRunner.query(`ALTER TABLE "user_security" ALTER COLUMN "password_reset_expires" TYPE timestamptz`);
    await queryRunner.query(
      `CREATE INDEX "IDX_user_security_password_reset_token" ON "user_security" ("password_reset_token") WHERE "password_reset_token" IS NOT NULL`,
    );

    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_user_credentials') THEN
          CREATE ROLE virtex_user_credentials NOLOGIN NOBYPASSRLS;
        END IF;
      END
      $$
    `);
    await queryRunner.query(`GRANT USAGE ON SCHEMA public TO virtex_user_credentials`);
    await queryRunner.query(
      `GRANT SELECT ("id", "user_id", "password_hash", "failed_login_attempts", "lockout_until", "password_reset_token", "password_reset_expires", "unlock_token", "unlock_token_expires") ON "user_security" TO virtex_user_credentials`,
    );
    await queryRunner.query(
      `GRANT UPDATE ("failed_login_attempts", "lockout_until", "password_reset_token", "password_reset_expires", "unlock_token", "unlock_token_expires") ON "user_security" TO virtex_user_credentials`,
    );
    await queryRunner.query(`GRANT INSERT ("user_id") ON "user_security" TO virtex_user_credentials`);
    // Whether a person exists, and their home company.
    await queryRunner.query(`GRANT SELECT ("id", "organization_id") ON "users" TO virtex_user_credentials`);

    await queryRunner.query(`
      CREATE FUNCTION public.user_credential_open()
        RETURNS trigger
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      BEGIN
        -- At the end of the transaction that created the person: unless it wrote their row itself,
        -- or removed the person again.
        INSERT INTO public.user_security (user_id)
        SELECT NEW.id WHERE EXISTS (SELECT 1 FROM public.users AS u WHERE u.id = NEW.id)
        ON CONFLICT (user_id) DO NOTHING;
        RETURN NULL;
      END
      $$
    `);
    await queryRunner.query(`
      CREATE CONSTRAINT TRIGGER users_open_credential
        AFTER INSERT ON "users"
        DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW EXECUTE FUNCTION public.user_credential_open()
    `);

    await queryRunner.query(`
      CREATE FUNCTION public.user_sign_in_credential(person uuid)
        RETURNS TABLE (credential_hash text, locked_until timestamptz)
        LANGUAGE sql
        STABLE
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
        SELECT s.password_hash::text, s.lockout_until FROM public.user_security AS s WHERE s.user_id = person
      $$
    `);
    await queryRunner.query(`
      CREATE FUNCTION public.user_sign_in_failed(person uuid, max_attempts integer, lockout_seconds integer)
        RETURNS TABLE (attempts integer, locked_until timestamptz, already_locked boolean)
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        row_id uuid;
        was_on boolean;
      BEGIN
        IF person IS NULL OR max_attempts IS NULL OR max_attempts NOT BETWEEN 1 AND 100
           OR lockout_seconds IS NULL OR lockout_seconds NOT BETWEEN 1 AND 86400 THEN
          RAISE EXCEPTION 'user_sign_in_failed counts one failed attempt of a person, with a budget of 1 to 100 attempts and a lockout of 1 second to a day'
            USING ERRCODE = 'invalid_parameter_value';
        END IF;
        -- The row locked first, and its lockout read as it is once locked: a concurrent attempt
        -- waits here and then sees the lock the one before it engaged, so exactly one attempt is
        -- told it ENGAGED the lock (F-11). The state can not be read in the UPDATE's FROM: that
        -- subquery keeps the snapshot taken before the wait, and every attempt of a burst that
        -- queued behind the one that locked read "not locked".
        SELECT p.id, coalesce(p.lockout_until > now(), false) INTO row_id, was_on
          FROM public.user_security AS p WHERE p.user_id = person
           FOR UPDATE;
        IF NOT FOUND THEN
          RETURN;
        END IF;
        RETURN QUERY
        UPDATE public.user_security AS us
           SET failed_login_attempts = us.failed_login_attempts + 1,
               lockout_until = CASE
                 WHEN us.failed_login_attempts + 1 >= max_attempts THEN now() + make_interval(secs => lockout_seconds)
                 ELSE us.lockout_until
               END
         WHERE us.id = row_id
        RETURNING us.failed_login_attempts, us.lockout_until, was_on;
      END
      $$
    `);
    await queryRunner.query(`
      CREATE FUNCTION public.user_unlock_link_issue(person uuid, token_hash text, ttl_seconds integer)
        RETURNS timestamptz
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        ends timestamptz;
      BEGIN
        IF person IS NULL OR token_hash IS NULL OR token_hash !~ '^[0-9a-f]{64}$'
           OR ttl_seconds IS NULL OR ttl_seconds NOT BETWEEN 60 AND 86400 THEN
          RAISE EXCEPTION 'user_unlock_link_issue writes the SHA-256 of an unlock link of a person, valid for one minute to a day'
            USING ERRCODE = 'invalid_parameter_value';
        END IF;
        UPDATE public.user_security AS us
           SET unlock_token = token_hash, unlock_token_expires = now() + make_interval(secs => ttl_seconds)
         WHERE us.user_id = person AND us.lockout_until > now()
        RETURNING us.lockout_until INTO ends;
        RETURN ends;
      END
      $$
    `);
    await queryRunner.query(`
      CREATE FUNCTION public.user_unlock_link_redeem(token_hash text)
        RETURNS uuid
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        unlocked uuid;
      BEGIN
        IF token_hash IS NULL OR token_hash = '' THEN
          RETURN NULL;
        END IF;
        UPDATE public.user_security AS us
           SET failed_login_attempts = 0, lockout_until = NULL, unlock_token = NULL, unlock_token_expires = NULL
         WHERE us.unlock_token = token_hash AND us.unlock_token_expires > now()
        RETURNING us.user_id INTO unlocked;
        RETURN unlocked;
      END
      $$
    `);
    await queryRunner.query(`
      CREATE FUNCTION public.user_password_reset_issue(person uuid, token_hash text, ttl_seconds integer)
        RETURNS boolean
        LANGUAGE plpgsql
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
      DECLARE
        acting_company uuid := NULLIF(current_setting('app.current_organization', true), '')::uuid;
        acting_person uuid := ${PERSON};
      BEGIN
        IF person IS NULL OR token_hash IS NULL OR token_hash !~ '^[0-9a-f]{64}$'
           OR ttl_seconds IS NULL OR ttl_seconds NOT BETWEEN 60 AND 86400 THEN
          RAISE EXCEPTION 'user_password_reset_issue writes the SHA-256 of a reset link of a person, valid for one minute to a day'
            USING ERRCODE = 'invalid_parameter_value';
        END IF;
        IF acting_company IS NOT NULL AND acting_person IS DISTINCT FROM person
           AND NOT EXISTS (SELECT 1 FROM public.users AS u WHERE u.id = person AND u.organization_id = acting_company) THEN
          RAISE EXCEPTION 'a company sends a reset link only to a person whose home it is'
            USING ERRCODE = 'insufficient_privilege';
        END IF;
        UPDATE public.user_security AS us
           SET password_reset_token = token_hash, password_reset_expires = now() + make_interval(secs => ttl_seconds)
         WHERE us.user_id = person;
        RETURN FOUND;
      END
      $$
    `);
    await queryRunner.query(`
      CREATE FUNCTION public.user_password_reset_holder(token_hash text)
        RETURNS uuid
        LANGUAGE sql
        STABLE
        SECURITY DEFINER
        SET search_path = pg_catalog, pg_temp
      AS $$
        SELECT s.user_id FROM public.user_security AS s
         WHERE s.password_reset_token = token_hash AND s.password_reset_expires > now()
      $$
    `);

    const functions = [
      'public.user_credential_open()',
      'public.user_sign_in_credential(uuid)',
      'public.user_sign_in_failed(uuid, integer, integer)',
      'public.user_unlock_link_issue(uuid, text, integer)',
      'public.user_unlock_link_redeem(text)',
      'public.user_password_reset_issue(uuid, text, integer)',
      'public.user_password_reset_holder(text)',
    ];
    for (const signature of functions) {
      await queryRunner.query(`ALTER FUNCTION ${signature} OWNER TO virtex_user_credentials`);
      await queryRunner.query(`REVOKE ALL ON FUNCTION ${signature} FROM PUBLIC`);
    }
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          GRANT EXECUTE ON FUNCTION public.user_sign_in_credential(uuid) TO virtex_app;
          GRANT EXECUTE ON FUNCTION public.user_sign_in_failed(uuid, integer, integer) TO virtex_app;
          GRANT EXECUTE ON FUNCTION public.user_unlock_link_issue(uuid, text, integer) TO virtex_app;
          GRANT EXECUTE ON FUNCTION public.user_unlock_link_redeem(text) TO virtex_app;
          GRANT EXECUTE ON FUNCTION public.user_password_reset_issue(uuid, text, integer) TO virtex_app;
          GRANT EXECUTE ON FUNCTION public.user_password_reset_holder(text) TO virtex_app;
        END IF;
      END
      $$
    `);

    await queryRunner.query(`ALTER TABLE "user_security" ENABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "user_security" FORCE ROW LEVEL SECURITY`);
    const OWN = `"user_id" = ${PERSON}`;
    await queryRunner.query(`CREATE POLICY user_security_own ON "user_security" FOR SELECT USING (${OWN})`);
    await queryRunner.query(`CREATE POLICY user_security_own_changes ON "user_security" FOR UPDATE USING (${OWN}) WITH CHECK (${OWN})`);
    await queryRunner.query(`CREATE POLICY user_security_own_opening ON "user_security" FOR INSERT WITH CHECK (${OWN})`);
    // The functions above, each bounded by its grants and its own WHERE.
    await queryRunner.query(`CREATE POLICY user_security_credentials ON "user_security" TO virtex_user_credentials USING (true) WITH CHECK (true)`);
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_session_registry') THEN
          CREATE POLICY user_security_session_registry ON "user_security" TO virtex_session_registry USING (true) WITH CHECK (true);
        END IF;
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
          CREATE POLICY previous_version_sessions ON "user_security" TO virtex_app
            USING (NOT public.virtex_session_declares_person())
            WITH CHECK (NOT public.virtex_session_declares_person());
        END IF;
      END
      $$
    `);
    await queryRunner.query(`SELECT virtex_let_owner_maintain()`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const policy of [
      'previous_version_sessions',
      'user_security_session_registry',
      'user_security_credentials',
      'user_security_own_opening',
      'user_security_own_changes',
      'user_security_own',
      'schema_owner',
    ]) {
      await queryRunner.query(`DROP POLICY IF EXISTS ${policy} ON "user_security"`);
    }
    await queryRunner.query(`ALTER TABLE "user_security" NO FORCE ROW LEVEL SECURITY`);
    await queryRunner.query(`ALTER TABLE "user_security" DISABLE ROW LEVEL SECURITY`);
    await queryRunner.query(`DROP TRIGGER IF EXISTS users_open_credential ON "users"`);
    for (const signature of [
      'public.user_password_reset_holder(text)',
      'public.user_password_reset_issue(uuid, text, integer)',
      'public.user_unlock_link_redeem(text)',
      'public.user_unlock_link_issue(uuid, text, integer)',
      'public.user_sign_in_failed(uuid, integer, integer)',
      'public.user_sign_in_credential(uuid)',
      'public.user_credential_open()',
    ]) {
      await queryRunner.query(`DROP FUNCTION IF EXISTS ${signature}`);
    }
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_user_credentials') THEN
          REVOKE ALL ON "user_security" FROM virtex_user_credentials;
          REVOKE ALL ON "users" FROM virtex_user_credentials;
        END IF;
      END
      $$
    `);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_user_security_password_reset_token"`);
    await queryRunner.query(`SET LOCAL TimeZone = 'UTC'`);
    await queryRunner.query(`ALTER TABLE "user_security" ALTER COLUMN "password_reset_expires" TYPE timestamp`);
  }
}
