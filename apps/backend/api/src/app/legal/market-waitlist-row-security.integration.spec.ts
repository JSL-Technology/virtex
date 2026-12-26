import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { LegalService } from './legal.service';
import { AppRoleHarness, createTestOrganization, deleteTestOrganizations, describeWithDb, openAppRoleHarness } from '../common/database/testing/integration-db';

/**
 * `market_waitlist` under its own policy, reached only through `market_waitlist_join`, as the
 * application's role (AUDIT-008, 5e-8). `MarketWaitlistRowSecurity1790202000000`.
 *
 * The application writes the list and never reads it. Before, `virtex_app` held SELECT, UPDATE and
 * DELETE on it with no policy: any request, or a connection acting for nobody, read every visitor's
 * address, rewrote it or deleted the list.
 */
describeWithDb('market_waitlist row-level security', () => {
  jest.setTimeout(120_000);
  let db: AppRoleHarness;
  let company: string;
  let person: string;
  const stamp = randomUUID().slice(0, 8);
  const address = (name: string) => `qa-waitlist-${name}-${stamp}@virtex.test`;
  const refused = (error: { code?: string; message?: string }) => (error.code === '42501' ? 'refused' : `${error.code}: ${error.message}`);

  /** What the database holds, read as the administrator (RLS does not apply to it). */
  const stored = async (email: string) =>
    db.admin.query(`SELECT email, country_code, language, ip_address, created_at, updated_at FROM market_waitlist WHERE email = $1 ORDER BY country_code`, [email]);

  beforeAll(async () => {
    db = await openAppRoleHarness();
    company = await createTestOrganization(db.admin, 'Lista de espera');
    [{ id: person }] = await db.admin.query(
      `INSERT INTO users ("firstName", "lastName", email, organization_id) VALUES ('Lista', 'QA', $1, $2) RETURNING id`,
      [address('persona'), company],
    );
  });

  afterAll(async () => {
    if (db) {
      await db.admin.query(`DELETE FROM market_waitlist WHERE email LIKE $1`, [`%-${stamp}@virtex.test`]);
      await db.admin.query(`DELETE FROM users WHERE id = $1`, [person]);
      await deleteTestOrganizations(db.admin, company);
    }
    await db?.close();
  });

  it('gives the application no way to the list but its function', async () => {
    await db.admin.query(`INSERT INTO market_waitlist (email, country_code) VALUES ($1, 'PT')`, [address('visitante')]);
    const reach = async (m: { query: (sql: string, p?: unknown[]) => Promise<unknown> }) => ({
      read: await m.query(`SELECT count(*)::int AS n FROM market_waitlist`).then((rows) => (rows as Array<{ n: number }>)[0].n, refused),
      rewritten: await m
        .query(`UPDATE market_waitlist SET ip_address = 'x' WHERE email = $1`, [address('visitante')])
        .then((result) => (result as [unknown, number])[1], refused),
      removed: await m.query(`DELETE FROM market_waitlist WHERE email = $1`, [address('visitante')]).then(() => 'removed', refused),
      written: await m
        .query(`INSERT INTO market_waitlist (email, country_code) VALUES ($1, 'PT')`, [address('intruso')])
        .then(() => 'written', refused),
    });
    // The application holds no privilege on the table at all (RetirePreviousVersionSessions
    // 1790202200000): every statement is refused by its grants, before any policy is asked.
    const nothing = { read: 'refused', rewritten: 'refused', removed: 'refused', written: 'refused' };
    for (const outcome of [
      await reach(db.app),
      await db.asTenant(company, reach),
      await db.asPerson(person, reach),
      await db.asRequest(company, person, reach),
    ]) {
      expect(outcome).toEqual(nothing);
    }
    // The visitor is still there, as they asked.
    expect(await stored(address('visitante'))).toEqual([expect.objectContaining({ ip_address: null })]);
    expect(await stored(address('intruso'))).toEqual([]);
  });

  it('records a visitor once per country, and refreshes what they asked with when they ask again', async () => {
    const email = address('ana');
    await db.app.query(`SELECT public.market_waitlist_join($1, 'FR', 'fr', '203.0.113.7')`, [email]);
    const [first] = await stored(email);
    await db.app.query(`SELECT public.market_waitlist_join($1, 'FR', 'es', '203.0.113.8')`, [email]);
    await db.app.query(`SELECT public.market_waitlist_join($1, 'IT', NULL, NULL)`, [email]);

    const rows = await stored(email);
    expect(rows.map(({ country_code, language, ip_address }: Record<string, unknown>) => ({ country_code, language, ip_address }))).toEqual([
      { country_code: 'FR', language: 'es', ip_address: '203.0.113.8' },
      { country_code: 'IT', language: null, ip_address: null },
    ]);
    expect(rows[0].created_at.getTime()).toBe(first.created_at.getTime());
    expect(rows[0].updated_at.getTime()).toBeGreaterThanOrEqual(first.updated_at.getTime());
  });

  it('refuses what is not a visitor, a country or a language, and keeps only 64 characters of where they asked from', async () => {
    const join = (email: string | null, country: string | null, language: string | null) =>
      db.app.query(`SELECT public.market_waitlist_join($1, $2, $3, NULL)`, [email, country, language]).then(
        () => 'joined',
        (error: { code?: string; message?: string }) => `${error.code}: ${error.message}`,
      );
    expect(await join(null, 'FR', null)).toMatch(/^22023: market_waitlist_join needs the address of the visitor/);
    expect(await join('sin-arroba', 'FR', null)).toMatch(/^22023: .*address of the visitor/);
    expect(await join(`${'a'.repeat(250)}@x.es`, 'FR', null)).toMatch(/^22023: .*address of the visitor/);
    expect(await join(address('beto'), 'fr', null)).toMatch(/^22023: .*two capital letters/);
    expect(await join(address('beto'), 'FRA', null)).toMatch(/^22023: .*two capital letters/);
    expect(await join(address('beto'), 'FR', 'es-ES-x')).toMatch(/^22023: .*five characters at most/);
    expect(await stored(address('beto'))).toEqual([]);

    await db.app.query(`SELECT public.market_waitlist_join($1, 'DE', NULL, $2)`, [address('carla'), 'f'.repeat(80)]);
    expect((await stored(address('carla')))[0].ip_address).toBe('f'.repeat(64));
  });

  it('is what the public endpoint uses: the service joins the list through the function', async () => {
    const legal = new LegalService(undefined as never, db.uow);
    await legal.joinWaitlist({ email: address('dora'), countryCode: 'mx', language: 'es-MX' }, '198.51.100.4');
    expect(await stored(address('dora'))).toEqual([
      expect.objectContaining({ country_code: 'MX', language: 'es', ip_address: '198.51.100.4' }),
    ]);
  });

  it("grants the function's owner the columns it writes and decides on, and nothing else", async () => {
    const [grants] = await db.admin.query(`
      SELECT has_column_privilege('virtex_market_waitlist', 'market_waitlist', 'email', 'INSERT') AS inserts_email,
             has_column_privilege('virtex_market_waitlist', 'market_waitlist', 'email', 'SELECT') AS reads_email,
             has_column_privilege('virtex_market_waitlist', 'market_waitlist', 'ip_address', 'SELECT') AS reads_ip,
             has_column_privilege('virtex_market_waitlist', 'market_waitlist', 'language', 'UPDATE') AS refreshes_language,
             has_column_privilege('virtex_market_waitlist', 'market_waitlist', 'email', 'UPDATE') AS rewrites_email,
             has_table_privilege('virtex_market_waitlist', 'market_waitlist', 'DELETE') AS deletes,
             has_table_privilege('virtex_app', 'market_waitlist', 'DELETE') AS app_deletes,
             has_table_privilege('virtex_app', 'market_waitlist', 'TRUNCATE') AS app_truncates,
             (SELECT rolcanlogin OR rolbypassrls FROM pg_roles WHERE rolname = 'virtex_market_waitlist') AS escapes,
             (SELECT relforcerowsecurity FROM pg_class WHERE oid = 'public.market_waitlist'::regclass) AS forced
    `);
    expect(grants).toEqual({
      inserts_email: true,
      reads_email: true,
      reads_ip: false,
      refreshes_language: true,
      rewrites_email: false,
      deletes: false,
      app_deletes: false,
      app_truncates: false,
      escapes: false,
      forced: true,
    });
  });
});
