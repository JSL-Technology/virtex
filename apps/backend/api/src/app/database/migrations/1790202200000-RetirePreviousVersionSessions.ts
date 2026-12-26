import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * What the person tables kept for the previous version goes (the contraction of AUDIT-008).
 *
 * From `AuditLogsRowSecurity1790200200000` on, each table that got policies of its own kept one more,
 * `previous_version_sessions`, for the connections of the version before (de0f62de). Those never
 * declared their person (`app.declares_person`), and the policy gave them what that version's
 * own schema did, which had no row-level security on those tables: every row. It was kept so that
 * the previous image could be started over this schema after a bad release.
 *
 * No image was ever published (release.yml publishes only from a `v*` tag, and there is none), so
 * there is nothing to go back to. The policy also opened a door to this version: `app.declares_person`
 * is a setting like any other, and one `SET LOCAL app.declares_person = off` on a connection of this
 * version read every row of the sixteen tables — 433 rows of `user_security` with 65 password hashes,
 * 414 refresh tokens, 440 people, 10 838 audit events in the test database (F-17).
 *
 * Here:
 *   - the sixteen policies go, and the function they asked;
 *   - `user_home_moves_by_leaving` holds every connection to the rule, not only those that declared
 *     their person: a home company moves only by leaving it;
 *   - `virtex_app` loses every privilege that no policy of this version uses. Without one the
 *     privilege reached no row, or, on these tables, only through `previous_version_sessions`. A
 *     write that no policy admits now fails instead of changing nothing. The rule is checked for
 *     every table under row-level security (verify:rls), because `virtex_app` gets the four on
 *     every new table by default.
 *
 * Nothing of this version connects without the declaration, so nothing it does changes. Rows are not
 * touched.
 *
 * Down puts the policies, the function, the condition of the trigger and the privileges back as they
 * were.
 */
export class RetirePreviousVersionSessions1790202200000 implements MigrationInterface {
  name = 'RetirePreviousVersionSessions1790202200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const table of TABLES_THAT_KEPT_IT) {
      await queryRunner.query(`DROP POLICY previous_version_sessions ON "${table}"`);
    }
    await queryRunner.query(homeMovesByLeaving(false));
    await queryRunner.query(`DROP FUNCTION public.virtex_session_declares_person()`);
    await queryRunner.query(onApplicationRole(UNUSED_PRIVILEGES.map(({ table, privileges }) => `REVOKE ${privileges.join(', ')} ON "${table}" FROM virtex_app;`)));
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(onApplicationRole(UNUSED_PRIVILEGES.map(({ table, privileges }) => `GRANT ${privileges.join(', ')} ON "${table}" TO virtex_app;`)));
    await queryRunner.query(`
      CREATE FUNCTION public.virtex_session_declares_person() RETURNS boolean
        LANGUAGE sql STABLE PARALLEL SAFE
      AS $$
        SELECT COALESCE(pg_catalog.current_setting('app.declares_person', true), '') OPERATOR(pg_catalog.=) 'on'
      $$
    `);
    await queryRunner.query(homeMovesByLeaving(true));
    await queryRunner.query(
      onApplicationRole(
        TABLES_THAT_KEPT_IT.map(
          (table) => `CREATE POLICY previous_version_sessions ON "${table}" TO virtex_app
            USING (NOT public.virtex_session_declares_person())
            WITH CHECK (NOT public.virtex_session_declares_person());`,
        ),
      ),
    );
  }
}

/** The tables of AUDIT-008 that kept `previous_version_sessions`, each from its own migration. */
const TABLES_THAT_KEPT_IT = [
  'audit_logs',
  'market_waitlist',
  'mcp_oauth_codes',
  'mcp_oauth_tokens',
  'notification',
  'organization_invitations',
  'passkeys',
  'pending_registrations',
  'push_subscription',
  'refresh_tokens',
  'roles',
  'user_organizations',
  'user_roles',
  'user_security',
  'users',
  'verification_codes',
] as const;

/**
 * What `virtex_app` holds on a table under row-level security and no policy of this version lets it
 * use, measured on the migrated schema before this migration. Each table's own policies say what
 * this version does there:
 *   - `market_waitlist`, `pending_registrations` and `verification_codes` are reached only through
 *     their functions;
 *   - nobody deletes a notification, an invitation, the security of an account, a person, an
 *     intercompany transaction or a link between companies (their own migrations);
 *   - a browser registers for push only through its function.
 */
const UNUSED_PRIVILEGES: ReadonlyArray<{ table: string; privileges: readonly string[] }> = [
  { table: 'intercompany_transactions', privileges: ['DELETE'] },
  { table: 'market_waitlist', privileges: ['SELECT', 'INSERT', 'UPDATE'] },
  { table: 'notification', privileges: ['DELETE'] },
  { table: 'organization_invitations', privileges: ['DELETE'] },
  { table: 'organization_subsidiaries', privileges: ['DELETE'] },
  { table: 'pending_registrations', privileges: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'] },
  { table: 'push_subscription', privileges: ['INSERT', 'UPDATE'] },
  { table: 'user_security', privileges: ['DELETE'] },
  { table: 'users', privileges: ['DELETE'] },
  { table: 'verification_codes', privileges: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'] },
];

/** Statements on the application's role, where it exists (a database migrated for tooling alone has none). */
function onApplicationRole(statements: readonly string[]): string {
  return `
    DO $$
    BEGIN
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') THEN
        ${statements.join('\n        ')}
      END IF;
    END
    $$
  `;
}

/**
 * The home company moves only by leaving it (UserRowSecurity1790201900000). `exemptingUndeclared` is
 * its form before this migration, which let a connection that did not declare its person — the
 * previous version's — move it by an update of the row, as that version did.
 */
function homeMovesByLeaving(exemptingUndeclared: boolean): string {
  // Indented as UserRowSecurity1790201900000 wrote it: the body is stored as written, and down must
  // leave the schema as it found it.
  return `
      CREATE OR REPLACE FUNCTION public.user_home_moves_by_leaving()
        RETURNS trigger
        LANGUAGE plpgsql
        SET search_path = pg_catalog, pg_temp
      AS $$
      BEGIN
        IF NEW.organization_id IS NOT NULL
           AND NEW.organization_id IS DISTINCT FROM OLD.organization_id${
             exemptingUndeclared ? '\n           AND public.virtex_session_declares_person()' : ''
           }
           AND current_user OPERATOR(pg_catalog.<>) 'virtex_memberships' THEN
          RAISE EXCEPTION 'a person''s home company moves only when they leave it (membership_leave), not by an update of their row'
            USING ERRCODE = 'insufficient_privilege';
        END IF;
        RETURN NEW;
      END
      $$
    `;
}
