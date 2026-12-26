import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { CryptoUtil } from '../../shared/utils/crypto.util';
import { SessionRegistryService } from './session-registry.service';
import { SessionRevocationService } from './session-revocation.service';
import { SessionService } from './session.service';
import { TokenService } from './token.service';
import { RefreshToken } from '../entities/refresh-token.entity';
import { User } from '../../users/entities/user.entity/user.entity';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';

/**
 * `refresh_tokens` under its own policies (AUDIT-008, 5e), as the application's role.
 * `RefreshTokenRowSecurity1790201500000`.
 *
 * Before, the table had no policy: a request of any company could list every person's sessions
 * and where they came from, end them, or mark a revoked one live again.
 */
describeWithDb('refresh_tokens row-level security', () => {
  jest.setTimeout(120_000);
  let db: AppRoleHarness;
  let home: string;
  let other: string;
  let stranger: string;
  let alice: string;
  let bob: string;
  const stamp = randomUUID().slice(0, 8);
  /**
   * The refusal asked for, and no other: a missing grant is also 42501, and must not pass for the
   * function's own refusal.
   */
  const refusedWith = (code: string, saying?: RegExp) => (error: { code?: string; message?: string }) =>
    error.code === code && (!saying || saying.test(error.message ?? '')) ? 'refused' : String(error);

  const person = async (name: string, organization: string) => {
    const [{ id }] = await db.admin.query(
      `INSERT INTO users ("firstName", "lastName", email, organization_id) VALUES ($1, 'QA', $2, $3) RETURNING id`,
      [name, `qa-sessions-${name}-${stamp}@virtex.test`, organization],
    );
    // Their credentials row: the database creates it with them (`users_open_credential`).
    return id as string;
  };

  /** A session row, written as the administrator so each case starts from what it describes. */
  const row = async (
    owner: string,
    family: string,
    opts: { revoked?: boolean; revokedAgo?: string; expiresIn?: string; origin?: string } = {},
  ) => {
    const [{ id }] = await db.admin.query(
      `INSERT INTO refresh_tokens (session_id, user_id, is_revoked, revoked_at, "expiresAt", encrypted_ip)
       VALUES ($1, $2, $3, CASE WHEN $3 THEN now() - $4::interval END, now() + $5::interval, $6) RETURNING id`,
      [family, owner, opts.revoked ?? false, opts.revokedAgo ?? '0 seconds', opts.expiresIn ?? '1 day', opts.origin ?? null],
    );
    return id as string;
  };
  const live = async (family: string) =>
    (await db.admin.query(`SELECT count(*)::int AS n FROM refresh_tokens WHERE session_id = $1 AND NOT is_revoked`, [family]))[0].n;
  /** Every family of `owner` with a row not yet revoked: what ending all their sessions ends. */
  const liveFamilies = async (owner: string) =>
    (
      await db.admin.query(`SELECT DISTINCT session_id FROM refresh_tokens WHERE user_id = $1 AND NOT is_revoked ORDER BY session_id`, [owner])
    ).map((r: { session_id: string }) => r.session_id) as string[];
  const tokenVersion = async (owner: string) =>
    (await db.admin.query(`SELECT token_version FROM user_security WHERE user_id = $1`, [owner]))[0].token_version;

  beforeAll(async () => {
    db = await openAppRoleHarness();
    home = await createTestOrganization(db.admin, 'Sesiones');
    other = await createTestOrganization(db.admin, 'Sesiones B');
    stranger = await createTestOrganization(db.admin, 'Sesiones C');
    alice = await person('alicia', home);
    bob = await person('bernardo', stranger);
    // Alice works for her home company and for another one; Bob for neither. Each one's home
    // membership is the database's to write with them (`users_join_home`).
    await db.admin.query(`INSERT INTO user_organizations (user_id, organization_id) VALUES ($1, $2)`, [alice, other]);
  });

  afterAll(async () => {
    if (db) {
      const people = [alice, bob].filter(Boolean);
      await db.admin.query(`DELETE FROM refresh_tokens WHERE user_id = ANY($1)`, [people]);
      await db.admin.query(`DELETE FROM user_organizations WHERE user_id = ANY($1)`, [people]);
      await db.admin.query(`DELETE FROM user_security WHERE user_id = ANY($1)`, [people]);
      await db.admin.query(`DELETE FROM users WHERE id = ANY($1)`, [people]);
      await deleteTestOrganizations(db.admin, home, other, stranger);
    }
    await db?.close();
  });

  it("shows and changes a person's own sessions, and nobody else's", async () => {
    const mine = randomUUID();
    const his = randomUUID();
    await row(alice, mine);
    await row(bob, his);
    const reach = async (m: { query: (sql: string, p?: unknown[]) => Promise<unknown> }) => ({
      seen: ((await m.query(`SELECT count(*)::int AS n FROM refresh_tokens WHERE session_id = ANY($1)`, [[mine, his]])) as Array<{ n: number }>)[0].n,
      revivedHis: ((await m.query(`UPDATE refresh_tokens SET is_revoked = false WHERE session_id = $1`, [his])) as [unknown, number])[1],
      removedHis: ((await m.query(`DELETE FROM refresh_tokens WHERE session_id = $1`, [his])) as [unknown, number])[1],
      forged: await m
        .query(`INSERT INTO refresh_tokens (session_id, user_id, "expiresAt") VALUES ($1, $2, now() + interval '1 day')`, [randomUUID(), bob])
        .then(() => 'written', refusedWith('42501', /row-level security/)),
    });
    // Alice, alone or in a request of her company: her session and none of Bob's.
    expect(await db.asPerson(alice, reach)).toEqual({ seen: 1, revivedHis: 0, removedHis: 0, forged: 'refused' });
    expect(await db.asRequest(home, alice, reach)).toEqual({ seen: 1, revivedHis: 0, removedHis: 0, forged: 'refused' });
    // A company job, and a connection with no claim at all: nobody's.
    expect(await db.asTenant(home, reach)).toEqual({ seen: 0, revivedHis: 0, removedHis: 0, forged: 'refused' });
    expect(await reach(db.app)).toEqual({ seen: 0, revivedHis: 0, removedHis: 0, forged: 'refused' });
    // Her own: she signs in (writes one) and ends it.
    const opened = randomUUID();
    await db.asPerson(alice, (m) =>
      m.query(`INSERT INTO refresh_tokens (session_id, user_id, "expiresAt") VALUES ($1, $2, now() + interval '1 day')`, [opened, alice]),
    );
    await db.asPerson(alice, (m) => m.query(`UPDATE refresh_tokens SET is_revoked = true WHERE session_id = $1`, [opened]));
    expect(await live(opened)).toBe(0);
  });

  it('answers whether a session is over before anyone is authenticated, and nothing else', async () => {
    const isRevoked = async (session: string | null) =>
      (await db.app.query(`SELECT refresh_session_is_revoked($1) AS revoked`, [session]))[0].revoked as boolean;
    // `session_id` is the family's id, the id of its FIRST row. Every rotation writes a new row and
    // revokes the previous one, so a live session's first row is revoked: the answer is the
    // family's. Reading the row whose id is the session id said "revoked" for every live session.
    const rotated = randomUUID();
    await row(alice, rotated, { revoked: true });
    await row(alice, rotated);
    expect(await isRevoked(rotated)).toBe(false);

    const ended = randomUUID();
    await row(alice, ended, { revoked: true });
    await row(alice, ended, { revoked: true });
    expect(await isRevoked(ended)).toBe(true);

    const lapsed = randomUUID();
    await row(alice, lapsed, { expiresIn: '-1 second' });
    await row(alice, lapsed, { expiresIn: '-1 second' });
    expect(await isRevoked(lapsed)).toBe(true);

    // Purged, or never issued: over. With no id: over.
    expect(await isRevoked(randomUUID())).toBe(true);
    expect(await isRevoked(null)).toBe(true);
  });

  it('falls back on that answer when the cache is down, with no unit of work in play', async () => {
    const failing = { get: async () => Promise.reject(new Error('ECONNREFUSED')), set: async () => undefined, del: async () => undefined };
    const registry = new SessionRegistryService(failing as never, db.uow);
    const alive = randomUUID();
    await row(bob, alive);
    await expect(registry.isRevoked(alive)).resolves.toBe(false);
    await db.admin.query(`UPDATE refresh_tokens SET is_revoked = true WHERE session_id = $1`, [alive]);
    await expect(registry.isRevoked(alive)).resolves.toBe(true);
  });

  it('ends every session of a person for that person and for a company they belong to, and for nobody else', async () => {
    const endAll = (m: { query: (sql: string, p?: unknown[]) => Promise<unknown> }, owner: string) =>
      (m.query(`SELECT refresh_sessions_end_all($1) AS session_id`, [owner]) as Promise<Array<{ session_id: string }>>).then(
        (rows) => rows.map((r) => r.session_id).sort(),
        refusedWith('42501', /ended by that person or by a company they belong to/),
      );
    const first = randomUUID();
    const second = randomUUID();
    await row(alice, first);
    await row(alice, first, { revoked: true });
    await row(alice, second);

    // Bob, alone or in his own company; a job of a company she does not belong to; nobody at all.
    expect(await db.asPerson(bob, (m) => endAll(m, alice))).toBe('refused');
    expect(await db.asRequest(stranger, bob, (m) => endAll(m, alice))).toBe('refused');
    expect(await db.asTenant(stranger, (m) => endAll(m, alice))).toBe('refused');
    expect(await endAll(db.app, alice)).toBe('refused');
    expect(await live(first)).toBe(1);

    const before = await tokenVersion(alice);
    const hers = await liveFamilies(alice);
    expect(hers).toEqual(expect.arrayContaining([first, second]));
    // A company she works for (not only her home one) ends them: removing or blocking a member.
    // Every one of her families, each once, and only hers.
    expect(await db.asTenant(other, (m) => endAll(m, alice))).toEqual(hers);
    expect(await liveFamilies(alice)).toEqual([]);
    expect(await tokenVersion(alice)).toBe(before + 1);

    // And she ends her own, with no company in play (a password reset, "sign out everywhere").
    const third = randomUUID();
    await row(alice, third);
    expect(await db.asPerson(alice, (m) => endAll(m, alice))).toEqual([third]);
    expect(await tokenVersion(alice)).toBe(before + 2);
  });

  it('runs a whole sign-out-everywhere through the service, as the person', async () => {
    const session = randomUUID();
    await row(bob, session);
    const his = await liveFamilies(bob);
    expect(his).toContain(session);
    const registry = { revokeMany: jest.fn() };
    const revocation = new SessionRevocationService(
      db.uow,
      registry as never,
      { clearUserSession: jest.fn() } as never,
      { emit: jest.fn() } as never,
    );
    await expect(revocation.terminateAllSessions(bob)).rejects.toMatchObject({
      code: '42501',
      message: expect.stringContaining('ended by that person'),
    });
    expect(await live(session)).toBe(1);
    await db.asPerson(bob, () => revocation.terminateAllSessions(bob));
    expect(await liveFamilies(bob)).toEqual([]);
    expect([...registry.revokeMany.mock.calls[0][0]].sort()).toEqual(his);
  });

  it('sweeps only what ended before a cut-off that is not in the future', async () => {
    const purge = (cutoff: string, batch: number) =>
      db.app.query(`SELECT refresh_tokens_purge(now() - $1::interval, $2) AS removed`, [cutoff, batch]).then(
        (rows: Array<{ removed: number }>) => rows[0].removed,
        refusedWith('22023', /refresh_tokens_purge sweeps/),
      );
    expect(await purge('-1 minute', 10)).toBe('refused');
    expect(await purge('1 minute', 0)).toBe('refused');
    expect(await purge('1 minute', 10_001)).toBe('refused');

    const lapsed = randomUUID();
    const revokedLongAgo = randomUUID();
    const revokedJustNow = randomUUID();
    const alive = randomUUID();
    await row(bob, lapsed, { expiresIn: '-40 days' });
    await row(alice, revokedLongAgo, { revoked: true, revokedAgo: '40 days' });
    await row(alice, revokedJustNow, { revoked: true, revokedAgo: '1 hour' });
    await row(bob, alive);
    const families = [lapsed, revokedLongAgo, revokedJustNow, alive];
    // One row at a time, as the sweep does in batches, until nothing is left to remove.
    const sweepOne = async () => Number(await purge('30 days', 1));
    let removed = 0;
    for (let n = await sweepOne(); n > 0; n = await sweepOne()) removed += n;
    expect(removed).toBeGreaterThanOrEqual(2);
    const left = await db.admin.query(`SELECT session_id FROM refresh_tokens WHERE session_id = ANY($1)`, [families]);
    expect(left.map((r: { session_id: string }) => r.session_id).sort()).toEqual([revokedJustNow, alive].sort());
  });

  it("runs the nightly sweep on the database's clock, whatever the server's time zone", async () => {
    // F-03: the cut-off was the local calendar date fed into Date.UTC, a day off depending on where
    // the process ran. Now the database computes it, with the clock the rows are compared on.
    const unused = {} as never;
    const sessions = new SessionService(
      unused, unused, unused, unused, unused, unused, unused, unused, unused, unused, unused, unused, unused, unused,
      db.uow,
    );
    const lapsed = randomUUID();
    const revokedLongAgo = randomUUID();
    const revokedToday = randomUUID();
    const alive = randomUUID();
    await row(bob, lapsed, { expiresIn: '-31 days' });
    await row(alice, revokedLongAgo, { revoked: true, revokedAgo: '31 days' });
    await row(alice, revokedToday, { revoked: true, revokedAgo: '2 hours' });
    await row(bob, alive);
    await sessions.handleTokenCleanup();
    const left = await db.admin.query(`SELECT session_id FROM refresh_tokens WHERE session_id = ANY($1)`, [
      [lapsed, revokedLongAgo, revokedToday, alive],
    ]);
    expect(left.map((r: { session_id: string }) => r.session_id).sort()).toEqual([revokedToday, alive].sort());
  });

  it('refuses a rotation whose family is not there, instead of opening an ordinary session', async () => {
    // F-04: a missing family used to default to "not an impersonation, opened now, not remembered".
    const unused = {} as never;
    const tokens = new TokenService(
      unused, unused, db.uow.getRepository(RefreshToken), unused, unused, unused, unused, unused, unused, unused, unused,
      db.uow,
    );
    const gone = randomUUID();
    await expect(
      tokens.generateAuthResponse({ id: bob } as User, {}, undefined, undefined, false, { sessionId: gone }),
    ).rejects.toMatchObject({ response: expect.objectContaining({ message: 'AUTH_SESSION_EXPIRED' }) });
    expect(await db.admin.query(`SELECT count(*)::int AS n FROM refresh_tokens WHERE session_id = $1`, [gone])).toEqual([{ n: 0 }]);
    // The same family is found as its person: a rotation run where it cannot see it is what the
    // default hid.
    const hers = randomUUID();
    await row(alice, hers);
    await expect(
      tokens.generateAuthResponse({ id: bob } as User, {}, undefined, undefined, false, { sessionId: hers }),
    ).rejects.toMatchObject({ response: expect.objectContaining({ message: 'AUTH_SESSION_EXPIRED' }) });
  });

  it("tells where a session came from to the account's home company only", async () => {
    const session = randomUUID();
    // Sealed by the cipher itself: the column admits nothing else (its CHECK).
    const sealed = new CryptoUtil(new ConfigService()).encrypt('203.0.113.7');
    await row(alice, session, { origin: sealed });
    const origin = (m: { query: (sql: string, p?: unknown[]) => Promise<unknown> }) =>
      (m.query(`SELECT owner_id, encrypted_origin FROM refresh_session_origin($1)`, [session]) as Promise<unknown[]>).then(
        (rows) => rows,
        refusedWith('42501', /none is claimed/),
      );
    expect(await db.asTenant(home, origin)).toEqual([{ owner_id: alice, encrypted_origin: sealed }]);
    // A company she also works for is not where the account lives.
    expect(await db.asTenant(other, origin)).toEqual([]);
    expect(await db.asRequest(stranger, bob, origin)).toEqual([]);
    // With no company claimed there is no one to answer to.
    expect(await db.asPerson(alice, origin)).toBe('refused');
    expect(await origin(db.app)).toBe('refused');
  });

  it("lets the functions' owner nothing but what they need", async () => {
    const [owner] = await db.admin.query(
      `SELECT rolcanlogin, rolbypassrls, rolsuper FROM pg_roles WHERE rolname = 'virtex_session_registry'`,
    );
    expect(owner).toEqual({ rolcanlogin: false, rolbypassrls: false, rolsuper: false });
    const grants = await db.admin.query(
      `SELECT table_name, privilege_type, string_agg(column_name, ',' ORDER BY column_name) AS columns
         FROM information_schema.column_privileges
        WHERE grantee = 'virtex_session_registry'
        GROUP BY table_name, privilege_type ORDER BY table_name, privilege_type`,
    );
    expect(grants).toEqual([
      {
        table_name: 'refresh_tokens',
        privilege_type: 'SELECT',
        columns: 'created_at,encrypted_ip,expiresAt,id,is_revoked,last_active_at,revoked_at,session_id,user_id',
      },
      { table_name: 'refresh_tokens', privilege_type: 'UPDATE', columns: 'is_revoked,revoked_at' },
      { table_name: 'user_organizations', privilege_type: 'SELECT', columns: 'organization_id,user_id' },
      { table_name: 'user_security', privilege_type: 'SELECT', columns: 'token_version,user_id' },
      { table_name: 'user_security', privilege_type: 'UPDATE', columns: 'token_version' },
      { table_name: 'users', privilege_type: 'SELECT', columns: 'id,organization_id' },
    ]);
    const tables = await db.admin.query(
      `SELECT table_name, privilege_type FROM information_schema.table_privileges
        WHERE grantee = 'virtex_session_registry' ORDER BY table_name, privilege_type`,
    );
    expect(tables).toEqual([{ table_name: 'refresh_tokens', privilege_type: 'DELETE' }]);
  });
});
