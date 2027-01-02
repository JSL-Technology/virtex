import { randomUUID } from 'node:crypto';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  dropTestOrganization,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';
import { I18nService } from '../i18n/i18n.service';
import { Notification } from './entities/notification.entity';
import { NotificationsService } from './notifications.service';

/**
 * `notification` under its own policies (AUDIT-008), as the application's role.
 *
 * A notice is its recipient's: only they read it and mark it, and only in the company it is about
 * (or anywhere, if it is about none). A company writes notices for its members but cannot read
 * them back; what it does with its notices as a whole — settle the ones pointing at work already
 * done, know when its last digest went out — goes through two functions bounded to it.
 */
describeWithDb('notification row-level security', () => {
  jest.setTimeout(60_000);
  let db: AppRoleHarness;
  let service: NotificationsService;
  let companyA: string;
  let companyB: string;
  let alice: string;
  let bob: string;
  const sent: Array<{ userId: string; notice: Notification }> = [];
  const link = `/approvals/${randomUUID()}`;
  const KEY = { titleKey: 'notifications.overdue_invoices.title', bodyKey: 'notifications.overdue_invoices.body' };

  const person = async (label: string): Promise<string> => {
    const [{ id }] = await db.admin.query(
      `INSERT INTO users ("firstName", "lastName", email) VALUES ($1, 'Avisos', $2) RETURNING id`,
      [label, `${label.toLowerCase()}-${randomUUID()}@notices.test`],
    );
    return id;
  };

  const notify = (recipient: string, organizationId: string | null, overrides: Partial<{ link: string }> = {}) =>
    service.createLocalizedNotification(recipient, 'es', { ...KEY, params: { count: 1 }, link, organizationId, ...overrides });

  /** What the database holds, read as the administrator (RLS does not apply to it). */
  const stored = (id: string) =>
    db.admin
      .query(`SELECT "userId", organization_id, "read", title_key FROM notification WHERE id = $1`, [id])
      .then((rows: Array<Record<string, unknown>>) => rows[0]);

  beforeAll(async () => {
    db = await openAppRoleHarness();
    companyA = await createTestOrganization(db.admin, 'Avisos A');
    companyB = await createTestOrganization(db.admin, 'Avisos B');
    alice = await person('Alicia');
    bob = await person('Bernardo');
    service = new NotificationsService(
      db.uow.getRepository(Notification),
      { sendPushNotification: jest.fn() } as never,
      // The socket the notice is pushed to: what reaches it is what was written.
      { sendToUser: (userId: string, _event: string, notice: Notification) => sent.push({ userId, notice }) } as never,
      new I18nService(),
      db.uow,
    );
  });

  afterAll(async () => {
    if (db) {
      await db.admin.query(`DELETE FROM notification WHERE "userId" = ANY($1)`, [[alice, bob].filter(Boolean)]);
      await db.admin.query(`DELETE FROM users WHERE id = ANY($1)`, [[alice, bob].filter(Boolean)]);
      await deleteTestOrganizations(db?.admin, companyB);
      await dropTestOrganization(db.admin, companyA);
      await db.close();
    }
  });

  it("is written by a company's job for its members, which the job cannot read back", async () => {
    sent.length = 0;
    const [toAlice, toBob] = await db.asTenant(companyA, async () => [await notify(alice, companyA), await notify(bob, companyA)]);

    // Written as sent: the id the application chose is the row's, and the socket got that notice.
    await expect(stored(toAlice.id)).resolves.toEqual({ userId: alice, organization_id: companyA, read: false, title_key: KEY.titleKey });
    await expect(stored(toBob.id)).resolves.toMatchObject({ userId: bob, organization_id: companyA });
    expect(sent.map((s) => [s.userId, s.notice.id]).sort()).toEqual([[alice, toAlice.id], [bob, toBob.id]].sort());

    // The job, which acts for no person, sees none of them.
    await expect(
      db.asTenant(companyA, (manager) => manager.query(`SELECT count(*)::int AS n FROM notification WHERE id = ANY($1)`, [[toAlice.id, toBob.id]])),
    ).resolves.toEqual([{ n: 0 }]);
  });

  it('is read only by its recipient, and only in the company it is about', async () => {
    const inA = await db.asTenant(companyA, () => notify(alice, companyA, { link: '/a' }));
    const inB = await db.asTenant(companyB, () => notify(alice, companyB, { link: '/b' }));
    const own = await db.asPerson(alice, () => service.createNotification(alice, 'Prueba', 'Solo para mí'));

    const bell = (organizationId: string, userId: string) =>
      db.asRequest(organizationId, userId, () => service.getNotifications(userId, 'es', organizationId)).then((list) => list.map((n) => n.id));

    const aliceInA = await bell(companyA, alice);
    expect(aliceInA).toEqual(expect.arrayContaining([inA.id, own.id]));
    expect(aliceInA).not.toContain(inB.id);
    const aliceInB = await bell(companyB, alice);
    expect(aliceInB).toEqual(expect.arrayContaining([inB.id, own.id]));
    expect(aliceInB).not.toContain(inA.id);
    // Bob, in the same company, never sees Alice's — not even asking for them by id.
    await expect(bell(companyA, bob)).resolves.not.toEqual(expect.arrayContaining([inA.id]));
    await expect(
      db.asRequest(companyA, bob, (manager) => manager.query(`SELECT count(*)::int AS n FROM notification WHERE id = ANY($1)`, [[inA.id, own.id]])),
    ).resolves.toEqual([{ n: 0 }]);
    // With no company in play, only the notice about none.
    await expect(
      db.asPerson(alice, (manager) => manager.query(`SELECT id FROM notification WHERE id = ANY($1)`, [[inA.id, inB.id, own.id]])),
    ).resolves.toEqual([{ id: own.id }]);
    // And nothing at all outside a unit of work.
    await expect(db.app.query(`SELECT count(*)::int AS n FROM notification WHERE id = $1`, [own.id])).resolves.toEqual([{ n: 0 }]);
  });

  it("refuses a notice for another company, or a company-less one for someone else", async () => {
    const insert = (organizationId: string | null, recipient: string) =>
      `INSERT INTO notification (title, body, "userId", organization_id) VALUES ('x', 'y', '${recipient}', ${organizationId ? `'${organizationId}'` : 'NULL'})`;
    await expect(db.asTenant(companyB, (manager) => manager.query(insert(companyA, alice)))).rejects.toMatchObject({ code: '42501' });
    await expect(db.asTenant(companyA, (manager) => manager.query(insert(null, alice)))).rejects.toMatchObject({ code: '42501' });
    await expect(db.asRequest(companyA, alice, (manager) => manager.query(insert(null, bob)))).rejects.toMatchObject({ code: '42501' });
    await expect(db.app.query(insert(companyA, alice))).rejects.toMatchObject({ code: '42501' });
  });

  it("is marked only by its recipient, who cannot hand it to someone else nor delete it", async () => {
    const notice = await db.asTenant(companyA, () => notify(alice, companyA, { link: '/mark' }));

    // Bob cannot mark Alice's notice: to him it does not exist.
    await expect(db.asRequest(companyA, bob, () => service.markAsRead(notice.id, bob))).rejects.toThrow();
    await expect(
      db.asRequest(companyA, bob, (manager) => manager.query(`UPDATE notification SET "read" = true WHERE id = $1`, [notice.id])),
    ).resolves.toEqual([[], 0]);
    await expect(stored(notice.id)).resolves.toMatchObject({ read: false });

    // Alice can, and cannot move it to Bob or to another company.
    await expect(db.asRequest(companyA, alice, () => service.markAsRead(notice.id, alice))).resolves.toMatchObject({ read: true });
    await expect(
      db.asRequest(companyA, alice, (manager) => manager.query(`UPDATE notification SET "userId" = $2 WHERE id = $1`, [notice.id, bob])),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      db.asRequest(companyA, alice, (manager) => manager.query(`UPDATE notification SET organization_id = $2 WHERE id = $1`, [notice.id, companyB])),
    ).rejects.toMatchObject({ code: '42501' });
    // No one deletes a notice: the company's go with it. The application is not granted DELETE
    // (RetirePreviousVersionSessions1790202200000).
    await expect(
      db.asRequest(companyA, alice, (manager) => manager.query(`DELETE FROM notification WHERE id = $1`, [notice.id])),
    ).rejects.toMatchObject({ code: '42501', message: expect.stringMatching(/permission denied for table notification/) });
    await expect(stored(notice.id)).resolves.toMatchObject({ userId: alice, organization_id: companyA });
  });

  it("marks all of the reader's notices read in the company they act in, not another's", async () => {
    const inA = await db.asTenant(companyA, () => notify(alice, companyA, { link: '/all-a' }));
    const inB = await db.asTenant(companyB, () => notify(alice, companyB, { link: '/all-b' }));
    const bobs = await db.asTenant(companyA, () => notify(bob, companyA, { link: '/all-a' }));

    await db.asRequest(companyA, alice, () => service.markAllAsRead(alice));

    await expect(stored(inA.id)).resolves.toMatchObject({ read: true });
    await expect(stored(inB.id)).resolves.toMatchObject({ read: false });
    await expect(stored(bobs.id)).resolves.toMatchObject({ read: false });
  });

  it("settles every notice of the company that points at a link, and no other company's", async () => {
    const settled = `/tasks/${randomUUID()}`;
    const [toAlice, toBob] = await db.asTenant(companyA, async () => [
      await notify(alice, companyA, { link: settled }),
      await notify(bob, companyA, { link: settled }),
    ]);
    const elsewhere = await db.asTenant(companyB, () => notify(alice, companyB, { link: settled }));

    // Company B settling the same link reaches none of A's.
    await expect(db.asTenant(companyB, () => service.markReadByLink(companyB, settled))).resolves.toBe(1);
    await expect(stored(toAlice.id)).resolves.toMatchObject({ read: false });
    await expect(stored(elsewhere.id)).resolves.toMatchObject({ read: true });

    // A job of A — no person — settles both of A's, and re-keys them.
    const keys = { titleKey: 'notifications.workflow.resolved.title', bodyKey: 'notifications.workflow.resolved.body' };
    await expect(db.asTenant(companyA, () => service.resolveByLink(companyA, settled, keys))).resolves.toBe(2);
    await expect(stored(toAlice.id)).resolves.toMatchObject({ read: true, title_key: keys.titleKey });
    await expect(stored(toBob.id)).resolves.toMatchObject({ read: true, title_key: keys.titleKey });
    await expect(stored(elsewhere.id)).resolves.toMatchObject({ title_key: KEY.titleKey });

    // A request of A settles them too, whoever makes it: Alice decided, Bob's stops asking.
    const again = await db.asTenant(companyA, () => notify(bob, companyA, { link: settled }));
    await expect(db.asRequest(companyA, alice, () => service.markReadByLink(companyA, settled))).resolves.toBe(1);
    await expect(stored(again.id)).resolves.toMatchObject({ read: true });
  });

  it("tells a company when its last digest went out, and nothing of another company's", async () => {
    const lastSent = (organizationId: string, titleKey: string) =>
      db.asTenant(organizationId, (manager) =>
        manager.query(`SELECT public.notification_last_sent($1)::text AS since`, [titleKey]).then(([row]) => row.since),
      );
    const only = `notifications.only_in_a.${randomUUID()}`;
    const digest = await db.asTenant(companyA, () =>
      service.createLocalizedNotification(bob, 'es', { titleKey: only, bodyKey: only, organizationId: companyA }),
    );
    const [{ day }] = await db.admin.query(`SELECT "createdAt"::date::text AS day FROM notification WHERE id = $1`, [digest.id]);

    await expect(lastSent(companyA, only)).resolves.toBe(day);
    await expect(lastSent(companyB, only)).resolves.toBeNull();
  });

  it('refuses both functions with no company claimed, and a settle without a link or with half its keys', async () => {
    await expect(db.app.query(`SELECT public.notification_last_sent('x')`)).rejects.toMatchObject({ code: '42501' });
    await expect(db.app.query(`SELECT public.notification_settle_link('/x')`)).rejects.toMatchObject({ code: '42501' });
    await expect(db.asPerson(alice, (manager) => manager.query(`SELECT public.notification_settle_link('/x')`))).rejects.toMatchObject({
      code: '42501',
    });
    await expect(
      db.asTenant(companyA, (manager) => manager.query(`SELECT public.notification_settle_link(NULL)`)),
    ).rejects.toMatchObject({ code: '22023' });
    await expect(
      db.asTenant(companyA, (manager) => manager.query(`SELECT public.notification_settle_link('/x', 'only.title')`)),
    ).rejects.toMatchObject({ code: '22023' });
  });

  it("grants the functions' owner nothing beyond settling: it cannot log in, nor change who a notice is for", async () => {
    const [role] = await db.admin.query(
      `SELECT rolcanlogin, rolbypassrls, rolsuper FROM pg_roles WHERE rolname = 'virtex_company_notices'`,
    );
    expect(role).toEqual({ rolcanlogin: false, rolbypassrls: false, rolsuper: false });
    const [{ insert, deletes, recipient, read }] = await db.admin.query(
      `SELECT has_table_privilege('virtex_company_notices', 'notification', 'INSERT') AS insert,
              has_table_privilege('virtex_company_notices', 'notification', 'DELETE') AS deletes,
              has_column_privilege('virtex_company_notices', 'notification', 'userId', 'UPDATE') AS recipient,
              has_column_privilege('virtex_company_notices', 'notification', 'read', 'UPDATE') AS read`,
    );
    expect({ insert, deletes, recipient, read }).toEqual({ insert: false, deletes: false, recipient: false, read: true });
  });
});
