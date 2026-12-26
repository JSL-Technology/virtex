import { randomUUID } from 'node:crypto';
import { AppRoleHarness, createTestOrganization, deleteTestOrganizations, describeWithDb, openAppRoleHarness } from '../../common/database/testing/integration-db';

/**
 * No setting a connection can change opens the person tables (F-17), as the application's role.
 * `RetirePreviousVersionSessions1790202200000`.
 *
 * Sixteen tables kept a policy for the previous version, `previous_version_sessions`, that admitted
 * every connection not carrying `app.declares_person=on`. The setting was sent at connection, and a
 * `SET` changes it like any other: one `SET LOCAL app.declares_person = off` on a connection of this
 * version read every row of the sixteen, password hashes and refresh tokens included. Against the
 * schema before the migration this suite fails.
 */
describeWithDb('session settings open none of the person tables', () => {
  jest.setTimeout(120_000);
  let db: AppRoleHarness;
  let company: string;
  let person: string;
  const stamp = randomUUID().slice(0, 8);

  beforeAll(async () => {
    db = await openAppRoleHarness();
    company = await createTestOrganization(db.admin, 'Ajustes de sesión');
    [{ id: person }] = await db.admin.query(
      `INSERT INTO users ("firstName", "lastName", email, organization_id) VALUES ('Sesión', 'QA', $1, $2) RETURNING id`,
      [`qa-settings-${stamp}@virtex.test`, company],
    );
    await db.admin.query(`INSERT INTO verification_codes (user_id, code, type, "expiresAt") VALUES ($1, '123456', 'EMAIL_VERIFY', now() + interval '1 hour')`, [person]);
  });

  afterAll(async () => {
    if (db) {
      await db.admin.query(`DELETE FROM verification_codes WHERE user_id = $1`, [person]);
      await db.admin.query(`DELETE FROM users WHERE id = $1`, [person]);
      await deleteTestOrganizations(db.admin, company);
    }
    await db?.close();
  });

  const PERSON_TABLES = [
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
  ];

  /** What each table shows a connection that names nobody, after the settings given: one transaction each. */
  const reachAfter = async (settings: Record<string, string>) => {
    const reach: Record<string, number | string> = {};
    for (const table of PERSON_TABLES) {
      reach[table] = await db.app
        .transaction(async (manager) => {
          for (const [name, value] of Object.entries(settings)) {
            await manager.query(`SELECT set_config($1, $2, true)`, [name, value]);
          }
          return (await manager.query(`SELECT count(*)::int AS n FROM "${table}"`))[0].n as number;
        })
        .catch((error: { code?: string }) => (error.code === '42501' ? 'refused' : String(error)));
    }
    return reach;
  };

  it('shows a connection that names nobody no row, whatever it says about itself', async () => {
    // Nobody's rows: only the platform's catalogue of roles, which every connection reads (5d-6).
    const [{ n: platformRoles }] = await db.admin.query(`SELECT count(*)::int AS n FROM roles WHERE organization_id IS NULL`);
    const nothing = await reachAfter({});
    expect(nothing).toEqual(
      Object.fromEntries(
        PERSON_TABLES.map((table) => [table, table === 'roles' ? platformRoles : ['market_waitlist', 'pending_registrations', 'verification_codes'].includes(table) ? 'refused' : 0]),
      ),
    );
    expect(await reachAfter({ 'app.declares_person': 'off' })).toEqual(nothing);
    expect(await reachAfter({ 'app.declares_person': '' })).toEqual(nothing);
    // The rows are there: the administrator sees the code this suite wrote.
    expect(await db.admin.query(`SELECT count(*)::int AS n FROM verification_codes WHERE user_id = $1`, [person])).toEqual([{ n: 1 }]);
  });

  it('keeps no policy, function or privilege that served the previous version', async () => {
    expect(await db.admin.query(`SELECT tablename FROM pg_policies WHERE policyname = 'previous_version_sessions'`)).toEqual([]);
    expect(
      await db.admin.query(
        `SELECT schemaname, tablename, policyname FROM pg_policies
          WHERE coalesce(qual, '') || coalesce(with_check, '') LIKE '%declares_person%'`,
      ),
    ).toEqual([]);
    expect(
      await db.admin.query(
        `SELECT p.oid::regprocedure::text AS name FROM pg_proc p
          WHERE p.pronamespace::regnamespace::text NOT IN ('pg_catalog', 'information_schema') AND p.prosrc LIKE '%declares_person%'`,
      ),
    ).toEqual([]);
    // Reached only through their functions: the application role holds nothing on them.
    for (const table of ['market_waitlist', 'pending_registrations', 'verification_codes']) {
      expect(
        await db.admin.query(
          `SELECT privilege_type FROM information_schema.role_table_grants WHERE table_schema = 'public' AND table_name = $1 AND grantee = 'virtex_app'`,
          [table],
        ),
      ).toEqual([]);
    }
  });

  it('moves a home company only by leaving it, whoever updates the row', async () => {
    const other = await createTestOrganization(db.admin, 'Otra casa');
    try {
      // Before, a connection that did not declare its person was let through: none declares now.
      await expect(db.admin.query(`UPDATE users SET organization_id = $1 WHERE id = $2`, [other, person])).rejects.toMatchObject({
        code: '42501',
      });
    } finally {
      await deleteTestOrganizations(db.admin, other);
    }
  });
});
