import { DataSource } from 'typeorm';
import { JwtService } from '@nestjs/jwt';
import * as jwt from 'jsonwebtoken';
import { Role } from '../../roles/entities/role.entity';
import { User, UserStatus } from '../../users/entities/user.entity/user.entity';
import { UserSecurity } from '../../users/entities/user-security.entity';
import { RefreshToken } from '../entities/refresh-token.entity';
import { KeyManagementService } from './key-management.service';
import { TokenService } from './token.service';
import { SessionService } from './session.service';
import { JwtPayload } from '../interfaces/jwt-payload.interface';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';

/**
 * S-4: an impersonated session used to stop being one at its first rotation. The refresh path
 * rebuilt the token's claims from scratch — `isImpersonating` and `originalUserId` were not among
 * them — so after fifteen minutes the operator held an ordinary session of the target: renewable
 * for a month, pinned to nothing, absent from the audit trail as an impersonation.
 *
 * Proven against Postgres with the real TokenService and SessionService, because the facts now
 * live in `refresh_tokens` and the point is what the rotation reads back from there.
 */
describeWithDb('impersonation survives token rotation', () => {
  jest.setTimeout(120_000);

  const REFRESH_SECRET = 'rotation-spec-refresh-secret-rotation-spec';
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

    org = { id: await createTestOrganization(db.admin, 'ROT') };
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

  const claimsOf = (accessToken: string) => jwt.decode(accessToken) as JwtPayload;

  async function impersonate() {
    const full = (await principalOf(target.id))!;
    return tokens.generateAuthResponse(full, {
      isImpersonating: true,
      originalUserId: operator.id,
      organizationId: org.id,
    });
  }

  it('keeps the impersonation marker, the operator and the pinned tenant across two rotations', async () => {
    const start = await impersonate();
    expect(claimsOf(start.accessToken)).toMatchObject({ isImpersonating: true, originalUserId: operator.id });

    const first = await sessions.refreshAccessToken(start.refreshToken);
    const second = await sessions.refreshAccessToken(first.refreshToken);

    for (const rotated of [first, second]) {
      expect(claimsOf(rotated.accessToken)).toMatchObject({
        id: target.id,
        isImpersonating: true,
        originalUserId: operator.id,
        organizationId: org.id,
      });
    }
  });

  it('never extends the window: every row of the family expires with the first one', async () => {
    const start = await impersonate();
    const first = await sessions.refreshAccessToken(start.refreshToken);
    await sessions.refreshAccessToken(first.refreshToken);

    const rows = await db.admin.getRepository(RefreshToken).find({
      where: { sessionId: start.sessionId },
      order: { createdAt: 'ASC' },
    });
    expect(rows.length).toBe(3);
    const openedAt = rows[0].createdAt.getTime();
    for (const row of rows) {
      expect(row.impersonatorId).toBe(operator.id);
      expect(row.impersonationOrganizationId).toBe(org.id);
      // Thirty minutes from when the impersonation BEGAN, give or take the clock of the insert.
      expect(row.expiresAt.getTime()).toBeLessThanOrEqual(openedAt + 30 * 60_000 + 5_000);
    }
  });

  it('a normal session cannot be turned into an impersonation by a rotation', async () => {
    const full = (await principalOf(target.id))!;
    const start = await tokens.generateAuthResponse(full);
    const rotated = await sessions.refreshAccessToken(start.refreshToken);
    expect(claimsOf(rotated.accessToken).isImpersonating).toBeUndefined();
    expect(claimsOf(rotated.accessToken).originalUserId).toBeUndefined();
  });

  it('ends the impersonated session at rotation once its operator is blocked', async () => {
    const start = await impersonate();
    // Blocked as a fixture: whoever blocks them is not what is in question. The application's role
    // acting for nobody changes nobody's row (`UserRowSecurity1790201900000`).
    await db.admin.getRepository(User).update({ id: operator.id }, { status: UserStatus.BLOCKED });
    try {
      await expect(sessions.refreshAccessToken(start.refreshToken)).rejects.toThrow();
      const live = await db.admin.getRepository(RefreshToken).count({
        where: { sessionId: start.sessionId, isRevoked: false },
      });
      expect(live).toBe(0);
    } finally {
      await db.admin.getRepository(User).update({ id: operator.id }, { status: UserStatus.ACTIVE });
    }
  });
});
