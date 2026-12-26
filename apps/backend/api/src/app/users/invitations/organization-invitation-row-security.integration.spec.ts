import { randomUUID } from 'node:crypto';
import {
  AppRoleHarness,
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';

/**
 * `organization_invitations` under its own policies (AUDIT-008), as the application's role.
 *
 * An invitation is read by the company that sent it and by its addressee — from whichever company
 * the addressee is acting in. Only the inviting company writes it; the addressee declines through
 * `organization_invitation_decline`, which changes nothing but the answer.
 */
describeWithDb('organization_invitations row-level security', () => {
  jest.setTimeout(90_000);
  let db: AppRoleHarness;
  let inviting: string;
  let addresseeHome: string;
  let outsider: string;
  let role: string;
  const people: string[] = [];

  const person = async (home: string) => {
    const [{ id }] = await db.admin.query(
      `INSERT INTO users ("firstName", "lastName", email, organization_id) VALUES ('QA', 'Invitación', $1, $2) RETURNING id`,
      [`qa-invitation-${randomUUID()}@virtex.test`, home],
    );
    people.push(id);
    return id as string;
  };
  /**
   * An invitation of `inviting` to `userId`, written as the administrator. One pending invitation
   * per person and company is the table's rule, so each test invites people of its own.
   */
  const invitation = async (userId: string, overrides: { status?: string; expiresIn?: string } = {}) => {
    const [{ id }] = await db.admin.query(
      `INSERT INTO organization_invitations (organization_id, user_id, role_id, status, expires_at)
       VALUES ($1, $2, $3, $4, now() + $5::interval) RETURNING id`,
      [inviting, userId, role, overrides.status ?? 'PENDING', overrides.expiresIn ?? '7 days'],
    );
    return id as string;
  };
  const statusOf = (id: string) =>
    db.admin.query(`SELECT status, organization_id, role_id FROM organization_invitations WHERE id = $1`, [id]).then((rows) => rows[0]);
  const decline = (organizationId: string, userId: string, id: string) =>
    db.asRequest(organizationId, userId, (m) =>
      m.query(`SELECT public.organization_invitation_decline($1) AS declined`, [id]).then(([row]) => row.declined),
    );

  beforeAll(async () => {
    db = await openAppRoleHarness();
    inviting = await createTestOrganization(db.admin, 'Invita');
    addresseeHome = await createTestOrganization(db.admin, 'Casa del invitado');
    outsider = await createTestOrganization(db.admin, 'Ajena');
    [{ id: role }] = await db.admin.query(
      `INSERT INTO roles (name, permissions, organization_id) VALUES ($1, 'invoices:read', $2) RETURNING id`,
      [`Lector ${randomUUID()}`, inviting],
    );
  });

  afterAll(async () => {
    if (db) {
      if (people.length) await db.admin.query(`DELETE FROM users WHERE id = ANY($1)`, [people]);
      for (const id of [addresseeHome, outsider]) if (id) await db.admin.query(`DELETE FROM organizations WHERE id = $1`, [id]);
      await dropTestOrganization(db.admin, inviting);
      await db.close();
    }
  });

  it('is read by the company that sent it and by its addressee, from wherever they act', async () => {
    const [ana, beto] = [await person(addresseeHome), await person(addresseeHome)];
    const forAna = await invitation(ana);
    const count = (rows: Array<{ n: number }>) => rows[0].n;
    const sql = `SELECT count(*)::int AS n FROM organization_invitations WHERE id = $1`;

    await expect(db.asTenant(inviting, (m) => m.query(sql, [forAna])).then(count)).resolves.toBe(1);
    await expect(db.asRequest(addresseeHome, ana, (m) => m.query(sql, [forAna])).then(count)).resolves.toBe(1);
    await expect(db.asPerson(ana, (m) => m.query(sql, [forAna])).then(count)).resolves.toBe(1);
    // Not by another person of the addressee's company, nor by that company, nor by a third one.
    await expect(db.asRequest(addresseeHome, beto, (m) => m.query(sql, [forAna])).then(count)).resolves.toBe(0);
    await expect(db.asTenant(addresseeHome, (m) => m.query(sql, [forAna])).then(count)).resolves.toBe(0);
    await expect(db.asTenant(outsider, (m) => m.query(sql, [forAna])).then(count)).resolves.toBe(0);
    await expect(db.app.query(sql, [forAna]).then(count)).resolves.toBe(0);
  });

  it('is written only by the company that invites', async () => {
    const [ana, beto] = [await person(addresseeHome), await person(addresseeHome)];
    const insert = (asCompany: string, organizationId: string) =>
      db.asTenant(asCompany, (m) =>
        m.query(
          `INSERT INTO organization_invitations (organization_id, user_id, role_id, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')`,
          [organizationId, beto, role],
        ),
      );
    await expect(insert(outsider, inviting)).rejects.toMatchObject({ code: '42501' });
    await expect(
      db.asPerson(beto, (m) =>
        m.query(
          `INSERT INTO organization_invitations (organization_id, user_id, role_id, expires_at) VALUES ($1, $2, $3, now() + interval '1 day')`,
          [inviting, beto, role],
        ),
      ),
    ).rejects.toMatchObject({ code: '42501' });

    // Neither another company nor the addressee can withdraw it or rewrite it.
    const forAna = await invitation(ana);
    await expect(
      db.asTenant(outsider, (m) => m.query(`UPDATE organization_invitations SET status = 'REVOKED' WHERE id = $1`, [forAna])),
    ).resolves.toEqual([[], 0]);
    await expect(
      db.asRequest(addresseeHome, ana, (m) =>
        m.query(`UPDATE organization_invitations SET status = 'ACCEPTED', organization_id = $2 WHERE id = $1`, [forAna, outsider]),
      ),
    ).resolves.toEqual([[], 0]);
    // Nobody deletes one: the application is not granted DELETE (RetirePreviousVersionSessions1790202200000).
    await expect(db.asRequest(addresseeHome, ana, (m) => m.query(`DELETE FROM organization_invitations WHERE id = $1`, [forAna]))).rejects.toMatchObject({
      code: '42501',
      message: expect.stringMatching(/permission denied for table organization_invitations/),
    });
    await expect(statusOf(forAna)).resolves.toEqual({ status: 'PENDING', organization_id: inviting, role_id: role });

    // The inviting company can.
    await expect(
      db.asTenant(inviting, (m) => m.query(`UPDATE organization_invitations SET status = 'REVOKED' WHERE id = $1`, [forAna])),
    ).resolves.toEqual([[], 1]);
  });

  it("is declined by its addressee only, while it is pending and alive, and the decline changes nothing else", async () => {
    const [ana, beto] = [await person(addresseeHome), await person(addresseeHome)];
    const forAna = await invitation(ana);
    await expect(decline(addresseeHome, beto, forAna)).resolves.toBe(false);
    await expect(statusOf(forAna)).resolves.toMatchObject({ status: 'PENDING' });
    await expect(decline(addresseeHome, ana, forAna)).resolves.toBe(true);
    await expect(statusOf(forAna)).resolves.toEqual({ status: 'DECLINED', organization_id: inviting, role_id: role });
    // Answered already, expired, withdrawn: the same `false`.
    await expect(decline(addresseeHome, ana, forAna)).resolves.toBe(false);
    await expect(decline(addresseeHome, ana, await invitation(ana, { expiresIn: '-1 hour' }))).resolves.toBe(false);
    await expect(decline(addresseeHome, ana, await invitation(ana, { status: 'REVOKED' }))).resolves.toBe(false);
  });

  it('refuses a decline with no person claimed', async () => {
    const beto = await person(addresseeHome);
    const forBeto = await invitation(beto);
    await expect(db.app.query(`SELECT public.organization_invitation_decline($1)`, [forBeto])).rejects.toMatchObject({ code: '42501' });
    await expect(
      db.asTenant(addresseeHome, (m) => m.query(`SELECT public.organization_invitation_decline($1)`, [forBeto])),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(statusOf(forBeto)).resolves.toMatchObject({ status: 'PENDING' });
  });

  it("grants the decline's owner the answer and nothing else", async () => {
    const [privileges] = await db.admin.query(
      `SELECT has_column_privilege('virtex_invitation_answers', 'organization_invitations', 'organization_id', 'UPDATE') AS company,
              has_column_privilege('virtex_invitation_answers', 'organization_invitations', 'role_id', 'UPDATE') AS role,
              has_column_privilege('virtex_invitation_answers', 'organization_invitations', 'status', 'UPDATE') AS answer,
              has_table_privilege('virtex_invitation_answers', 'organization_invitations', 'INSERT') AS sends,
              has_table_privilege('virtex_invitation_answers', 'organization_invitations', 'DELETE') AS deletes,
              (SELECT rolcanlogin OR rolbypassrls FROM pg_roles WHERE rolname = 'virtex_invitation_answers') AS escapes`,
    );
    expect(privileges).toEqual({ company: false, role: false, answer: true, sends: false, deletes: false, escapes: false });
  });
});
