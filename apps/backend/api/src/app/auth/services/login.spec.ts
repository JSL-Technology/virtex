import { Test, TestingModule } from '@nestjs/testing';
import { ActiveCompanyResolver } from '../../shared/tenancy/active-company';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { UnauthorizedException } from '@nestjs/common';
import { AuthService } from '../auth.service';
import { UsersService } from '../../users/users.service';
import { SessionService } from './session.service';
import { SecurityAnalysisService } from './security-analysis.service';
import { TokenService } from './token.service';
import { MfaOrchestratorService } from './mfa-orchestrator.service';
import { TwoFactorAuthService } from './two-factor-auth.service';
import { PasswordService } from './password.service';
import { EnterpriseSsoService } from './enterprise-sso.service';
import { OidcProviderService } from './oidc-provider.service';
import { AtomicCacheService } from '../../cache/atomic-cache.service';
import { MfaPolicyPort } from '../ports/mfa-policy.port';
import { UserStatus } from '../../users/entities/user.entity/user.entity';
import { AuthError } from '../enums/auth-error.enum';
import { AuthException } from '../exceptions/auth.exception';
import { AccountUnlockService } from './account-unlock.service';
import { CredentialStore } from '../../users/persistence/credential-store';
import { LockedError } from '../../i18n/localized.exception';

/**
 * What `AuthService.login` actually promises.
 *
 * `auth.service.spec.ts` was 171 lines of dependency mocks and one assertion —
 * `expect(service).toBeDefined()` — on the single most security-critical method in the product.
 * Account enumeration, lockout ordering, the 2FA pending session and its device binding all lived
 * here with no test of any kind, while 458 lines of tests covered pure tax-id arithmetic.
 *
 * These are the properties a reviewer would otherwise have to re-derive from the code every time
 * it changes.
 */
describe('AuthService — sign in', () => {
  let service: AuthService;

  const cache = new Map<string, unknown>();
  const cacheManager = {
    get: jest.fn(async (key: string) => cache.get(key)),
    set: jest.fn(async (key: string, value: unknown) => void cache.set(key, value)),
    del: jest.fn(async (key: string) => void cache.delete(key)),
  };

  // The sign-in reads the credential first and the principal only once it is proven; the
  // principal here is the same person the credential look-up found.
  const findCredentialsForSignIn = jest.fn();
  const usersService = {
    findCredentialsForSignIn,
    findUserByIdForAuth: jest.fn(async (): Promise<unknown> => (await findCredentialsForSignIn.mock.results.at(-1)?.value) ?? null),
    save: jest.fn(),
  };
  const passwordService = {
    verify: jest.fn(),
    verifyDummy: jest.fn(),
    needsRehash: jest.fn().mockReturnValue(false),
    hash: jest.fn(),
  };
  const securityAnalysisService = {
    handleFailedLoginAttempt: jest.fn().mockResolvedValue({ lockedNow: false }),
    resetLoginAttempts: jest.fn(),
    checkImpossibleTravel: jest.fn(),
  };
  const tokenService = {
    generateAuthResponse: jest.fn().mockResolvedValue({
      user: { id: 'user-1', email: 'someone@example.com' },
      accessToken: 'access',
      refreshToken: 'refresh',
      refreshTokenId: 'rt-1',
    }),
  };
  const mfaOrchestratorService = { sendLoginOtp: jest.fn(), complete2faLogin: jest.fn() };
  const eventEmitter = { emit: jest.fn() };
  const accountUnlockService = { notifyLocked: jest.fn() };
  const credentials = { upgradePasswordHash: jest.fn().mockResolvedValue(true) };

  // The sign-in candidate carries what the password sign-in compares (`credential`, from
  // `user_sign_in_credential`); the principal read once it is proven carries the person's own row
  // (`security`). The look-ups are one mock here, so the fixture carries both, saying the same.
  const activeUser = () => ({
    id: 'user-1',
    email: 'someone@example.com',
    status: UserStatus.ACTIVE,
    isPhoneVerified: false,
    phone: null,
    credential: { passwordHash: '$argon2id$hash', lockoutUntil: null as Date | null },
    security: {
      passwordHash: '$argon2id$hash',
      isTwoFactorEnabled: false,
      tokenVersion: 3,
      lockoutUntil: null,
    },
  });

  beforeEach(async () => {
    cache.clear();
    jest.clearAllMocks();
    passwordService.needsRehash.mockReturnValue(false);

    const stub = {};
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: UsersService, useValue: usersService },
        { provide: JwtService, useValue: { sign: jest.fn(() => 'signed') } },
        { provide: ConfigService, useValue: { get: jest.fn(), getOrThrow: jest.fn() } },
        { provide: SessionService, useValue: stub },
        { provide: SecurityAnalysisService, useValue: securityAnalysisService },
        { provide: TokenService, useValue: tokenService },
        { provide: MfaOrchestratorService, useValue: mfaOrchestratorService },
        { provide: TwoFactorAuthService, useValue: { verifyCode: jest.fn() } },
        { provide: PasswordService, useValue: passwordService },
        { provide: AccountUnlockService, useValue: accountUnlockService },
        { provide: CredentialStore, useValue: credentials },
        // The session describes the company of the asking window; these suites ask with none.
        { provide: ActiveCompanyResolver, useValue: { principalFor: jest.fn(async (user: unknown) => user) } },
        { provide: EventEmitter2, useValue: eventEmitter },
        { provide: EnterpriseSsoService, useValue: { discoverByEmail: jest.fn() } },
        { provide: OidcProviderService, useValue: { isProviderConfigured: jest.fn() } },
        { provide: CACHE_MANAGER, useValue: cacheManager },
        {
          provide: AtomicCacheService,
          useValue: { increment: jest.fn(async () => 1), reset: jest.fn(), claimOnce: jest.fn(async () => true) },
        },
        // The tenant MFA policy. Off in these tests: they exercise credentials, not the
        // organization-wide enrolment requirement, which has its own suite.
        { provide: MfaPolicyPort, useValue: { requiresMfa: jest.fn(async () => false) } },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
    // The deliberate anti-timing delay would otherwise add half a second to every failing case.
    jest
      .spyOn(service as unknown as { simulateDelay: () => Promise<unknown> }, 'simulateDelay')
      .mockResolvedValue(undefined);
  });

  describe('account enumeration', () => {
    /**
     * The password is verified BEFORE any account-state check, and every rejection above that
     * line returns the same error. The previous order threw `USER_BLOCKED` for a locked account
     * and `USER_INACTIVE` for a disabled one before ever looking at the password, so anyone who
     * could POST an email address could map which addresses existed and which were locked.
     */
    it('answers an unknown address exactly as it answers a wrong password', async () => {
      usersService.findCredentialsForSignIn.mockResolvedValue(null);
      const unknown = await service
        .login({ email: 'nobody@example.com', password: 'whatever' } as never)
        .catch((e) => e);

      usersService.findCredentialsForSignIn.mockResolvedValue(activeUser());
      passwordService.verify.mockResolvedValue(false);
      const wrongPassword = await service
        .login({ email: 'someone@example.com', password: 'whatever' } as never)
        .catch((e) => e);

      expect(unknown).toBeInstanceOf(AuthException);
      expect(wrongPassword).toBeInstanceOf(AuthException);
      expect((unknown as AuthException).message).toBe((wrongPassword as AuthException).message);
      expect((unknown as AuthException).getStatus()).toBe(
        (wrongPassword as AuthException).getStatus(),
      );
    });

    it("reads the person's roles and companies only once the password is proven", async () => {
      // The look-up of an address is one query whether or not it is registered; the principal — a
      // unit of work of the person's own — is paid only past the password, where the answer is no
      // longer a secret.
      usersService.findCredentialsForSignIn.mockResolvedValue(null);
      await service.login({ email: 'nobody@example.com', password: 'x' } as never).catch(() => undefined);
      usersService.findCredentialsForSignIn.mockResolvedValue(activeUser());
      passwordService.verify.mockResolvedValue(false);
      await service.login({ email: 'someone@example.com', password: 'wrong' } as never).catch(() => undefined);
      expect(usersService.findUserByIdForAuth).not.toHaveBeenCalled();

      passwordService.verify.mockResolvedValue(true);
      await service.login({ email: 'someone@example.com', password: 'right' } as never).catch(() => undefined);
      expect(usersService.findUserByIdForAuth).toHaveBeenCalledTimes(1);
    });

    it('pays the Argon2 cost even for an address that does not exist', async () => {
      usersService.findCredentialsForSignIn.mockResolvedValue(null);

      await service.login({ email: 'nobody@example.com', password: 'x' } as never).catch(() => undefined);

      // Without this, an unknown address returns in microseconds while a real one pays the full
      // hash cost — a difference large enough to enumerate accounts with a stopwatch.
      expect(passwordService.verifyDummy).toHaveBeenCalledWith('x');
    });

    it('does not record a failed attempt against an account that does not exist', async () => {
      usersService.findCredentialsForSignIn.mockResolvedValue(null);

      await service.login({ email: 'nobody@example.com', password: 'x' } as never).catch(() => undefined);

      expect(securityAnalysisService.handleFailedLoginAttempt).not.toHaveBeenCalled();
    });

    it('records a failed attempt against a real account', async () => {
      usersService.findCredentialsForSignIn.mockResolvedValue(activeUser());
      passwordService.verify.mockResolvedValue(false);

      await service
        .login({ email: 'someone@example.com', password: 'wrong' } as never)
        .catch(() => undefined);

      expect(securityAnalysisService.handleFailedLoginAttempt).toHaveBeenCalledWith('user-1');
    });
  });

  describe('a locked account', () => {
    /**
     * QA C-09. The lockout used to answer a locked account holding the RIGHT password exactly as a
     * wrong one ("incorrect email or password"), so the owner reset a password that was never the
     * problem and stayed locked out. With the right password the reply now names the lockout and
     * the minutes left, and the owner is emailed a link to lift it. With a wrong password nothing
     * changes: same generic code, the attempt counts, the lock slides.
     */
    const lockedOutUser = () => {
      const user = activeUser();
      user.credential.lockoutUntil = new Date(Date.now() + 10 * 60_000);
      user.security.lockoutUntil = user.credential.lockoutUntil as never;
      return user;
    };

    it('tells the owner holding the right password that the account is locked, and for how long', async () => {
      usersService.findCredentialsForSignIn.mockResolvedValue(lockedOutUser());
      passwordService.verify.mockResolvedValue(true);

      const error = await service
        .login({ email: 'someone@example.com', password: 'right' } as never)
        .catch((e) => e);

      expect(error).toBeInstanceOf(LockedError);
      expect((error as LockedError).getStatus()).toBe(423);
      expect((error as LockedError).code).toBe('AUTH_ACCOUNT_TEMPORARILY_LOCKED');
      expect((error as LockedError).params['minutes']).toBe(10);
      expect((error as LockedError).params['retryAfterSeconds']).toBeGreaterThan(540);
    });

    it('emails the unlock link to the address on the account', async () => {
      const user = lockedOutUser();
      usersService.findCredentialsForSignIn.mockResolvedValue(user);
      passwordService.verify.mockResolvedValue(true);

      await service.login({ email: 'someone@example.com', password: 'right' } as never).catch(() => undefined);

      expect(accountUnlockService.notifyLocked).toHaveBeenCalledWith(user);
    });

    it('does not count a right-password attempt, which would slide the lock forward', async () => {
      usersService.findCredentialsForSignIn.mockResolvedValue(lockedOutUser());
      passwordService.verify.mockResolvedValue(true);

      await service.login({ email: 'someone@example.com', password: 'right' } as never).catch(() => undefined);

      expect(securityAnalysisService.handleFailedLoginAttempt).not.toHaveBeenCalled();
    });

    it('keeps the generic reply for a wrong password, and counts it', async () => {
      usersService.findCredentialsForSignIn.mockResolvedValue(lockedOutUser());
      passwordService.verify.mockResolvedValue(false);

      const error = await service
        .login({ email: 'someone@example.com', password: 'wrong' } as never)
        .catch((e) => e);

      expect((error as AuthException).message).toContain(AuthError.INVALID_CREDENTIALS);
      expect(JSON.stringify((error as AuthException).getResponse())).not.toContain('lockout');
      expect(securityAnalysisService.handleFailedLoginAttempt).toHaveBeenCalledWith('user-1');
    });

    it('emails the owner when a wrong password is the one that engages the lock', async () => {
      const user = activeUser();
      usersService.findCredentialsForSignIn.mockResolvedValue(user);
      passwordService.verify.mockResolvedValue(false);
      securityAnalysisService.handleFailedLoginAttempt.mockResolvedValueOnce({ lockedNow: true });

      await service.login({ email: 'someone@example.com', password: 'wrong' } as never).catch(() => undefined);

      expect(accountUnlockService.notifyLocked).toHaveBeenCalledWith(user, { force: true });
    });
  });

  describe('account state, once the password is proven', () => {

    it('refuses a blocked account', async () => {
      const user = { ...activeUser(), status: UserStatus.BLOCKED };
      usersService.findCredentialsForSignIn.mockResolvedValue(user);
      passwordService.verify.mockResolvedValue(true);

      const error = await service
        .login({ email: 'someone@example.com', password: 'right' } as never)
        .catch((e) => e);
      expect((error as AuthException).message).toContain(AuthError.USER_BLOCKED);
    });

    it('refuses an invited account that has never set a password', async () => {
      const user = { ...activeUser(), status: UserStatus.PENDING };
      usersService.findCredentialsForSignIn.mockResolvedValue(user);
      passwordService.verify.mockResolvedValue(true);

      const error = await service
        .login({ email: 'someone@example.com', password: 'right' } as never)
        .catch((e) => e);
      expect((error as AuthException).message).toContain(AuthError.USER_INACTIVE);
    });
  });

  it('upgrades a password hash made with weaker parameters, transparently', async () => {
    const user = activeUser();
    usersService.findCredentialsForSignIn.mockResolvedValue(user);
    passwordService.verify.mockResolvedValue(true);
    passwordService.needsRehash.mockReturnValue(true);
    passwordService.hash.mockResolvedValue('$argon2id$stronger');

    await service.login({ email: 'someone@example.com', password: 'right' } as never);

    // Sign-in is the only moment the plaintext is legitimately in memory, so it is the only
    // opportunity to re-hash rows created under weaker settings.
    expect(passwordService.hash).toHaveBeenCalledWith('right');
    // As the person, and only over the hash that verified (`CredentialStore.upgradePasswordHash`).
    expect(credentials.upgradePasswordHash).toHaveBeenCalledWith('user-1', '$argon2id$hash', '$argon2id$stronger');
  });

  it('never fails a legitimate sign-in because the hash upgrade failed', async () => {
    const user = activeUser();
    usersService.findCredentialsForSignIn.mockResolvedValue(user);
    passwordService.verify.mockResolvedValue(true);
    passwordService.needsRehash.mockReturnValue(true);
    passwordService.hash.mockRejectedValue(new Error('argon2 unavailable'));

    await expect(
      service.login({ email: 'someone@example.com', password: 'right' } as never),
    ).resolves.toMatchObject({ accessToken: 'access' });
  });

  describe('the pending two-factor session', () => {
    const withTwoFactor = () => {
      const user = activeUser();
      user.security.isTwoFactorEnabled = true;
      return user;
    };

    it('issues a pending id instead of tokens, and never a token in the body', async () => {
      usersService.findCredentialsForSignIn.mockResolvedValue(withTwoFactor());
      passwordService.verify.mockResolvedValue(true);

      const result = await service.login({
        email: 'someone@example.com',
        password: 'right',
      } as never);

      expect(result).toMatchObject({ require2fa: true });
      expect(result).not.toHaveProperty('accessToken');
      expect(result).not.toHaveProperty('refreshToken');
      expect((result as { pendingId: string }).pendingId).toEqual(expect.any(String));
    });

    /**
     * "Remember me" is ticked on the password step, but the session is opened by the second
     * factor. The choice has to travel with the pending session, or no account with two-factor
     * authentication could ever be remembered.
     */
    it('carries "remember me" from the password step to the second factor', async () => {
      usersService.findCredentialsForSignIn.mockResolvedValue(withTwoFactor());
      passwordService.verify.mockResolvedValue(true);

      const remembered = await service.login({
        email: 'someone@example.com',
        password: 'right',
        rememberMe: true,
      } as never);
      const ordinary = await service.login({
        email: 'someone@example.com',
        password: 'right',
      } as never);

      await expect(
        service.pending2faRememberMe((remembered as { pendingId: string }).pendingId),
      ).resolves.toBe(true);
      await expect(
        service.pending2faRememberMe((ordinary as { pendingId: string }).pendingId),
      ).resolves.toBe(false);
    });

    /**
     * A mistyped digit must not destroy the pending session — it used to, which also made the
     * five-attempt counter it carried permanently unreachable.
     */
    it('survives a wrong code and counts the attempt', async () => {
      const user = withTwoFactor();
      usersService.findUserByIdForAuth.mockResolvedValue(user);
      const pendingId = await service.create2faPendingSession(user as never, '10.0.0.1', 'Firefox');

      await service.consume2faPendingSession(pendingId, '10.0.0.1', 'Firefox');
      await service.consume2faPendingSession(pendingId, '10.0.0.1', 'Firefox');

      expect(cache.get(`2fa_pending:${pendingId}`)).toMatchObject({ attempts: 2 });
    });

    it('gives up after five attempts', async () => {
      const user = withTwoFactor();
      usersService.findUserByIdForAuth.mockResolvedValue(user);
      const pendingId = await service.create2faPendingSession(user as never, '10.0.0.1', 'Firefox');

      for (let attempt = 0; attempt < 5; attempt++) {
        await service.consume2faPendingSession(pendingId, '10.0.0.1', 'Firefox');
      }

      await expect(
        service.consume2faPendingSession(pendingId, '10.0.0.1', 'Firefox'),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(cache.get(`2fa_pending:${pendingId}`)).toBeUndefined();
    });

    it('refuses a pending id redeemed from another browser', async () => {
      const user = withTwoFactor();
      usersService.findUserByIdForAuth.mockResolvedValue(user);
      const pendingId = await service.create2faPendingSession(user as never, '10.0.0.1', 'Firefox');

      // Both halves of the binding are enforced. `uaHash` was stored and never compared, so half
      // the device binding did nothing and a stolen pendingId was redeemable anywhere.
      await expect(
        service.consume2faPendingSession(pendingId, '10.0.0.1', 'Chrome'),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(cache.get(`2fa_pending:${pendingId}`)).toBeUndefined();
    });

    it('refuses a pending id redeemed from another address', async () => {
      const user = withTwoFactor();
      usersService.findUserByIdForAuth.mockResolvedValue(user);
      const pendingId = await service.create2faPendingSession(user as never, '10.0.0.1', 'Firefox');

      await expect(
        service.consume2faPendingSession(pendingId, '203.0.113.9', 'Firefox'),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    /**
     * "Log out everywhere" and a password change both bump `tokenVersion`. A pending session
     * minted before that must not still be redeemable afterwards.
     */
    it('refuses a pending session that predates a global invalidation', async () => {
      const user = withTwoFactor();
      const pendingId = await service.create2faPendingSession(user as never, '10.0.0.1', 'Firefox');

      usersService.findUserByIdForAuth.mockResolvedValue({
        ...user,
        security: { ...user.security, tokenVersion: user.security.tokenVersion + 1 },
      });

      await expect(
        service.consume2faPendingSession(pendingId, '10.0.0.1', 'Firefox'),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('is cleared once the second factor has actually been verified', async () => {
      const user = withTwoFactor();
      usersService.findUserByIdForAuth.mockResolvedValue(user);
      const pendingId = await service.create2faPendingSession(user as never, '10.0.0.1', 'Firefox');

      await service.clear2faPendingSession(pendingId);

      expect(cache.get(`2fa_pending:${pendingId}`)).toBeUndefined();
    });

    it('refuses an expired pending session', async () => {
      const user = withTwoFactor();
      usersService.findUserByIdForAuth.mockResolvedValue(user);
      const pendingId = await service.create2faPendingSession(user as never, '10.0.0.1', 'Firefox');

      const entry = cache.get(`2fa_pending:${pendingId}`) as { expiresAt: number };
      cache.set(`2fa_pending:${pendingId}`, { ...entry, expiresAt: Date.now() - 1 });

      await expect(
        service.consume2faPendingSession(pendingId, '10.0.0.1', 'Firefox'),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });
  });
});
