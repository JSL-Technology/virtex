import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';

/**
 * `pending_registrations` under its own policy, reached only through its bounded functions, as the
 * application's role (AUDIT-008, 5e-9). `PendingRegistrationRowSecurity1790202100000`.
 *
 * Before, the table had no policy and `virtex_app` held every grant on it: any request of any
 * company read every applicant's data and password hash, rewrote or deleted it. And completing a
 * paid signup read the row without holding it, so the webhook and the browser, which complete the
 * same signup at once, both materialised it, and the loser refunded the winner (F-16).
 */
describeWithDb('pending_registrations row-level security', () => {
  jest.setTimeout(120_000);
  let db: AppRoleHarness;
  let company: string;
  const stamp = randomUUID().slice(0, 8);
  const address = (name: string) => `qa-pending-${name}-${stamp}@virtex.test`;
  const refused = (error: { code?: string; message?: string }) => (error.code === '42501' ? 'refused' : `${error.code}: ${error.message}`);
  const failure = (error: { code?: string; message?: string }) => `${error.code}: ${error.message}`;

  /** What a signup gives, as `PendingRegistrationStore.open` sends it. */
  const applicant = (name: string, extra: Record<string, unknown> = {}) => ({
    email: address(name),
    firstName: 'Ana',
    lastName: 'Pendiente',
    phone: null,
    phoneVerified: true,
    passwordHash: '$argon2id$v=19$m=65536,t=3,p=4$c2FsdA$aGFzaA',
    organizationName: `Alta ${name}`,
    taxId: null,
    taxpayerKind: 'company',
    fiscalProfile: null,
    industry: null,
    companySize: null,
    address: null,
    addressNumber: null,
    addressComplement: null,
    addressDistrict: null,
    city: null,
    localityCode: null,
    state: null,
    postalCode: null,
    countryCode: 'DO',
    planSlug: 'starter',
    termsVersion: '2026-01',
    privacyVersion: '2026-01',
    termsAcceptedAt: '2026-12-26T10:00:00.000Z',
    termsAcceptedIp: '198.51.100.7',
    termsAcceptedUserAgent: 'jest',
    ...extra,
  });
  const open = async (name: string, extra: Record<string, unknown> = {}, ttl = 3600): Promise<string> => {
    const [{ id }] = await db.app.query(`SELECT * FROM public.pending_registration_open($1::jsonb, $2)`, [JSON.stringify(applicant(name, extra)), ttl]);
    return id;
  };
  /** What the database holds, read as the administrator (RLS does not apply to it). */
  const stored = async (id: string) =>
    (
      await db.admin.query(
        `SELECT status, organization_id, stripe_session_id, failure_reason, orphaned_subscription_id, fiscal_profile, phone_verified
           FROM pending_registrations WHERE id = $1`,
        [id],
      )
    )[0];

  beforeAll(async () => {
    db = await openAppRoleHarness();
    company = await createTestOrganization(db.admin, 'Altas pendientes');
  });

  afterAll(async () => {
    if (db) {
      await db.admin.query(`DELETE FROM pending_registrations WHERE email LIKE $1`, [`%-${stamp}@virtex.test`]);
      await deleteTestOrganizations(db.admin, company);
    }
    await db?.close();
  });

  it('gives the application no way to the signups but their functions', async () => {
    const [{ id }] = await db.admin.query(
      `INSERT INTO pending_registrations (email, "firstName", "lastName", password_hash, organization_name, country_code, plan_slug, expires_at)
       VALUES ($1, 'Ana', 'Ajena', 'hash', 'Ajena SRL', 'DO', 'starter', now() + interval '1 hour') RETURNING id`,
      [address('ajena')],
    );
    const reach = async (m: { query: (sql: string, p?: unknown[]) => Promise<unknown> }) => ({
      read: await m.query(`SELECT count(*)::int AS n FROM pending_registrations`).then((rows) => (rows as Array<{ n: number }>)[0].n, refused),
      rewritten: await m
        .query(`UPDATE pending_registrations SET "firstName" = 'reescrito' WHERE id = $1`, [id])
        .then((result) => (result as [unknown, number])[1], refused),
      removed: await m.query(`DELETE FROM pending_registrations WHERE id = $1`, [id]).then((result) => (result as [unknown, number])[1], refused),
      written: await m
        .query(
          `INSERT INTO pending_registrations (email, "firstName", "lastName", password_hash, organization_name, country_code, plan_slug, expires_at)
           VALUES ($1, 'Intrusa', 'QA', 'hash', 'Intrusa SRL', 'DO', 'starter', now() + interval '1 hour')`,
          [address('intrusa')],
        )
        .then(() => 'written', refused),
    });
    // The application holds no privilege on the table at all (RetirePreviousVersionSessions1790202200000): every statement is refused by
    // its grants, before any policy is asked.
    const nothing = { read: 'refused', rewritten: 'refused', removed: 'refused', written: 'refused' };
    for (const outcome of [
      await reach(db.app),
      await db.asTenant(company, (m) => reach(m)),
    ]) {
      expect(outcome).toEqual(nothing);
    }
    expect(await stored(id)).toMatchObject({ status: 'pending' });
  });

  it('opens a signup awaiting payment with the applicant it is given, and nothing else', async () => {
    const before = Date.now();
    const [{ id, expires_at: expiresAt }] = await db.app.query(`SELECT * FROM public.pending_registration_open($1::jsonb, 3600)`, [
      JSON.stringify(applicant('abre', { fiscalProfile: { regime: 'general' } })),
    ]);
    expect(new Date(expiresAt).getTime()).toBeGreaterThanOrEqual(before + 3_599_000);
    expect(new Date(expiresAt).getTime()).toBeLessThanOrEqual(Date.now() + 3_601_000);
    expect(await stored(id)).toMatchObject({ status: 'pending', organization_id: null, fiscal_profile: { regime: 'general' }, phone_verified: true });
    // A JSON null is no profile, not the JSON value null.
    expect(await stored(await open('sin-perfil'))).toMatchObject({ fiscal_profile: null });

    const opening = (payload: unknown, ttl: number) =>
      db.app.query(`SELECT * FROM public.pending_registration_open($1::jsonb, $2)`, [JSON.stringify(payload), ttl]).then(() => 'opened', failure);
    expect(await opening({ ...applicant('estado'), status: 'completed' }, 3600)).toBe('22023: pending_registration_open does not take status');
    expect(await opening({ ...applicant('empresa'), organizationId: company, id: randomUUID() }, 3600)).toBe(
      '22023: pending_registration_open does not take id, organizationId',
    );
    expect(await opening(applicant('breve'), 59)).toBe('22023: pending_registration_open keeps an applicant between a minute and a week');
    expect(await opening(applicant('eterna'), 604_801)).toBe('22023: pending_registration_open keeps an applicant between a minute and a week');
    expect(await opening(['no', 'es', 'un', 'objeto'], 3600)).toBe('22023: pending_registration_open needs the applicant');
    const { email: _missing, ...withoutAddress } = applicant('sin-correo');
    expect(await opening(withoutAddress, 3600)).toMatch(/^23502: null value in column "email"/);
  });

  it('keeps the parts of the street line and the locality’s code until the signup is claimed (F-53a)', async () => {
    const id = await open('direccion', {
      countryCode: 'BR',
      address: 'Avenida Paulista',
      addressNumber: '1578',
      addressComplement: 'Andar 4',
      addressDistrict: 'Bela Vista',
      city: 'São Paulo',
      localityCode: '3550308',
      state: 'SP',
      postalCode: '01310-200',
    });
    const [claimed] = await db.app.transaction((manager) => manager.query(`SELECT * FROM public.pending_registration_claim($1)`, [id]));
    expect(claimed).toMatchObject({
      address: 'Avenida Paulista',
      address_number: '1578',
      address_complement: 'Andar 4',
      address_district: 'Bela Vista',
      city: 'São Paulo',
      locality_code: '3550308',
      state: 'SP',
      postal_code: '01310-200',
      country_code: 'BR',
    });
  });

  it('records the checkout of a signup awaiting payment, and of no other', async () => {
    const id = await open('pago');
    await db.app.query(`SELECT public.pending_registration_attach_checkout($1, 'cs_test_1')`, [id]);
    expect(await stored(id)).toMatchObject({ stripe_session_id: 'cs_test_1' });

    await db.app.query(`SELECT public.pending_registration_complete($1, $2)`, [id, company]);
    expect(await db.app.query(`SELECT public.pending_registration_attach_checkout($1, 'cs_test_2')`, [id]).then(() => 'attached', failure)).toBe(
      `P0002: pending_registration_attach_checkout found no registration ${id} awaiting payment`,
    );
    expect(await stored(id)).toMatchObject({ stripe_session_id: 'cs_test_1' });
  });

  it('holds a claimed signup until its transaction ends, so a second completion finds the company of the first', async () => {
    const id = await open('carrera');
    const second: DataSource = db.app;
    // The first completion claims the signup and, before it commits, a second one tries: it waits.
    const firstRunner = db.app.createQueryRunner();
    await firstRunner.connect();
    try {
      await firstRunner.startTransaction();
      const [claimed] = await firstRunner.query(`SELECT * FROM public.pending_registration_claim($1)`, [id]);
      expect(claimed).toMatchObject({ id, email: address('carrera'), first_name: 'Ana', status: 'pending', organization_id: null });

      const waited = await second
        .transaction(async (manager) => {
          await manager.query(`SET LOCAL lock_timeout = '300ms'`);
          return manager.query(`SELECT * FROM public.pending_registration_claim($1)`, [id]);
        })
        .then(() => 'claimed', (error: { code?: string }) => error.code);
      expect(waited).toBe('55P03');

      await firstRunner.query(`SELECT public.pending_registration_complete($1, $2)`, [id, company]);
      await firstRunner.commitTransaction();
    } finally {
      await firstRunner.release();
    }
    // Once the first commits, the second sees what it made.
    const [afterwards] = await second.transaction((manager) => manager.query(`SELECT * FROM public.pending_registration_claim($1)`, [id]));
    expect(afterwards).toMatchObject({ status: 'completed', organization_id: company });
    // And completing it again is refused: a signup produces one company.
    expect(await db.app.query(`SELECT public.pending_registration_complete($1, $2)`, [id, company]).then(() => 'completed', failure)).toBe(
      `P0002: pending_registration_complete found no registration ${id} awaiting payment`,
    );
    expect(await db.app.query(`SELECT * FROM public.pending_registration_claim($1)`, [randomUUID()])).toEqual([]);
  });

  it('says what a failure leaves to undo, and records it only for a signup awaiting payment', async () => {
    const fail = async (id: string, subscription: string | null) =>
      (await db.app.query(`SELECT * FROM public.pending_registration_fail($1, $2, $3)`, [id, 'x'.repeat(600), subscription]))[0];

    const awaiting = await open('fallo');
    expect(await fail(awaiting, 'sub_qa_fallo')).toEqual({ outcome: 'recorded', email: address('fallo'), first_name: 'Ana' });
    expect(await stored(awaiting)).toMatchObject({ status: 'failed', failure_reason: 'x'.repeat(500), orphaned_subscription_id: 'sub_qa_fallo' });
    // Recorded, and undone, once.
    expect(await fail(awaiting, 'sub_qa_fallo')).toEqual({ outcome: 'already_failed', email: null, first_name: null });

    // The one that lost the race: the signup was completed by the other.
    const completed = await open('ganada');
    await db.app.query(`SELECT public.pending_registration_complete($1, $2)`, [completed, company]);
    expect(await fail(completed, 'sub_qa_ganada')).toEqual({ outcome: 'settled', email: null, first_name: null });
    expect(await stored(completed)).toMatchObject({ status: 'completed', organization_id: company, orphaned_subscription_id: null });

    // Gone: a charge with nothing behind it, unless a company holds its subscription.
    expect(await fail(randomUUID(), 'sub_qa_huerfana')).toEqual({ outcome: 'absent', email: null, first_name: null });
    expect(await fail(randomUUID(), null)).toEqual({ outcome: 'absent', email: null, first_name: null });
    const [{ id: subscriber }] = await db.admin.query(`INSERT INTO control_plane.subscriber_organizations (name) VALUES ($1) RETURNING id`, [
      `Altas ${stamp}`,
    ]);
    try {
      await db.admin.query(
        `INSERT INTO control_plane.subscriptions (subscriber_organization_id, product_code, external_subscription_id)
         SELECT $1, code, $2 FROM control_plane.products ORDER BY code LIMIT 1`,
        [subscriber, `sub_qa_${stamp}`],
      );
      expect(await fail(randomUUID(), `sub_qa_${stamp}`)).toEqual({ outcome: 'settled', email: null, first_name: null });
    } finally {
      await db.admin.query(`DELETE FROM control_plane.subscriber_organizations WHERE id = $1`, [subscriber]);
    }
  });

  it('removes what no longer serves a purpose, keeps what somebody paid for, and counts it', async () => {
    const expired = await open('caducada');
    const fresh = await open('vigente');
    const settledLongAgo = await open('antigua');
    const settledToday = await open('reciente');
    const failed = await open('cobrada');
    await db.app.query(`SELECT public.pending_registration_complete($1, $2)`, [settledLongAgo, company]);
    await db.app.query(`SELECT public.pending_registration_complete($1, $2)`, [settledToday, company]);
    await db.app.query(`SELECT * FROM public.pending_registration_fail($1, 'qa', 'sub_qa_cobrada')`, [failed]);
    await db.admin.query(`UPDATE pending_registrations SET expires_at = now() - interval '1 minute' WHERE id = $1`, [expired]);
    // server-calendar-allow: `created_at` is a wall-clock column the purge compares with localtimestamp; F-46 makes it an instant.
    await db.admin.query(`UPDATE pending_registrations SET created_at = localtimestamp - interval '25 hours' WHERE id = $1`, [settledLongAgo]);
    const [{ n: failedBefore }] = await db.admin.query(`SELECT count(*)::int AS n FROM pending_registrations WHERE status = 'failed'`);

    const [counted] = await db.app.query(`SELECT * FROM public.pending_registrations_purge()`);
    expect(counted.abandoned).toBeGreaterThanOrEqual(1);
    expect(counted.settled).toBeGreaterThanOrEqual(1);
    expect(counted.stranded).toBe(failedBefore);
    const left = await db.admin.query(`SELECT id FROM pending_registrations WHERE id = ANY($1::uuid[])`, [
      [expired, fresh, settledLongAgo, settledToday, failed],
    ]);
    expect(left.map((row: { id: string }) => row.id).sort()).toEqual([fresh, settledToday, failed].sort());
  });

  it("grants the functions' owner what they write and decide on, and nothing else", async () => {
    const grants = await db.admin.query(
      `SELECT table_schema || '.' || table_name AS "table", privilege_type AS privilege, string_agg(column_name, ',' ORDER BY column_name) AS columns
         FROM information_schema.column_privileges
        WHERE grantee = 'virtex_pending_registrations'
        GROUP BY 1, 2 ORDER BY 1, 2`,
    );
    const columns = (table: string, privilege: string) =>
      grants.find((row: { table: string; privilege: string }) => row.table === table && row.privilege === privilege)?.columns.split(',');
    expect(columns('public.pending_registrations', 'UPDATE')).toEqual([
      'failure_reason',
      'organization_id',
      'orphaned_subscription_id',
      'status',
      'stripe_session_id',
    ]);
    expect(columns('public.pending_registrations', 'INSERT')).not.toEqual(expect.arrayContaining(['id']));
    expect(columns('public.pending_registrations', 'INSERT')).not.toEqual(expect.arrayContaining(['status']));
    expect(columns('public.pending_registrations', 'INSERT')).not.toEqual(expect.arrayContaining(['organization_id']));
    expect(columns('control_plane.subscriptions', 'SELECT')).toEqual(['external_subscription_id']);
    expect(grants.map((row: { table: string }) => row.table).filter((table: string, i: number, all: string[]) => all.indexOf(table) === i)).toEqual([
      'control_plane.subscriptions',
      'public.pending_registrations',
    ]);
    const [{ table_level: tableLevel }] = await db.admin.query(
      `SELECT string_agg(privilege_type, ',' ORDER BY privilege_type) AS table_level
         FROM information_schema.role_table_grants WHERE grantee = 'virtex_pending_registrations'`,
    );
    expect(tableLevel).toBe('DELETE,SELECT');
    const [role] = await db.admin.query(`SELECT rolcanlogin, rolbypassrls FROM pg_roles WHERE rolname = 'virtex_pending_registrations'`);
    expect(role).toEqual({ rolcanlogin: false, rolbypassrls: false });
  });
});
