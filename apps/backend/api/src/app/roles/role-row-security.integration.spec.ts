import { randomUUID } from 'node:crypto';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';

/**
 * `roles` and `user_roles` under their own policies (AUDIT-008), as the application's role.
 *
 * A company administers its roles and gives and takes them; a person sees every role they hold, in
 * every company, and the one an invitation of theirs offers; platform roles are seen by all and
 * granted by no one in the application. `RoleRowSecurity1790201100000`,
 * `UserRoleRowSecurity1790201200000`.
 */
describeWithDb('roles and user_roles row-level security', () => {
  jest.setTimeout(90_000);
  let db: AppRoleHarness;
  let companyA: string;
  let companyB: string;
  /** The home of `outsider`, who is neither of A nor of B. */
  let elsewhere: string;
  let member: string;
  let outsider: string;
  let roleOfA: string;
  let roleOfB: string;
  let platformRole: string;
  const refused = (error: { code?: string }) => (error.code === '42501' ? 'refused' : String(error));
  type Q = { query: (sql: string, parameters?: unknown[]) => Promise<unknown> };
  const count = (sql: string, parameters: unknown[]) => (m: Q) =>
    m.query(sql, parameters).then((rows) => (rows as Array<{ n: number }>)[0].n);
  const rolesVisible = (ids: () => string[]) => (m: Q) =>
    m
      .query(`SELECT id FROM roles WHERE id = ANY($1) ORDER BY id`, [ids()])
      .then((rows) => (rows as Array<{ id: string }>).map((row) => row.id));

  beforeAll(async () => {
    db = await openAppRoleHarness();
    companyA = await createTestOrganization(db.admin, 'Roles A');
    companyB = await createTestOrganization(db.admin, 'Roles B');
    elsewhere = await createTestOrganization(db.admin, 'Roles C');
    const stamp = randomUUID().slice(0, 8);
    // Each a member of their home, which the database writes with them (`users_join_home`): A for
    // `member`, and a third company for `outsider`, who is a member of neither A nor B.
    [member, outsider] = await Promise.all(
      [
        ['Miembro', companyA],
        ['Ajeno', elsewhere],
      ].map(async ([name, home]) => {
        const [{ id }] = await db.admin.query(
          `INSERT INTO users ("firstName", "lastName", email, organization_id) VALUES ($1, 'QA', $2, $3) RETURNING id`,
          [name, `qa-roles-rls-${name}-${stamp}@virtex.test`, home],
        );
        return id as string;
      }),
    );
    [{ id: roleOfA }] = await db.asTenant(companyA, (m) =>
      m.query(`INSERT INTO roles (name, permissions, organization_id) VALUES ($1, 'invoices:read', $2) RETURNING id`, [`Lector ${stamp}`, companyA]),
    );
    [{ id: roleOfB }] = await db.asTenant(companyB, (m) =>
      m.query(`INSERT INTO roles (name, permissions, organization_id) VALUES ($1, 'invoices:edit', $2) RETURNING id`, [`Editor ${stamp}`, companyB]),
    );
    [{ id: platformRole }] = await db.admin.query(`SELECT id FROM roles WHERE organization_id IS NULL AND name = 'Platform Operations'`);
  });

  afterAll(async () => {
    if (db) {
      await db.admin.query(`DELETE FROM users WHERE id = ANY($1)`, [[member, outsider].filter(Boolean)]);
      await deleteTestOrganizations(db.admin, companyA, companyB, elsewhere);
    }
    await db?.close();
  });

  describe('roles', () => {
    it('lets a company administer its own roles, and no other company reach them', async () => {
      const both = () => [roleOfA, roleOfB].sort();
      expect(await db.asTenant(companyA, rolesVisible(both))).toEqual([roleOfA]);
      expect(await db.asTenant(companyB, rolesVisible(both))).toEqual([roleOfB]);
      expect(await db.app.query(`SELECT count(*)::int AS n FROM roles WHERE id = ANY($1)`, [both()])).toEqual([{ n: 0 }]);

      const fromB = await db.asTenant(companyB, async (m) => ({
        updated: ((await m.query(`UPDATE roles SET description = 'x' WHERE id = $1`, [roleOfA])) as [unknown, number])[1],
        deleted: ((await m.query(`DELETE FROM roles WHERE id = $1`, [roleOfA])) as [unknown, number])[1],
      }));
      expect(fromB).toEqual({ updated: 0, deleted: 0 });
      const moved = await db
        .asTenant(companyA, (m) => m.query(`UPDATE roles SET organization_id = $2 WHERE id = $1`, [roleOfA, companyB]))
        .then(() => 'moved', refused);
      expect(moved).toBe('refused');
      const ownEdit = await db.asTenant(companyA, (m) => m.query(`UPDATE roles SET description = 'propio' WHERE id = $1`, [roleOfA]));
      expect((ownEdit as [unknown, number])[1]).toBe(1);
    });

    it("refuses to create a role for another company, or a platform role", async () => {
      for (const organization of [companyB, null]) {
        const created = await db
          .asTenant(companyA, (m) => m.query(`INSERT INTO roles (name, permissions, organization_id) VALUES ('x', 'a', $1)`, [organization]))
          .then(() => 'created', refused);
        expect(created).toBe('refused');
      }
    });

    it('shows the platform catalogue to everyone, and lets no one in the application edit it', async () => {
      expect(await db.app.query(`SELECT count(*)::int AS n FROM roles WHERE id = $1`, [platformRole])).toEqual([{ n: 1 }]);
      const edited = await db.asTenant(companyA, (m) => m.query(`UPDATE roles SET description = 'x' WHERE id = $1`, [platformRole]));
      expect((edited as [unknown, number])[1]).toBe(0);
    });

    it('shows a person every role they hold, from anywhere, and the one an invitation of theirs offers', async () => {
      await db.asTenant(companyA, (m) => m.query(`INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)`, [member, roleOfA]));
      const [{ id: invitation }] = await db.asTenant(companyB, (m) =>
        m.query(
          `INSERT INTO organization_invitations (organization_id, user_id, role_id, expires_at) VALUES ($1, $2, $3, now() + interval '1 day') RETURNING id`,
          [companyB, member, roleOfB],
        ),
      ) as Array<{ id: string }>;
      try {
        const both = () => [roleOfA, roleOfB].sort();
        expect(await db.asPerson(member, rolesVisible(both))).toEqual(both());
        expect(await db.asRequest(companyA, member, rolesVisible(both))).toEqual(both());
        expect(await db.asRequest(companyA, outsider, rolesVisible(both))).toEqual([roleOfA]);
        expect(await db.asPerson(outsider, rolesVisible(both))).toEqual([]);
      } finally {
        await db.admin.query(`DELETE FROM organization_invitations WHERE id = $1`, [invitation]);
        await db.admin.query(`DELETE FROM user_roles WHERE user_id = $1`, [member]);
      }
    });
  });

  describe('user_roles', () => {
    afterEach(() => db.admin.query(`DELETE FROM user_roles WHERE user_id = ANY($1)`, [[member, outsider]]));

    it("lets a company give and take its own roles, never another company's or a platform role", async () => {
      await db.asTenant(companyA, (m) => m.query(`INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)`, [member, roleOfA]));
      for (const role of [roleOfB, platformRole]) {
        const given = await db
          .asTenant(companyA, (m) => m.query(`INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)`, [member, role]))
          .then(() => 'given', refused);
        expect(given).toBe('refused');
      }
      const takenByB = await db.asTenant(companyB, (m) => m.query(`DELETE FROM user_roles WHERE user_id = $1`, [member]));
      expect((takenByB as [unknown, number])[1]).toBe(0);
      const takenByA = await db.asTenant(companyA, (m) => m.query(`DELETE FROM user_roles WHERE user_id = $1 AND role_id = $2`, [member, roleOfA]));
      expect((takenByA as [unknown, number])[1]).toBe(1);
    });

    it('lets no one in the application edit an assignment', async () => {
      await db.asTenant(companyA, (m) => m.query(`INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)`, [member, roleOfA]));
      const edited = await db
        .asTenant(companyA, (m) => m.query(`UPDATE user_roles SET role_id = role_id WHERE user_id = $1`, [member]))
        .then(() => 'edited', refused);
      expect(edited).toBe('refused');
    });

    it("shows the person their own, the company its own and its members' platform roles, and nothing else", async () => {
      await db.asTenant(companyA, (m) => m.query(`INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)`, [member, roleOfA]));
      await db.asTenant(companyB, (m) => m.query(`INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)`, [member, roleOfB]));
      // Platform roles are granted by an operator; one to a member of A, one to someone who is not.
      await db.admin.query(`INSERT INTO user_roles (user_id, role_id) VALUES ($1, $3), ($2, $3)`, [member, outsider, platformRole]);
      const of = (person: string) => count(`SELECT count(*)::int AS n FROM user_roles WHERE user_id = $1`, [person]);

      expect(await db.asPerson(member, of(member))).toBe(3);
      expect(await db.asTenant(companyA, of(member))).toBe(2); // A's role, and the platform role of A's member
      expect(await db.asTenant(companyB, of(member))).toBe(1); // B's role; not a member of B, so not the platform one
      expect(await db.asTenant(companyA, of(outsider))).toBe(0); // a platform role of someone outside A
      expect(await db.asRequest(companyA, outsider, of(member))).toBe(2);
      expect(await db.app.query(`SELECT count(*)::int AS n FROM user_roles WHERE user_id = $1`, [member])).toEqual([{ n: 0 }]);
    });

    it("goes with its role, deleted by the company that owns it", async () => {
      const [{ id: temporary }] = (await db.asTenant(companyA, (m) =>
        m.query(`INSERT INTO roles (name, permissions, organization_id) VALUES ($1, 'a', $2) RETURNING id`, [`Temporal ${randomUUID()}`, companyA]),
      )) as Array<{ id: string }>;
      await db.asTenant(companyA, (m) => m.query(`INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)`, [member, temporary]));
      await db.asTenant(companyA, (m) => m.query(`DELETE FROM roles WHERE id = $1`, [temporary]));
      expect(await db.admin.query(`SELECT count(*)::int AS n FROM user_roles WHERE role_id = $1`, [temporary])).toEqual([{ n: 0 }]);
    });
  });

  it("keeps the role accessor's owner to its one column pair and its one policy", async () => {
    const [owner] = await db.admin.query(
      `SELECT rolcanlogin, rolbypassrls, pg_has_role('virtex_app', oid, 'MEMBER') AS app_is_member,
              pg_has_role(oid, 'virtex_app', 'MEMBER') AS is_app
         FROM pg_roles WHERE rolname = 'virtex_role_directory'`,
    );
    expect(owner).toEqual({ rolcanlogin: false, rolbypassrls: false, app_is_member: false, is_app: false });
    const columns = await db.admin.query(
      `SELECT column_name FROM information_schema.column_privileges
        WHERE grantee = 'virtex_role_directory' AND table_name = 'roles' AND privilege_type = 'SELECT' ORDER BY 1`,
    );
    expect(columns.map((row: { column_name: string }) => row.column_name)).toEqual(['id', 'organization_id']);
    const functions = await db.admin.query(
      `SELECT p.proname, pg_get_userbyid(p.proowner) AS owner, p.prosecdef,
              has_function_privilege('public', p.oid, 'EXECUTE') AS anyone, has_function_privilege('virtex_app', p.oid, 'EXECUTE') AS app
         FROM pg_proc p WHERE p.proname IN ('virtex_role_of_acting_company', 'virtex_role_is_platform') ORDER BY 1`,
    );
    expect(functions).toEqual([
      { proname: 'virtex_role_is_platform', owner: 'virtex_role_directory', prosecdef: true, anyone: false, app: true },
      { proname: 'virtex_role_of_acting_company', owner: 'virtex_role_directory', prosecdef: true, anyone: false, app: true },
    ]);
    // Its only policy on `roles`: every other one names the application.
    const policies = await db.admin.query(
      `SELECT polname, array(SELECT rolname::text FROM pg_roles WHERE oid = ANY(polroles) ORDER BY 1) AS roles_
         FROM pg_policy WHERE polrelid IN ('roles'::regclass, 'user_roles'::regclass) AND polname <> 'schema_owner' ORDER BY 1`,
    );
    for (const { polname, roles_ } of policies as Array<{ polname: string; roles_: string[] }>) {
      expect([polname, roles_]).toEqual([polname, polname === 'roles_directory_reads' ? ['virtex_role_directory'] : ['virtex_app']]);
    }
  });
});
