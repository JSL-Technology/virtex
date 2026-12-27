import { DataSource } from 'typeorm';
import { JwtService } from '@nestjs/jwt';
import { Role } from '../../roles/entities/role.entity';
import { User, UserStatus } from '../../users/entities/user.entity/user.entity';
import { UserSecurity } from '../../users/entities/user-security.entity';
import { RefreshToken } from '../entities/refresh-token.entity';
import { KeyManagementService } from './key-management.service';
import { TokenService } from './token.service';
import { SessionService } from './session.service';
import { AuthConfig } from '../auth.config';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';

/**
 * "Remember me", and what happens when a session is left alone — against Postgres, because both
 * are decided by what `refresh_tokens` records and what a rotation reads back.
 *
 * The complaint this pins down: the interface signed a person out after fifteen idle minutes, and
 * a reload put them straight back in. Three things made that possible, and each has a test here:
 *
 *  - the sign-out needed a valid access token, which had just expired, so it ended nothing;
 *  - the server gave every session a fourteen-day idle window, remembered or not;
 *  - "remember me" was re-inferred from a row's lifetime instead of being recorded.
 */
describeWithDb('remembered and ordinary sessions', () => {
  jest.setTimeout(120_000);

  const REFRESH_SECRET = 'session-kinds-spec-refresh-secret-kinds-spec';
  // AUDIT-005: everything, fixtures included, as the application role (RLS on). Organizations and
  // identities are global; the company's role and its assignments are written as the company, the
  // way signup writes them (RoleRowSecurity1790201100000, UserRoleRowSecurity1790201200000).
  let db: AppRoleHarness;
  let ds: DataSource;
  let tokens: TokenService;
  let sessions: SessionService;
  let keys: KeyManagementService;
  let org: { id: string };
  let operator: User;
  let target: User;

  const unique = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  /** A person's principal as the real loader reads it: as them (`UsersService.findUserByIdForAuth`). */
  const principalOf = (id: string) =>
    db.asPerson(id, async (m) => (await m.getRepository(User).findOne({ where: { id }, relations: ['roles', 'security'] })) ?? null);

  beforeAll(async () => {
    db = await openAppRoleHarness();
    ({ app: ds } = db);

    keys = new KeyManagementService({ get: () => undefined } as never);
    keys.onModuleInit();

    org = { id: await createTestOrganization(db.admin, 'KIND') };
    const role = await db.asTenant(org.id, (m) =>
      m.getRepository(Role).save({ name: `Viewer ${unique()}`, permissions: ['invoices:view'], organizationId: org.id } as Role),
    );
    const mk = (name: string) =>
      db.asTenant(org.id, (m) => m.getRepository(User).save({
        firstName: name, lastName: 'X', email: `${name}-${unique()}@example.test`,
        organizationId: org.id, status: UserStatus.ACTIVE, roles: [role],
        // Their credentials row is the database's to create with them (`users_open_credential`).
      } as unknown as User));
    operator = await mk('operator');
    target = await mk('target');

    // Read as the real loader reads it: in the person's unit of work, where their roles are theirs
    // (`UsersService.findUserByIdForAuth`).
    const usersService = {
      findUserByIdForAuth: principalOf,
    };
    const securityAnalysis = {
      resetLoginAttempts: jest.fn(),
      parseUserAgent: () => ({ browser: 'Chrome', os: 'Linux', deviceType: 'desktop' }),
    };
    // The service's repository, as production injects it: it answers on the unit of work in play,
    // which for a session is its person's.
    const refreshRepo = db.uow.getRepository(RefreshToken);
    const jwtService = new JwtService({});
    const config = { getOrThrow: () => REFRESH_SECRET, get: () => undefined };

    tokens = new TokenService(
      jwtService,
      config as never,
      refreshRepo,
      { clearUserSession: jest.fn() } as never,
      usersService as never,
      {} as never,
      { getLocation: () => null } as never,
      keys,
      {} as never,
      { encrypt: (v: string) => `enc:${v}` } as never,
      securityAnalysis as never,
      db.uow,
    );
    sessions = new SessionService(
      usersService as never,
      refreshRepo,
      ds.getRepository(UserSecurity),
      jwtService,
      config as never,
      { clearUserSession: jest.fn() } as never,
      securityAnalysis as never,
      tokens,
      { emit: jest.fn() } as never,
      { getLocation: () => null } as never,
      { encrypt: (v: string) => `enc:${v}` } as never,
      { isRevoked: async () => false, revoke: jest.fn() } as never,
      keys,
      // Revocation is its own service (ARQ-01); these tests only see that it is announced.
      { announce: jest.fn(), terminateAllSessions: jest.fn() } as never,
      db.uow,
    );
  });

  afterAll(async () => {
    // Every company the suite created, then the data source once: none was ever deleted (F-31).
    await deleteTestOrganizations(db?.admin, org?.id);
    await db?.close();
  });


  async function signIn(rememberMe: boolean) {
    const full = (await principalOf(operator.id))!;
    return tokens.generateAuthResponse(full, {}, undefined, undefined, rememberMe);
  }

  /** Move a whole family back in time: when it was opened, and when it was last used. */
  async function age(sessionId: string, opts: { openedAgoMs?: number; idleForMs?: number }) {
    if (opts.openedAgoMs !== undefined) {
      await db.admin.query(
        `UPDATE refresh_tokens SET created_at = now() - ($2 || ' milliseconds')::interval WHERE session_id = $1`,
        [sessionId, String(opts.openedAgoMs)],
      );
    }
    if (opts.idleForMs !== undefined) {
      await db.admin.query(
        `UPDATE refresh_tokens SET last_active_at = now() - ($2 || ' milliseconds')::interval WHERE session_id = $1`,
        [sessionId, String(opts.idleForMs)],
      );
    }
  }

  const minutes = (n: number) => n * 60 * 1000;
  const hours = (n: number) => minutes(n * 60);

  it('records "remember me" when the session begins and keeps it across rotations', async () => {
    const start = await signIn(true);
    expect(start.rememberMe).toBe(true);

    const first = await sessions.refreshAccessToken(start.refreshToken);
    const second = await sessions.refreshAccessToken(first.refreshToken);
    expect(first.rememberMe).toBe(true);
    expect(second.rememberMe).toBe(true);

    const rows = await db.admin.getRepository(RefreshToken).find({ where: { sessionId: start.sessionId } });
    expect(rows.length).toBe(3);
    expect(rows.every((row) => row.rememberMe)).toBe(true);
  });

  it('an ordinary session stays ordinary across rotations', async () => {
    const start = await signIn(false);
    const rotated = await sessions.refreshAccessToken(start.refreshToken);
    expect(rotated.rememberMe).toBe(false);
    await expect(sessions.isRememberedSession(start.sessionId)).resolves.toBe(false);
  });

  it('ends an ordinary session left unused past its idle window', async () => {
    const start = await signIn(false);
    await age(start.sessionId, { idleForMs: AuthConfig.SESSION_IDLE_TIMEOUT_STANDARD + minutes(1) });

    await expect(sessions.refreshAccessToken(start.refreshToken)).rejects.toThrow();
    const rows = await db.admin.getRepository(RefreshToken).find({ where: { sessionId: start.sessionId } });
    expect(rows.every((row) => row.isRevoked)).toBe(true);
  });

  it('keeps a remembered session through the same idle time', async () => {
    const start = await signIn(true);
    await age(start.sessionId, { idleForMs: AuthConfig.SESSION_IDLE_TIMEOUT_STANDARD + minutes(1) });

    await expect(sessions.refreshAccessToken(start.refreshToken)).resolves.toMatchObject({ rememberMe: true });
  });

  it('ends an ordinary session after a working day, however active', async () => {
    const start = await signIn(false);
    await age(start.sessionId, { openedAgoMs: AuthConfig.SESSION_ABSOLUTE_MAX_STANDARD + minutes(1), idleForMs: 0 });

    await expect(sessions.refreshAccessToken(start.refreshToken)).rejects.toThrow();
  });

  it('lets a remembered session run past a working day', async () => {
    const start = await signIn(true);
    await age(start.sessionId, { openedAgoMs: hours(13), idleForMs: 0 });

    await expect(sessions.refreshAccessToken(start.refreshToken)).resolves.toBeDefined();
  });

  describe('signing out with the refresh token alone', () => {
    it('ends the whole family, so the next refresh — a reload — cannot bring it back', async () => {
      const start = await signIn(false);
      const rotated = await sessions.refreshAccessToken(start.refreshToken);

      // No access token is involved at all: this is the inactivity sign-out after it expired.
      await sessions.endSessionByRefreshToken(rotated.refreshToken);

      const rows = await db.admin.getRepository(RefreshToken).find({ where: { sessionId: start.sessionId } });
      expect(rows.every((row) => row.isRevoked)).toBe(true);
      await expect(sessions.refreshAccessToken(rotated.refreshToken)).rejects.toThrow();
    });

    it('does nothing, quietly, for a token that does not verify', async () => {
      const start = await signIn(false);

      await expect(sessions.endSessionByRefreshToken('not-a-token')).resolves.toBeUndefined();
      await expect(sessions.endSessionByRefreshToken(undefined)).resolves.toBeUndefined();

      const forged = new JwtService({}).sign(
        { id: operator.id, jti: start.refreshTokenId, sessionId: start.sessionId },
        { secret: 'some-other-secret-entirely-some-other', issuer: 'virtex-api', audience: 'virtex-web' },
      );
      await sessions.endSessionByRefreshToken(forged);

      const rows = await db.admin.getRepository(RefreshToken).find({ where: { sessionId: start.sessionId } });
      expect(rows.some((row) => !row.isRevoked)).toBe(true);
    });
  });
});
