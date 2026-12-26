import { randomUUID } from 'node:crypto';
import {
  AppRoleHarness,
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';
import { Organization } from './entities/organization.entity';
import { UserOrganization } from './entities/user-organization.entity';
import { MembershipService } from './services/membership.service';

/**
 * `user_organizations` under its own policies (AUDIT-008), as the application's role.
 *
 * A membership is seen by its person, in every company, and by the company it is in; only that
 * company grants, suspends or removes it. A company that removes someone learns whether the
 * identity still belongs elsewhere from `membership_leave`, and nothing else about where.
 */
describeWithDb('user_organizations row-level security', () => {
  jest.setTimeout(90_000);
  let db: AppRoleHarness;
  let membership: MembershipService;
  let companyA: string;
  let companyB: string;
  let companyC: string;
  const people: string[] = [];

  const person = async (home: string, ...memberOf: Array<[string, { suspended?: boolean; joined?: string }?]>) => {
    const [{ id }] = await db.admin.query(
      `INSERT INTO users ("firstName", "lastName", email, organization_id) VALUES ('QA', 'Membresía', $1, $2) RETURNING id`,
      [`qa-membership-${randomUUID()}@virtex.test`, home],
    );
    // The membership of their home is the database's to write with them (`users_join_home`): a
    // case that lists it describes it, and every other is granted here.
    for (const [organizationId, options] of memberOf) {
      const [, written] = await db.admin.query(
        organizationId === home
          ? `UPDATE user_organizations SET suspended_at = $3, created_at = coalesce($4::timestamptz, created_at) WHERE user_id = $1 AND organization_id = $2`
          : `INSERT INTO user_organizations (user_id, organization_id, suspended_at, created_at) VALUES ($1, $2, $3, coalesce($4::timestamptz, now()))`,
        [id, organizationId, options?.suspended ? new Date() : null, options?.joined ?? null],
      );
      if (organizationId === home && written !== 1) throw new Error(`no membership of their home was written with ${id}`);
    }
    people.push(id);
    return id as string;
  };
  const companiesOf = (userId: string): Promise<string[]> =>
    db.admin
      .query(`SELECT organization_id FROM user_organizations WHERE user_id = $1 ORDER BY organization_id`, [userId])
      .then((rows: Array<{ organization_id: string }>) => rows.map((r) => r.organization_id));
  const homeOf = (userId: string): Promise<string | null> =>
    db.admin.query(`SELECT organization_id FROM users WHERE id = $1`, [userId]).then((rows) => rows[0]?.organization_id ?? null);
  const leave = (asCompany: string, userId: string) =>
    db.asTenant(asCompany, (manager) => manager.query(`SELECT public.membership_leave($1) AS outcome`, [userId]).then(([row]) => row.outcome));

  beforeAll(async () => {
    db = await openAppRoleHarness();
    companyA = await createTestOrganization(db.admin, 'Membresía A');
    companyB = await createTestOrganization(db.admin, 'Membresía B');
    companyC = await createTestOrganization(db.admin, 'Membresía C');
    membership = new MembershipService(
      db.uow.getRepository(UserOrganization),
      db.uow.getRepository(Organization),
      { clearUserSession: jest.fn() } as never,
      { runAfterCommit: async (_manager: unknown, _describe: string, run: () => Promise<unknown>) => run() } as never,
    );
  });

  afterAll(async () => {
    if (db) {
      if (people.length) await db.admin.query(`DELETE FROM users WHERE id = ANY($1)`, [people]);
      for (const id of [companyB, companyC]) if (id) await db.admin.query(`DELETE FROM organizations WHERE id = $1`, [id]);
      await dropTestOrganization(db.admin, companyA);
      await db.close();
    }
  });

  it('is seen by its person in every company, and by the company it is in', async () => {
    const ana = await person(companyA, [companyA], [companyB]);
    const beto = await person(companyA, [companyA]);
    const carla = await person(companyB, [companyB]);
    const visible = (rows: Array<{ user_id: string; organization_id: string }>) =>
      rows.filter((r) => [ana, beto, carla].includes(r.user_id)).map((r) => `${r.user_id === ana ? 'ana' : r.user_id === beto ? 'beto' : 'carla'}@${r.organization_id === companyA ? 'A' : 'B'}`).sort();
    const all = `SELECT user_id, organization_id FROM user_organizations`;

    // The person, with no company in play: all of theirs and nobody else's.
    await expect(db.asPerson(ana, (m) => m.query(all)).then(visible)).resolves.toEqual(['ana@A', 'ana@B']);
    // A company's job: its members, none of another company's.
    await expect(db.asTenant(companyA, (m) => m.query(all)).then(visible)).resolves.toEqual(['ana@A', 'beto@A']);
    await expect(db.asTenant(companyB, (m) => m.query(all)).then(visible)).resolves.toEqual(['ana@B', 'carla@B']);
    // A request: the company's members and the person's own elsewhere.
    await expect(db.asRequest(companyA, beto, (m) => m.query(all)).then(visible)).resolves.toEqual(['ana@A', 'beto@A']);
    await expect(db.asRequest(companyA, ana, (m) => m.query(all)).then(visible)).resolves.toEqual(['ana@A', 'ana@B', 'beto@A']);
    // Nothing outside a unit of work.
    await expect(db.app.query(`SELECT count(*)::int AS n FROM user_organizations WHERE user_id = $1`, [ana])).resolves.toEqual([{ n: 0 }]);
  });

  it('lists where a person may act from their own unit of work, as authentication does', async () => {
    const dani = await person(companyA, [companyA], [companyB], [companyC, { suspended: true }]);
    const listed = (await db.asPerson(dani, () => membership.listFor(dani, companyA))).map((m) => m.id).sort();
    expect(listed).toEqual([companyA, companyB].sort());
    // From a request of one of them, the same list: they are the person's, not the company's.
    const fromB = (await db.asRequest(companyB, dani, () => membership.listFor(dani, companyB))).map((m) => m.id).sort();
    expect(fromB).toEqual(listed);
  });

  it('is granted, suspended and removed only by the company it is in', async () => {
    const eva = await person(companyA, [companyA]);
    const fede = await person(companyB, [companyB]);

    // A company grants in itself, through the service; not into another company, and nobody
    // grants themselves anything.
    await db.asTenant(companyB, () => membership.grant(eva, companyB));
    await expect(companiesOf(eva)).resolves.toEqual([companyA, companyB].sort());
    await expect(
      db.asTenant(companyA, (m) => m.query(`INSERT INTO user_organizations (user_id, organization_id) VALUES ($1, $2)`, [fede, companyB])),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      db.asTenant(companyA, (m) => m.query(`INSERT INTO user_organizations (user_id, organization_id) VALUES ($1, $2)`, [fede, companyC])),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      db.asPerson(fede, (m) => m.query(`INSERT INTO user_organizations (user_id, organization_id) VALUES ($1, $2)`, [fede, companyA])),
    ).rejects.toMatchObject({ code: '42501' });

    // Company A cannot suspend or remove anyone's membership in B; B can.
    await expect(
      db.asTenant(companyA, (m) => m.query(`UPDATE user_organizations SET suspended_at = now() WHERE organization_id = $1`, [companyB])),
    ).resolves.toEqual([[], 0]);
    await expect(
      db.asTenant(companyA, (m) => m.query(`DELETE FROM user_organizations WHERE user_id = $1 AND organization_id = $2`, [fede, companyB])),
    ).resolves.toEqual([[], 0]);
    await expect(companiesOf(fede)).resolves.toEqual([companyB]);
    // Nor move one of its own memberships to another company.
    await expect(
      db.asTenant(companyA, (m) => m.query(`UPDATE user_organizations SET organization_id = $2 WHERE user_id = $1 AND organization_id = $3`, [eva, companyC, companyA])),
    ).rejects.toMatchObject({ code: '42501' });
    await db.asTenant(companyB, () => membership.suspend(fede, companyB));
    await expect(db.asTenant(companyB, () => membership.isSuspended(fede, companyB))).resolves.toBe(true);
    await expect(db.asTenant(companyA, () => membership.isSuspended(fede, companyB))).resolves.toBe(false);
  });

  it("keeps the identity of someone removed who belongs elsewhere, and moves their home off the company they left", async () => {
    const gabi = await person(companyA, [companyA], [companyB]);
    await expect(db.asTenant(companyA, (m) => m.transaction((tx) => membership.leave(gabi, companyA, tx)))).resolves.toBe('stays');
    await expect(companiesOf(gabi)).resolves.toEqual([companyB]);
    await expect(homeOf(gabi)).resolves.toBe(companyB);

    // A home elsewhere stays where it is.
    const hugo = await person(companyB, [companyA], [companyB]);
    await expect(leave(companyA, hugo)).resolves.toBe('stays');
    await expect(homeOf(hugo)).resolves.toBe(companyB);

    // The next home is an active membership before a suspended one, then the oldest.
    const ines = await person(companyA, [companyA], [companyB, { suspended: true, joined: '2020-01-01' }], [companyC, { joined: '2024-01-01' }]);
    await expect(leave(companyA, ines)).resolves.toBe('stays');
    await expect(homeOf(ines)).resolves.toBe(companyC);
  });

  it('says when the person removed belongs nowhere else, and nothing about a stranger', async () => {
    const juan = await person(companyA, [companyA]);
    await expect(leave(companyA, juan)).resolves.toBe('gone');
    await expect(companiesOf(juan)).resolves.toEqual([]);

    const stranger = await person(companyB, [companyB]);
    await expect(leave(companyA, stranger)).resolves.toBe('not_member');
    await expect(companiesOf(stranger)).resolves.toEqual([companyB]);
    await expect(homeOf(stranger)).resolves.toBe(companyB);
    // Through the service, a membership already gone is a member not found.
    await expect(db.asTenant(companyA, (m) => m.transaction((tx) => membership.leave(stranger, companyA, tx)))).rejects.toMatchObject({
      messageKey: 'users.user_id_not_found_in_your_organization',
    });
  });

  it('refuses to remove anyone with no company claimed', async () => {
    const kim = await person(companyA, [companyA]);
    await expect(db.app.query(`SELECT public.membership_leave($1)`, [kim])).rejects.toMatchObject({ code: '42501' });
    await expect(db.asPerson(kim, (m) => m.query(`SELECT public.membership_leave($1)`, [kim]))).rejects.toMatchObject({ code: '42501' });
    await expect(companiesOf(kim)).resolves.toEqual([companyA]);
  });

  it("grants the functions' owner only who belongs where", async () => {
    // `membership_leave` moves a home or deletes the person who belongs nowhere else; `user_join_home`
    // writes the membership of a person's home, and only its two columns (`UserRowSecurity1790201900000`).
    const [privileges] = await db.admin.query(
      `SELECT has_table_privilege('virtex_memberships', 'user_organizations', 'INSERT') AS grantsAnyColumn,
              has_column_privilege('virtex_memberships', 'user_organizations', 'user_id', 'INSERT')
                AND has_column_privilege('virtex_memberships', 'user_organizations', 'organization_id', 'INSERT') AS joinsHome,
              has_column_privilege('virtex_memberships', 'user_organizations', 'suspended_at', 'INSERT') AS suspendsOnJoining,
              has_column_privilege('virtex_memberships', 'user_organizations', 'default_branch_id', 'SELECT') AS branch,
              has_column_privilege('virtex_memberships', 'users', 'email', 'SELECT') AS email,
              has_column_privilege('virtex_memberships', 'users', 'status', 'UPDATE') AS status,
              has_column_privilege('virtex_memberships', 'users', 'organization_id', 'UPDATE') AS home,
              has_table_privilege('virtex_memberships', 'users', 'DELETE') AS removesWhoIsLeft,
              has_table_privilege('virtex_memberships', 'users', 'INSERT') AS createsPeople,
              (SELECT rolcanlogin OR rolbypassrls FROM pg_roles WHERE rolname = 'virtex_memberships') AS escapes`,
    );
    expect(privileges).toEqual({
      grantsanycolumn: false,
      joinshome: true,
      suspendsonjoining: false,
      branch: false,
      email: false,
      status: false,
      home: true,
      removeswhoisleft: true,
      createspeople: false,
      escapes: false,
    });
  });
});
