import { createHash, randomUUID } from 'node:crypto';
import { QueryRunner } from 'typeorm';
import { namesOfCompanyPeople } from '../shared/tenancy/company-people';
import { PeopleDirectory } from './persistence/people-directory';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';

/**
 * `users` under its own policies (AUDIT-008, 5e-7), as the application's role.
 * `UserRowSecurity1790201900000`.
 *
 * Before, the table had no policy. A connection acting for nobody read every person (E1), a
 * request of one company renamed or deleted people who were neither of its home nor its members
 * (E2, E3), and removing a member whose home was another company — with no membership row there,
 * as enterprise SSO left them — deleted them platform-wide (F-13). Each case below fails on the
 * schema before the migration and passes after it.
 */
describeWithDb('users row-level security', () => {
  jest.setTimeout(180_000);
  let db: AppRoleHarness;
  let directory: PeopleDirectory;
  let companyA: string;
  let companyB: string;
  let companyC: string;
  const stamp = randomUUID().slice(0, 8);
  const sha256 = (secret: string) => createHash('sha256').update(secret).digest('hex');
  /**
   * The refusal asked for, and no other: a missing grant is also 42501, and must not pass for the
   * policy's, the trigger's or the function's own refusal.
   */
  const refusedWith = (code: string, saying?: RegExp) => (error: { code?: string; message?: string }) =>
    error.code === code && (!saying || saying.test(error.message ?? '')) ? 'refused' : String(error);
  const affected = (result: unknown) => (result as [unknown, number])[1];

  /** A person homed in `home`, written as the administrator; the database writes their membership of it. */
  const person = async (name: string, home: string | null, ...alsoIn: string[]) => {
    const email = `qa-users-rls-${name}-${stamp}-${randomUUID().slice(0, 4)}@virtex.test`;
    const [{ id }] = await db.admin.query(
      `INSERT INTO users ("firstName", "lastName", email, organization_id) VALUES ($1, 'QA', $2, $3) RETURNING id`,
      [name, email, home],
    );
    for (const organization of alsoIn) {
      await db.admin.query(`INSERT INTO user_organizations (user_id, organization_id) VALUES ($1, $2)`, [id, organization]);
    }
    return { id: id as string, email };
  };
  const companiesOf = async (id: string) =>
    (await db.admin.query(`SELECT organization_id FROM user_organizations WHERE user_id = $1 ORDER BY organization_id`, [id])).map(
      (row: { organization_id: string }) => row.organization_id,
    );
  const homeOf = async (id: string) => (await db.admin.query(`SELECT organization_id FROM users WHERE id = $1`, [id]))[0]?.organization_id;
  const exists = async (id: string) => (await db.admin.query(`SELECT 1 FROM users WHERE id = $1`, [id])).length === 1;
  const seenBy = (run: (sql: string, parameters: unknown[]) => Promise<unknown>, ids: string[]) =>
    run(`SELECT id FROM users WHERE id = ANY($1::uuid[]) ORDER BY id`, [ids]).then((rows) => (rows as Array<{ id: string }>).map((row) => row.id));
  const leave = (company: string, id: string) =>
    db.asTenant(company, (m) => m.query(`SELECT public.membership_leave($1) AS outcome`, [id]).then(([row]) => row.outcome as string));

  beforeAll(async () => {
    db = await openAppRoleHarness();
    directory = new PeopleDirectory(db.uow);
    companyA = await createTestOrganization(db.admin, 'Personas A');
    companyB = await createTestOrganization(db.admin, 'Personas B');
    companyC = await createTestOrganization(db.admin, 'Personas C');
  });

  afterAll(async () => {
    if (!db) return;
    await db.admin.query(`DELETE FROM users WHERE email LIKE $1`, [`qa-users-rls-%-${stamp}-%`]);
    await deleteTestOrganizations(db.admin, companyA, companyB, companyC);
    await db.close();
  });

  it('shows nobody to a connection acting for nobody, a company its own people, and a person their own row (E1)', async () => {
    const ana = await person('ana', companyA);
    const bea = await person('bea', companyB, companyA);
    const ciro = await person('ciro', companyC);
    const all = [ana.id, bea.id, ciro.id];

    expect(await db.app.query(`SELECT count(*)::int AS n FROM users WHERE id = ANY($1::uuid[])`, [all])).toEqual([{ n: 0 }]);
    // A company: the people whose home it is, and its members, homed wherever.
    expect(await db.asTenant(companyA, (m) => seenBy((sql, p) => m.query(sql, p), all))).toEqual([ana.id, bea.id].sort());
    expect(await db.asTenant(companyB, (m) => seenBy((sql, p) => m.query(sql, p), all))).toEqual([bea.id]);
    // A person, from whatever company they act in: their own row and that company's people.
    expect(await db.asPerson(ciro.id, (m) => seenBy((sql, p) => m.query(sql, p), all))).toEqual([ciro.id]);
    expect(await db.asRequest(companyB, bea.id, (m) => seenBy((sql, p) => m.query(sql, p), all))).toEqual([bea.id]);
  });

  it('lets only the home company change or create a person, and nobody delete one directly (E2, E3)', async () => {
    const dora = await person('dora', companyB, companyA);
    const rename = (company: string) =>
      db.asTenant(company, (m) => m.query(`UPDATE users SET "lastName" = 'Renombrada' WHERE id = $1`, [dora.id]).then(affected));

    // A company she is a member of governs her membership, not her: it reads her and does not rename her.
    expect(await rename(companyA)).toBe(0);
    expect(await rename(companyC)).toBe(0);
    expect(await rename(companyB)).toBe(1);
    // Nobody deletes a person by their row: not a company she is in, not her home, not herself. The
    // application is not granted DELETE (RetirePreviousVersionSessions1790202200000).
    for (const remove of [
      () => db.asTenant(companyA, (m) => m.query(`DELETE FROM users WHERE id = $1`, [dora.id])),
      () => db.asTenant(companyB, (m) => m.query(`DELETE FROM users WHERE id = $1`, [dora.id])),
      () => db.asPerson(dora.id, (m) => m.query(`DELETE FROM users WHERE id = $1`, [dora.id])),
    ]) {
      await expect(remove().then(() => 'deleted', refusedWith('42501', /permission denied for table users/))).resolves.toBe('refused');
    }
    expect(await exists(dora.id)).toBe(true);
    // A company creates people homed in itself, and in no other company.
    await expect(
      db
        .asTenant(companyA, (m) =>
          m.query(`INSERT INTO users ("firstName", "lastName", email, organization_id) VALUES ('Eco', 'QA', $1, $2)`, [
            `qa-users-rls-eco-${stamp}-x@virtex.test`,
            companyB,
          ]),
        )
        .then(() => 'created', refusedWith('42501', /row-level security policy/)),
    ).resolves.toBe('refused');
  });

  it('lets a person change their own row while it is active, and never their own standing', async () => {
    const elsa = await person('elsa', companyA);
    const asElsa = (sql: string, parameters: unknown[] = []) => db.asRequest(companyB, elsa.id, (m) => m.query(sql, [elsa.id, ...parameters]));

    expect(affected(await asElsa(`UPDATE users SET phone = '+18095550101' WHERE id = $1`))).toBe(1);
    await expect(
      asElsa(`UPDATE users SET status = 'BLOCKED' WHERE id = $1`).then(() => 'changed', refusedWith('42501', /row-level security policy/)),
    ).resolves.toBe('refused');
    // Blocked, she changes nothing of hers, and does not lift her block.
    await db.admin.query(`UPDATE users SET status = 'BLOCKED' WHERE id = $1`, [elsa.id]);
    expect(affected(await asElsa(`UPDATE users SET phone = '+18095550102' WHERE id = $1`))).toBe(0);
    expect(affected(await asElsa(`UPDATE users SET status = 'ACTIVE' WHERE id = $1`))).toBe(0);
    expect((await db.admin.query(`SELECT status, phone FROM users WHERE id = $1`, [elsa.id]))[0]).toEqual({
      status: 'BLOCKED',
      phone: '+18095550101',
    });
  });

  it("writes the membership of a person's home with them, and records every company they join", async () => {
    // As enterprise SSO provisions a person: the company creates them homed in itself.
    const [{ id: fabio }] = await db.asTenant(companyA, (m) =>
      m.query(`INSERT INTO users ("firstName", "lastName", email, organization_id) VALUES ('Fabio', 'QA', $1, $2) RETURNING id`, [
        `qa-users-rls-fabio-${stamp}-x@virtex.test`,
        companyA,
      ]),
    );
    expect(await companiesOf(fabio)).toEqual([companyA]);
    await db.asTenant(companyB, (m) => m.query(`INSERT INTO user_organizations (user_id, organization_id) VALUES ($1, $2)`, [fabio, companyB]));
    const ledger = async () =>
      (await db.admin.query(`SELECT organization_id FROM organization_people WHERE user_id = $1 ORDER BY organization_id`, [fabio])).map(
        (row: { organization_id: string }) => row.organization_id,
      );
    expect(await ledger()).toEqual([companyA, companyB].sort());
    // Each company reads its own part of the ledger, and nobody writes it.
    expect(await db.asTenant(companyB, (m) => m.query(`SELECT organization_id FROM organization_people WHERE user_id = $1`, [fabio]))).toEqual([
      { organization_id: companyB },
    ]);
    await expect(
      db
        .asTenant(companyC, (m) => m.query(`INSERT INTO organization_people (organization_id, user_id) VALUES ($1, $2)`, [companyC, fabio]))
        .then(() => 'written', refusedWith('42501', /permission denied/)),
    ).resolves.toBe('refused');
  });

  it('moves a home only when its person leaves it', async () => {
    const gala = await person('gala', companyA, companyB);
    const move = (run: () => Promise<unknown>) => run().then(() => 'moved', refusedWith('42501', /moves only when they leave it/));

    await expect(move(() => db.asTenant(companyA, (m) => m.query(`UPDATE users SET organization_id = $2 WHERE id = $1`, [gala.id, companyB])))).resolves.toBe(
      'refused',
    );
    await expect(
      move(() => db.asRequest(companyA, gala.id, (m) => m.query(`UPDATE users SET organization_id = $2 WHERE id = $1`, [gala.id, companyB]))),
    ).resolves.toBe('refused');
    expect(await homeOf(gala.id)).toBe(companyA);
    // Leaving her home moves it to a company she is still in.
    await expect(leave(companyA, gala.id)).resolves.toBe('stays');
    expect(await homeOf(gala.id)).toBe(companyB);
    expect(await companiesOf(gala.id)).toEqual([companyB]);
  });

  it('keeps a person homed elsewhere whom a company removes, even with no membership left anywhere (F-13)', async () => {
    // What SSO left before the database wrote home memberships: homed in B, a member of A only.
    const hugo = await person('hugo', companyB, companyA);
    await db.admin.query(`DELETE FROM user_organizations WHERE user_id = $1 AND organization_id = $2`, [hugo.id, companyB]);

    await expect(leave(companyA, hugo.id)).resolves.toBe('stays');
    expect(await exists(hugo.id)).toBe(true);
    expect(await homeOf(hugo.id)).toBe(companyB);

    // The one who belongs nowhere else, homed in the company that removes them, goes.
    const ines = await person('ines', companyA);
    await expect(leave(companyA, ines.id)).resolves.toBe('gone');
    expect(await exists(ines.id)).toBe(false);
  });

  /**
   * Two companies letting the same person go at once. Each removal locks the person first, so the
   * second decides on what the first committed: the person goes exactly once, and is never left
   * homed in a company they no longer belong to.
   */
  it('decides two removals of the same person one after the other', async () => {
    const claimed = async (runner: QueryRunner, company: string) => {
      await runner.connect();
      await runner.startTransaction();
      await runner.query(`SELECT set_config('app.current_organization', $1, true)`, [company]);
      const [{ pid }] = await runner.query(`SELECT pg_backend_pid() AS pid`);
      return pid as number;
    };
    /** Until `waiting` waits on a lock `holding` has: what makes the order of the two certain. */
    const blockedBy = async (waiting: number, holding: number) => {
      for (let tries = 0; tries < 250; tries++) {
        const [{ blocked }] = await db.admin.query(`SELECT $2::int = ANY (pg_blocking_pids($1)) AS blocked`, [waiting, holding]);
        if (blocked) return true;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      return false;
    };
    for (let round = 0; round < 3; round++) {
      const juana = await person(`juana${round}`, companyA, companyB);
      const first = db.app.createQueryRunner();
      const second = db.app.createQueryRunner();
      try {
        const firstPid = await claimed(first, companyA);
        const secondPid = await claimed(second, companyB);
        const [{ outcome: firstOutcome }] = await first.query(`SELECT public.membership_leave($1) AS outcome`, [juana.id]);
        const pending = second.query(`SELECT public.membership_leave($1) AS outcome`, [juana.id]);
        expect(await blockedBy(secondPid, firstPid)).toBe(true);
        await first.commitTransaction();
        const [{ outcome: secondOutcome }] = await pending;
        await second.commitTransaction();
        expect([firstOutcome, secondOutcome]).toEqual(['stays', 'gone']);
        expect(await exists(juana.id)).toBe(false);
      } finally {
        for (const runner of [first, second]) {
          if (runner.isTransactionActive) await runner.rollbackTransaction();
          await runner.release();
        }
      }
    }
  });

  it('answers who an address is with what an email needs, and nothing else', async () => {
    const karla = await person('karla', companyC);
    await db.admin.query(`UPDATE users SET phone = '+18095550199', preferred_language = 'en' WHERE id = $1`, [karla.id]);

    const found = await db.app.query(`SELECT * FROM public.user_mail_recipient($1)`, [karla.email]);
    expect(found).toEqual([{ id: karla.id, email: karla.email, first_name: 'karla', preferred_language: 'en' }]);
    expect(await db.app.query(`SELECT * FROM public.user_mail_recipient($1)`, [`nadie-${stamp}@virtex.test`])).toEqual([]);
    expect(await db.asTenant(companyA, () => directory.addressedBy(karla.email))).toEqual({
      id: karla.id,
      email: karla.email,
      firstName: 'karla',
      preferredLanguage: 'en',
    });
    // The directory's owner reads only the columns its functions return or compare.
    const [privileges] = await db.admin.query(
      `SELECT has_column_privilege('virtex_people_directory', 'users', 'phone', 'SELECT') AS phone,
              has_column_privilege('virtex_people_directory', 'users', 'organization_id', 'SELECT') AS home,
              has_column_privilege('virtex_people_directory', 'users', 'email', 'UPDATE') AS email,
              has_table_privilege('virtex_people_directory', 'users', 'DELETE') AS deletes,
              (SELECT rolcanlogin OR rolbypassrls FROM pg_roles WHERE rolname = 'virtex_people_directory') AS escapes`,
    );
    expect(privileges).toEqual({ phone: false, home: false, email: false, deletes: false, escapes: false });
  });

  it("redeems an invitation only as the person it names, once, and before it expires", async () => {
    const luis = await person('luis', companyA);
    const token = `invitation-${randomUUID()}`;
    await db.admin.query(
      `UPDATE users SET status = 'PENDING', "invitationToken" = $2, "invitationTokenExpires" = now() + interval '1 day' WHERE id = $1`,
      [luis.id, sha256(token)],
    );
    expect(await directory.invitationHolder(sha256(token))).toEqual({ id: luis.id, firstName: 'luis' });

    const other = await person('mara', companyA);
    expect(await db.asPerson(other.id, () => directory.redeemInvitation(sha256(token)))).toBe(false);
    await expect(db.app.query(`SELECT public.user_invitation_redeem($1)`, [sha256(token)]).then(() => 'redeemed', refusedWith('42501', /none is claimed/))).resolves.toBe(
      'refused',
    );
    expect(await db.asPerson(luis.id, () => directory.redeemInvitation(sha256(token)))).toBe(true);
    expect(await db.asPerson(luis.id, () => directory.redeemInvitation(sha256(token)))).toBe(false);
    expect((await db.admin.query(`SELECT status, is_email_verified, "invitationToken" FROM users WHERE id = $1`, [luis.id]))[0]).toEqual({
      status: 'ACTIVE',
      is_email_verified: true,
      invitationToken: null,
    });
    expect(await directory.invitationHolder(sha256(token))).toBeNull();

    const late = await person('nora', companyA);
    await db.admin.query(
      `UPDATE users SET status = 'PENDING', "invitationToken" = $2, "invitationTokenExpires" = now() - interval '1 minute' WHERE id = $1`,
      [late.id, sha256(`${token}-late`)],
    );
    expect(await directory.invitationHolder(sha256(`${token}-late`))).toBeNull();
    expect(await db.asPerson(late.id, () => directory.redeemInvitation(sha256(`${token}-late`)))).toBe(false);
  });

  it('names the people a company has had, past and present, and nobody it never had', async () => {
    const olga = await person('olga', companyB, companyA);
    const pablo = await person('pablo', companyC);
    // Olga leaves A; she is still named on A's records.
    await expect(leave(companyA, olga.id)).resolves.toBe('stays');
    const names = (company: string) => db.asTenant(company, (m) => namesOfCompanyPeople(m, [olga.id, pablo.id]));

    expect([...(await names(companyA)).keys()]).toEqual([olga.id]);
    expect((await names(companyA)).get(olga.id)).toEqual({ firstName: 'olga', lastName: 'QA' });
    expect([...(await names(companyB)).keys()]).toEqual([olga.id]);
    expect([...(await names(companyC)).keys()]).toEqual([pablo.id]);
    await expect(
      db.app.query(`SELECT * FROM public.organization_people_names($1::uuid[])`, [[olga.id]]).then(() => 'named', refusedWith('42501', /none is claimed/)),
    ).resolves.toBe('refused');
  });

  it("tells an inviting company whom it invited, and the invitee who invited them, and nobody else either", async () => {
    const inviter = await person('quique', companyB);
    const invitee = await person('rosa', companyA);
    const [{ id: role }] = await db.admin.query(`INSERT INTO roles (name, permissions, organization_id) VALUES ($1, 'invoices:read', $2) RETURNING id`, [
      `Lector ${stamp}`,
      companyB,
    ]);
    const [{ id: invitation }] = await db.admin.query(
      `INSERT INTO organization_invitations (organization_id, user_id, role_id, invited_by_id, status, expires_at)
       VALUES ($1, $2, $3, $4, 'PENDING', now() + interval '7 days') RETURNING id`,
      [companyB, invitee.id, role, inviter.id],
    );
    try {
      expect(await db.asTenant(companyB, () => directory.inviteesOf([invitation]))).toEqual(
        new Map([[invitation, { email: invitee.email, firstName: 'rosa', lastName: 'QA' }]]),
      );
      expect(await db.asTenant(companyC, () => directory.inviteesOf([invitation]))).toEqual(new Map());
      expect(await db.asRequest(companyA, invitee.id, () => directory.invitersOf([invitation]))).toEqual(
        new Map([[invitation, { firstName: 'quique', lastName: 'QA' }]]),
      );
      expect(await db.asRequest(companyA, inviter.id, () => directory.invitersOf([invitation]))).toEqual(new Map());
      // Answered, it names nobody to either.
      await db.admin.query(`UPDATE organization_invitations SET status = 'DECLINED' WHERE id = $1`, [invitation]);
      expect(await db.asTenant(companyB, () => directory.inviteesOf([invitation]))).toEqual(new Map());
      expect(await db.asRequest(companyA, invitee.id, () => directory.invitersOf([invitation]))).toEqual(new Map());
    } finally {
      await db.admin.query(`DELETE FROM organization_invitations WHERE id = $1`, [invitation]);
    }
  });
});
