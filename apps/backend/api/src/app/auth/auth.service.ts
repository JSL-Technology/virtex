
import { Injectable, UnauthorizedException, Logger, Inject } from '@nestjs/common';
import { SessionSwitchPort } from './ports/session-switch.port';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { Cache } from 'cache-manager';
import * as crypto from 'crypto';
import { LoginUserDto } from './dto/login-user.dto';
import { User, UserStatus } from '../users/entities/user.entity/user.entity';
import { JwtPayload } from './interfaces/jwt-payload.interface';
import { AuthConfig, parseDuration } from './auth.config';
import { wholeSeconds } from '../common/dates';
import { UsersService } from '../users/users.service';
import { SessionService } from './services/session.service';
import { SecurityAnalysisService } from './services/security-analysis.service';
import { TokenService } from './services/token.service';
import { MfaOrchestratorService } from './services/mfa-orchestrator.service';
import { TwoFactorAuthService } from './services/two-factor-auth.service';
import { PasswordService } from './services/password.service';
import { AccountUnlockService, type LockedPerson } from './services/account-unlock.service';
import { CredentialStore } from '../users/persistence/credential-store';
import {
  AuthAccountLockedEvent,
  AuthEvents,
  AuthLoginFailedEvent,
  AuthLoginSuccessEvent,
} from './events/auth.events';
import { AuthenticatedUser } from '../security/principal';
import { SafeUser } from './interfaces/authenticated-user.interface';
import { AuthError } from './enums/auth-error.enum';
import { AuthException } from './exceptions/auth.exception';
import { LoginResultDto } from './dto/login-response.dto';
import { SINGLE_USE_SCOPES, StepUpClaims, StepUpScope, carriedGrants, stepUpCovers } from './enums/step-up-scope.enum';
import { EnterpriseSsoService } from './services/enterprise-sso.service';
import { OidcProviderService } from './services/oidc-provider.service';
import { AtomicCacheService } from '../cache/atomic-cache.service';
import { BadRequestError, ForbiddenError, LockedError, UnauthorizedError } from '../i18n/localized.exception';
import { ActiveCompanyResolver } from '../shared/tenancy/active-company';

export type LoginResult = LoginResultDto;

/**
 * Which credential the server will accept to re-authenticate this account.
 *
 * `sso` is the case that used to be reported as `none`: an account with no local password and no
 * TOTP secret is not un-verifiable, it is verifiable somewhere else.
 */
export type StepUpFactor = 'otp' | 'password' | 'sso' | 'none';

@Injectable()
export class AuthService extends SessionSwitchPort {
  private readonly logger = new Logger(AuthService.name);

  private static readonly PENDING_TTL_MS = 5 * 60 * 1000; // 5 minutes
  private static readonly PENDING_MAX_ATTEMPTS = 5;

  /** Re-authentication attempts allowed per user before a cooling-off period (CWE-307). */
  private static readonly STEP_UP_MAX_ATTEMPTS = 5;
  private static readonly STEP_UP_WINDOW_MS = 5 * 60 * 1000;

  private static stepUpAttemptKey(userId: string): string {
    return `step-up-attempts:${userId}`;
  }

  constructor(
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly sessionService: SessionService,
    private readonly securityAnalysisService: SecurityAnalysisService,
    private readonly tokenService: TokenService,
    private readonly mfaOrchestratorService: MfaOrchestratorService,
    private readonly twoFactorAuthService: TwoFactorAuthService,
    private readonly passwordService: PasswordService,
    private readonly eventEmitter: EventEmitter2,
    private readonly enterpriseSsoService: EnterpriseSsoService,
    private readonly oidcProviderService: OidcProviderService,
    @Inject(CACHE_MANAGER) private readonly cacheManager: Cache,
    private readonly atomicCache: AtomicCacheService,
    private readonly accountUnlockService: AccountUnlockService,
    private readonly activeCompany: ActiveCompanyResolver,
    // The narrow port, not OrgSettingsService: `auth` must not depend on `organizations`.
    // The hash upgrade after a verified password, as the person (`UserSecurityRowSecurity1790201800000`).
    private readonly credentials: CredentialStore,
  ) { super(); }

  async login(loginUserDto: LoginUserDto & { twoFactorCode?: string }, ipAddress?: string, userAgent?: string): Promise<LoginResult> {
    const { email, password, twoFactorCode, rememberMe } = loginUserDto;
    const correlationId = crypto.randomUUID();

    // The identity and its security only: nothing is proven yet. Its roles and companies are read
    // once the credential is (`principal` below), so the look-up costs a real address what it costs
    // an unknown one.
    const user = await this.usersService.findCredentialsForSignIn(email);

    // ------------------------------------------------------------------------------------
    // ACCOUNT ENUMERATION, AND THE LOCKOUT ORACLE
    //
    // The password is verified FIRST, before any account-state check, and every rejection
    // below this point returns the same INVALID_CREDENTIALS error.
    //
    // The previous order leaked account state to anyone who could POST an email address: the
    // lockout check ran before the password check and threw USER_BLOCKED, and inactive accounts
    // threw USER_INACTIVE. An attacker submitting a junk password could therefore map which
    // addresses were registered and which were locked or disabled — useful both for targeting
    // and as confirmation that a stuffing list is landing.
    //
    // Verifying first fixed that and opened a second hole, which is what `assertNotLockedOut`
    // below closes: a LOCKED account answered `AUTH_USER_BLOCKED` with `meta.lockoutUntil` when
    // the password was right and `AUTH_INVALID_CREDENTIALS` when it was wrong — and only the
    // wrong-password branch paid `simulateDelay()`. Two oracles, in the body and in the clock,
    // on the one control whose entire job is to stop online guessing. The lockout did not stop
    // the attacker guessing; it told them when they had won, and they simply waited it out.
    //
    // A locked account answers a WRONG password exactly as an unlocked one does. With the RIGHT
    // password it now says so, and for how long (QA C-09): the owner was being told their
    // password was wrong while it was right, reset it, and was still locked out. See
    // `assertNotLockedOut` for why that disclosure is accepted and what bounds it.
    // ------------------------------------------------------------------------------------
    const lockoutUntil = user?.credential?.lockoutUntil ?? null;
    const isLockedOut = Boolean(lockoutUntil && new Date() < lockoutUntil);

    const storedHash = user?.credential?.passwordHash ?? null;
    let isPasswordValid = false;
    if (storedHash) {
        isPasswordValid = await this.passwordService.verify(storedHash, password);
    } else {
        // Equalise timing so an unknown address is not measurably faster than a real one.
        await this.passwordService.verifyDummy(password);
    }

    if (!user || !isPasswordValid) {
          if (user) {
              const { lockedNow } = await this.securityAnalysisService.handleFailedLoginAttempt(user.id);
              // This attempt is the one that locked the account: tell the owner, at the address on
              // the account, and give them a way back in that does not involve waiting (QA C-09).
              // Not awaited into the reply's timing: the email is queued either way.
              if (lockedNow) {
                  await this.accountUnlockService.notifyLocked(user, { force: true });
              }
              this.eventEmitter.emit(
                  AuthEvents.LOGIN_FAILED,
                  new AuthLoginFailedEvent(user.id, user.email, 'Invalid Credentials', ipAddress, userAgent, correlationId)
              );
          }
          await this.simulateDelay();
          throw new AuthException(AuthError.INVALID_CREDENTIALS);
    }

    // The password is right. That is still not enough while the account is locked, and saying so
    // is what leaked it — so this says nothing the wrong-password branch above does not.
    await this.assertNotLockedOut(user, lockoutUntil, isLockedOut, ipAddress, userAgent, correlationId);

    // The credential is proven: now the person's principal — their status, every role they hold and
    // the companies they may act in, read as them (`UsersService.findUserByIdForAuth`). Their
    // status is theirs to read once they are proven, not before (`UserRowSecurity1790201900000`).
    const principal = await this.usersService.findUserByIdForAuth(user.id);
    if (!principal) throw new AuthException(AuthError.INVALID_CREDENTIALS);

    if (principal.status !== UserStatus.ACTIVE) {
       this.eventEmitter.emit(
           AuthEvents.LOGIN_FAILED,
           new AuthLoginFailedEvent(user.id, user.email, 'User Inactive/Blocked', ipAddress, userAgent, correlationId)
       );

       if (principal.status === UserStatus.BLOCKED) {
           throw new AuthException(AuthError.USER_BLOCKED);
       } else {
           throw new AuthException(AuthError.USER_INACTIVE);
       }
    }

    // Login is the only moment the plaintext is legitimately available, so it is the only
    // chance to transparently upgrade a hash created under weaker Argon2 parameters.
    if (storedHash) await this.upgradePasswordHashIfNeeded(user.id, storedHash, password);

    // 2FA Check
    if (principal.security && principal.security.isTwoFactorEnabled) {
      if (!twoFactorCode) {
         // H-03 FIX: Store pending 2FA state server-side in cache; never return a bearer
         // tempToken to JavaScript. The pendingId is delivered only via an httpOnly cookie,
         // eliminating XSS-based session-hijacking (OWASP MFA Cheat Sheet; OWASP ASVS 2.8/3.4; CWE-922).
         const pendingId = await this.create2faPendingSession(principal, ipAddress, userAgent, Boolean(rememberMe));

         if (principal.isPhoneVerified && principal.phone) {
             await this.mfaOrchestratorService.sendLoginOtp(principal);
         }

         return {
            require2fa: true,
            pendingId,
            messageKey: 'auth.2_fa_verification_required'
         };
      }

      const result = await this.mfaOrchestratorService.complete2faLogin(principal, twoFactorCode, ipAddress, userAgent, Boolean(rememberMe));
      await this.securityAnalysisService.checkImpossibleTravel(principal.id, ipAddress);

    // Explicitly construct the result to satisfy type system without casting
    return {
        user: result.user,
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
        refreshTokenId: result.refreshTokenId
    };
    }

    await this.securityAnalysisService.checkImpossibleTravel(principal.id, ipAddress);

    // `resetLoginAttempts` is deliberately NOT called here any more. It was called here and only
    // here, which is exactly why an account with a second factor never had its budget cleared —
    // the 2FA branch above returns before this line. It now hangs off
    // `TokenService.generateAuthResponse`, the one point every successful authentication reaches.

    this.eventEmitter.emit(
        AuthEvents.LOGIN_SUCCESS,
        new AuthLoginSuccessEvent(principal.id, principal.email, ipAddress, userAgent, correlationId)
    );

    // Reaching here means the account has no second factor — the 2FA branch above returned
    // otherwise. If the organization requires one, the session is issued but HELD:
    // `MfaEnrolmentGuard` derives that on every request from the policy of the organization the
    // request acts in, and refuses everything except enrolling and signing out.
    //
    // Issued-and-held rather than refused, because enrolling requires a session. Refusing the
    // sign-in would tell the user to do something they cannot reach — the same dead end the SSO
    // step-up path documents, where federated accounts were told to enable two-step verification
    // for an action that itself required two-step verification.
    const authResponse = await this.tokenService.generateAuthResponse(
      principal,
      {},
      ipAddress,
      userAgent,
      rememberMe,
    );
  return {
      user: authResponse.user,
      accessToken: authResponse.accessToken,
      refreshToken: authResponse.refreshToken,
      refreshTokenId: authResponse.refreshTokenId,
      rememberMe: authResponse.rememberMe,
  };
  }

  async validate(payload: JwtPayload): Promise<AuthenticatedUser> {
    return this.tokenService.validateTokenAndGetUser(payload);
  }

  private async simulateDelay() {
    return new Promise((resolve) => setTimeout(resolve, AuthConfig.SIMULATED_DELAY_MS));
  }

  /**
   * Refuse a locked account that presented the CORRECT password — and say why (QA C-09).
   *
   * ## What changed, and the trade-off it makes
   *
   * This used to answer exactly as a wrong password does, so the lockout would not confirm a
   * correct guess. The cost of that uniformity fell entirely on the legitimate owner: told
   * "incorrect email or password" with the right password, they reset it — which changes nothing
   * while the lock holds — and were still refused. Support tickets and abandoned accounts were the
   * result, and the QA run reproduced it on the first try.
   *
   * The reply now names the lockout and the minutes remaining, but ONLY to a caller that has just
   * proven the password. What that discloses is "this password is right", to somebody who has the
   * password. It is bounded by what bounds guessing in the first place:
   *
   *   - wrong passwords still get the generic reply, still count, and still slide the lock, so
   *     the lockout keeps capping the guessing rate exactly as before;
   *   - the per-IP throttler on `/auth/login` is unchanged;
   *   - the owner is emailed the moment the lock engages, at the address on the account — so a
   *     guessing run that reaches the right password is announced to the one person who can act
   *     on it (the email offers a password reset for exactly that case);
   *   - `ACCOUNT_LOCKED` with `credentialsWereValid: true` is still recorded for the operator.
   *
   * A valid-password attempt does NOT add to the failed count any more: it did not fail, and
   * counting it slid the lock forward every time the owner checked whether it had expired.
   */
  private async assertNotLockedOut(
    user: LockedPerson,
    lockoutUntil: Date | null,
    isLockedOut: boolean,
    ipAddress?: string,
    userAgent?: string,
    correlationId?: string,
  ): Promise<void> {
    if (!isLockedOut) return;

    this.eventEmitter.emit(
      AuthEvents.LOGIN_FAILED,
      new AuthLoginFailedEvent(user.id, user.email, 'Account Locked', ipAddress, userAgent, correlationId),
    );
    this.eventEmitter.emit(
      AuthEvents.ACCOUNT_LOCKED,
      new AuthAccountLockedEvent(
        user.id,
        user.email,
        lockoutUntil,
        true,
        ipAddress,
        userAgent,
        correlationId,
      ),
    );

    // The owner is at the keyboard: make sure the unlock link is in their inbox. Throttled inside
    // the service, so retrying the form does not flood it.
    await this.accountUnlockService.notifyLocked(user);

    const minutes = AccountUnlockService.minutesRemaining(lockoutUntil) || 1;
    const retryAfterSeconds = lockoutUntil
      ? Math.max(1, Math.ceil((lockoutUntil.getTime() - Date.now()) / 1000))
      : 60;

    throw new LockedError(
      'auth.account_temporarily_locked',
      { minutes, retryAfterSeconds },
      'AUTH_ACCOUNT_TEMPORARILY_LOCKED',
    );
  }

  async refreshAccessToken(token: string, ipAddress?: string, userAgent?: string) {
    return this.sessionService.refreshAccessToken(token, ipAddress, userAgent);
  }

  /**
   * The caller's session, re-read from the source of truth.
   *
   * `getFreshUserStatus` answers the AUTHORISATION question (is this principal still allowed in,
   * with which roles and permissions, in which tenant) and deliberately carries only what the
   * request pipeline needs. The session bootstrap needs more than that: it is what the client
   * rebuilds its whole user from on every page load. It used to return the bare principal, so
   * after a reload the user arrived with `organizations: []` and without the profile fields
   * (phone, avatar, job title…) that the login response did carry. The client's organization
   * guard then rejected the tenant in the URL and redirected to that very URL forever, freezing
   * the tab (QA C-02), and the profile screen came up without the phone it requires (QA A-04).
   *
   * The shape now matches the login response: the full safe user for the active tenant, with the
   * freshly-resolved principal laid over it so authorisation facts always come from one place.
   *
   * ## For the company of the window that asks
   *
   * `actingIn` is the company the asking window names (`x-virtex-organization`). The session
   * bootstrap and the token renewal are public routes, so `ActiveTenantGuard` does not run on them,
   * and they described the token's company whatever window asked: a window open in company B got
   * A's permissions, plan, products, availability and country, and offered what B lacks while the
   * API — which does resolve B on every request — refused it. The same rule the guard applies
   * (`ActiveCompanyResolver`) decides here; a company that does not exist, one that is not this
   * person's and one an impersonation may not follow all keep the token's company, so the answer
   * says nothing about which companies exist, and the client takes the window to one it may use.
   */
  async status(userFromJwt: AuthenticatedUser, actingIn: string | null = null) {
    const { user: fresh } = await this.tokenService.getFreshUserStatus(userFromJwt);
    const principal = await this.activeCompany.principalFor(fresh, actingIn);
    const entity = await this.usersService.findUserByIdForAuth(principal.id);
    if (!entity) {
      return { user: principal };
    }
    const safe = this.tokenService.buildSafeUser(entity, principal.organizationId);
    return {
      user: {
        ...safe,
        ...principal,
        organizations: entity.organizations ?? [],
      },
    };
  }

  async logoutCurrentSession(userId: string, sessionId?: string): Promise<void> {
    await this.sessionService.terminateCurrentSession(userId, sessionId);
  }

  /** End the session identified by a refresh token alone — see SessionService. */
  async endSessionByRefreshToken(token: string | undefined | null): Promise<void> {
    await this.sessionService.endSessionByRefreshToken(token);
  }

  async logoutAll(userId: string): Promise<void> {
    await this.sessionService.terminateAllSessions(userId);
  }

  /** Revoke every session except the caller's own. */
  async terminateOtherSessions(userId: string, currentSessionId?: string): Promise<void> {
    if (!currentSessionId) {
      // Without a session anchor we cannot single out "the current one"; ending everything is
      // the safe interpretation and forces a clean re-login.
      await this.sessionService.terminateAllSessions(userId);
      return;
    }
    await this.sessionService.terminateOtherSessions(userId, currentSessionId);
  }

  async getUserSessions(userId: string, currentRefreshTokenId?: string) {
    return this.sessionService.getUserSessions(userId, currentRefreshTokenId);
  }

  /**
   * Whether a session was opened with "remember me".
   *
   * It is not in the token — it is in how long the stored row was given — so it is re-derived
   * from the row's own lifetime, the same way `SessionService` does across a rotation. Without
   * it, switching organization silently downgraded a thirty-day session to a seven-day one.
   */
  async isRememberedSession(sessionId?: string): Promise<boolean> {
      if (!sessionId) return false;
      return this.sessionService.isRememberedSession(sessionId);
  }

  async revokeSession(userId: string, sessionId: string) {
    return this.sessionService.revokeSession(userId, sessionId);
  }

  /**
   * The real IP a session was opened from — the reader `refresh_tokens.encrypted_ip` never had.
   *
   * Scoped to the calling tenant inside `SessionService`, and gated on the route by
   * `users:sessions_forensics` plus a single-use step-up token, because reading somebody's
   * address is a disclosure of personal data rather than an administrative convenience.
   */
  async revealSessionOrigin(sessionId: string, organizationId: string) {
    return this.sessionService.revealSessionOrigin(sessionId, organizationId);
  }

  async verifyUserFromToken(token: string): Promise<User | null> {
    return this.sessionService.verifyUserFromToken(token);
  }

  /**
   * @param rememberMe The choice made on the password step, carried to the step that actually
   *                   opens the session. Without it, an account with two-factor authentication
   *                   could never be remembered: the session was opened by `verify-2fa`, which
   *                   had no idea the box had been ticked.
   */
  async create2faPendingSession(
    user: User,
    ipAddress?: string,
    userAgent?: string,
    rememberMe = false,
  ): Promise<string> {
    const pendingId = crypto.randomUUID();
    const ipHash = ipAddress
      ? crypto.createHash('sha256').update(ipAddress).digest('hex').slice(0, 16)
      : 'unknown';
    const uaHash = userAgent
      ? crypto.createHash('sha256').update(userAgent).digest('hex').slice(0, 16)
      : 'unknown';

    await this.cacheManager.set(
      `2fa_pending:${pendingId}`,
      {
        userId: user.id,
        tokenVersion: user.security?.tokenVersion ?? 0,
        ipHash,
        uaHash,
        attempts: 0,
        expiresAt: Date.now() + AuthService.PENDING_TTL_MS,
        rememberMe,
      },
      AuthService.PENDING_TTL_MS,
    );
    return pendingId;
  }

  async consume2faPendingSession(
    pendingId: string,
    ipAddress?: string,
    userAgent?: string,
  ): Promise<User> {
    const key = `2fa_pending:${pendingId}`;
    const session = await this.cacheManager.get<{
      userId: string;
      tokenVersion: number;
      ipHash: string;
      uaHash: string;
      attempts: number;
      expiresAt: number;
    }>(key);

    if (!session || Date.now() > session.expiresAt) {
      throw new UnauthorizedError('auth.invalid_or_expired_2_fa_session');
    }

    if (session.attempts >= AuthService.PENDING_MAX_ATTEMPTS) {
      await this.cacheManager.del(key);
      throw new UnauthorizedError('auth.too_many_2_fa_attempts_please_log_in');
    }

    const currentIpHash = ipAddress
      ? crypto.createHash('sha256').update(ipAddress).digest('hex').slice(0, 16)
      : 'unknown';

    const currentUaHash = userAgent
      ? crypto.createHash('sha256').update(userAgent).digest('hex').slice(0, 16)
      : 'unknown';

    // Both halves of the binding are enforced. `uaHash` was previously computed and stored when
    // the pending session was created but never compared on consumption, so half the intended
    // device binding did nothing: a stolen pendingId could be redeemed from another browser.
    const ipChanged =
      session.ipHash !== 'unknown' && currentIpHash !== 'unknown' && session.ipHash !== currentIpHash;
    const uaChanged =
      session.uaHash !== 'unknown' && currentUaHash !== 'unknown' && session.uaHash !== currentUaHash;

    if (ipChanged || uaChanged) {
      this.logger.warn(
        { event: '2fa_pending_context_mismatch', ipChanged, uaChanged },
        '[SECURITY] 2FA pending session context changed. Invalidating session.',
      );
      await this.cacheManager.del(key);
      throw new UnauthorizedError('auth.session_context_changed_please_log_in_again');
    }

    const user = await this.usersService.findUserByIdForAuth(session.userId);
    if (!user || !user.security) {
      await this.cacheManager.del(key);
      throw new UnauthorizedError('auth.user_not_found');
    }

    if ((user.security.tokenVersion ?? 0) !== session.tokenVersion) {
      await this.cacheManager.del(key);
      throw new UnauthorizedError('auth.session_invalidated_please_log_in_again');
    }

    // Count this attempt. The session is NOT deleted here.
    //
    // It previously was: `consume2faPendingSession` deleted the entry and only afterwards did the
    // controller verify the OTP. A single mistyped digit therefore destroyed the pending session
    // and forced the user to restart the whole login — and because the entry was gone, the
    // `attempts` counter it carried could never be incremented, making the 5-attempt brute-force
    // limit dead code. The session is now cleared explicitly on SUCCESS, via
    // clear2faPendingSession, and survives a wrong code so the counter can do its job.
    await this.cacheManager.set(
      key,
      { ...session, attempts: session.attempts + 1 },
      Math.max(session.expiresAt - Date.now(), 1000),
    );

    return user;
  }

  /** Whether the sign-in waiting on this second factor asked to be remembered. */
  async pending2faRememberMe(pendingId: string): Promise<boolean> {
    const session = await this.cacheManager.get<{ rememberMe?: boolean }>(`2fa_pending:${pendingId}`);
    return Boolean(session?.rememberMe);
  }

  /** Invalidate a pending 2FA session once the second factor has actually been verified. */
  async clear2faPendingSession(pendingId: string): Promise<void> {
    await this.cacheManager.del(`2fa_pending:${pendingId}`);
  }

  /**
   * Re-hash a password in place when the stored hash uses weaker parameters than currently
   * configured. Failures are swallowed: an upgrade is an optimisation, never a reason to fail a
   * login the user has already legitimately passed.
   */
  private async upgradePasswordHashIfNeeded(userId: string, currentHash: string, plainPassword: string): Promise<void> {
    try {
      if (!this.passwordService.needsRehash(currentHash)) return;

      // As the person, whose password was just verified; only over the hash that verified it.
      const upgraded = await this.credentials.upgradePasswordHash(userId, currentHash, await this.passwordService.hash(plainPassword));
      if (upgraded) {
        this.logger.log({ event: 'password_hash_upgraded', userId }, 'Password hash upgraded to current Argon2 parameters');
      }
    } catch (error) {
      this.logger.warn(`Password hash upgrade failed: ${(error as Error).message}`);
    }
  }

  async changePassword(userId: string, currentPass: string, newPass: string): Promise<void> {
      const userWithSec = await this.usersService.findUserByIdForAuth(userId);

      if (!userWithSec?.security?.passwordHash) {
          throw new AuthException(AuthError.INVALID_CREDENTIALS, 400, { reason: 'no_password_set' });
      }

      const isValid = await this.passwordService.verify(userWithSec.security.passwordHash, currentPass);
      if (!isValid) {
          // 400, not 401. The caller IS authenticated — it is the value typed into the "current
          // password" field that is wrong. A 401 here was read by the client as an expired session:
          // it refreshed, replayed the request and signed the user out (QA A-01, M-03).
          throw new AuthException(AuthError.INVALID_CREDENTIALS, 400, { reason: 'invalid_current_password' });
      }

      await this.passwordService.assertNotBreached(newPass);
      const newHash = await this.passwordService.hash(newPass);
      userWithSec.security.passwordHash = newHash;
      userWithSec.security.tokenVersion = (userWithSec.security.tokenVersion || 0) + 1; // Invalidate other sessions

      await this.usersService.save(userWithSec);
      // Revoke ALL sessions on password change — the tokenVersion bump above already invalidates
      // all JWTs; this also removes the refresh tokens from the DB (NIST SP 800-63B §7.1).
      await this.sessionService.terminateAllSessions(userId);
  }

  /**
   * Mint a step-up token after re-authenticating the caller with the strongest factor their
   * account actually has.
   *
   * This replaces two mechanisms that did not work together. `StepUpGuard` read a token from an
   * httpOnly cookie, while `TwoFactorVerifiedGuard` expected the raw password or a TOTP code in
   * an `x-reauth-password` / `x-otp-code` request header — headers no client ever sent, so every
   * endpoint it guarded (the whole user-administration surface, plus change-password, disable
   * 2FA, impersonation and session revocation) answered 403 to the real product. The header
   * design was also wrong on its own terms: it put a plaintext password into a header that
   * `pino-http` serialises in full, and it contradicted the rule the rest of the module follows,
   * that a credential capable of authorising these actions never enters JavaScript.
   *
   * There is now one path. The caller proves identity once, at `POST /auth/step-up`, and the
   * proof comes back as an httpOnly cookie the browser attaches by itself.
   *
   * Which factor is required is decided here, not by the caller:
   *   - 2FA enabled  → a TOTP code or a backup code. A password alone is not a second factor.
   *   - otherwise    → the account password.
   *   - neither available (a federated identity with no local password) → refused, with an
   *     instruction to enrol a second factor. Failing open here would leave exactly those
   *     accounts unprotected on the most sensitive operations in the product.
   */
  async createStepUpToken(
      userId: string,
      credentials: { password?: string; otpCode?: string },
      scope: StepUpScope,
      currentToken?: string,
  ): Promise<{ stepUpToken: string; maxAgeMs: number }> {
      await this.assertWithinStepUpAttemptBudget(userId);

      const userWithSec = await this.usersService.findUserByIdForAuth(userId);
      if (!userWithSec) {
          throw new UnauthorizedError('auth.invalid_credentials');
      }

      const twoFactorEnabled = Boolean(userWithSec.security?.isTwoFactorEnabled);
      let isValid = false;

      if (twoFactorEnabled) {
          if (!credentials.otpCode) {
              throw new BadRequestError('auth.verification_code_required_confirm_action');
          }
          isValid = await this.twoFactorAuthService.verifyCode(userWithSec, credentials.otpCode);
      } else if (userWithSec.security?.passwordHash) {
          if (!credentials.password) {
              throw new BadRequestError('auth.your_password_required_confirm_action');
          }
          isValid = await this.passwordService.verify(
              userWithSec.security.passwordHash,
              credentials.password,
          );
      } else {
          // A federated identity has no local password and no TOTP secret, so there is nothing to
          // verify HERE — but that does not mean it cannot be re-authenticated. It means the proof
          // has to come from the identity provider that owns the account, via
          // `GET /auth/step-up/sso`, which sends the user back to their IdP with `prompt=login`.
          //
          // This used to refuse outright, telling the user to "activar la verificación en dos
          // pasos" — an instruction they could not follow, because enabling 2FA is itself a
          // step-up-gated action. Every SSO-provisioned account was therefore permanently unable
          // to invite a colleague, edit a user, revoke a session, create a subsidiary, open the
          // billing portal, change its own email, or enrol any second factor at all. For a product
          // sold to enterprises, that is the whole enterprise segment with no administration.
          await this.passwordService.verifyDummy(credentials.password ?? '');
          throw new ForbiddenError('auth.account_authenticates_with_your_identity_provider');
      }

      if (!isValid) {
          // 400 with its own code, not 401. The session is fine — the value typed into the dialog
          // is not. A 401 here was indistinguishable from an expired session: the client refreshed,
          // REPLAYED the failed attempt (spending the budget twice) and signed the user out with
          // the dialog still on screen (QA A-01). The literal Spanish sentences are gone too.
          throw new BadRequestError(
              twoFactorEnabled ? 'auth.step_up_incorrect_code' : 'auth.step_up_incorrect_password',
              {},
              'STEP_UP_INVALID_CREDENTIALS',
          );
      }

      // Only a successful challenge clears the budget, so failures keep accumulating.
      await this.atomicCache.reset(AuthService.stepUpAttemptKey(userId));

      // Returned to the controller, which delivers it as an httpOnly cookie. It is deliberately
      // NOT part of the HTTP response body — see StepUpGuard.
      return this.mintStepUpToken(userId, scope, currentToken);
  }

  /**
   * Sign a step-up proof for `scope`, carrying forward the caller's still-valid reusable grants.
   *
   * The proof lives in a single cookie. Minting one for scope B used to overwrite the proof for
   * scope A, so a screen that needs both asked for the password again every time it alternated
   * (QA A-02). Carried grants keep their ORIGINAL expiry — re-authenticating for B never extends
   * how long A stays authorised — and single-use scopes are never carried.
   */
  private mintStepUpToken(
      userId: string,
      scope: StepUpScope,
      currentToken?: string,
  ): { stepUpToken: string; maxAgeMs: number } {
      const nowSec = Math.floor(Date.now() / 1000);
      const previous = this.readStepUpClaims(currentToken, userId);
      const grants = carriedGrants(previous, nowSec);
      delete grants[scope];

      const stepUpToken = this.jwtService.sign(
          {
              sub: userId,
              stepup: true,
              scope,
              jti: crypto.randomUUID(),
              ...(Object.keys(grants).length ? { grants } : {}),
          },
          {
              secret: AuthConfig.JWT_STEP_UP_SECRET,
              // The lifetime `STEP_UP_TOKEN_TTL` gives its cookie, by the same parser, in seconds.
              expiresIn: wholeSeconds(parseDuration(AuthConfig.JWT_STEP_UP_EXPIRATION)),
              // A distinct audience prevents a step-up token from ever being accepted by the
              // access-token path (and vice versa) even if the secrets were misconfigured.
              issuer: 'virtex-api',
              audience: 'virtex-step-up',
          },
      );
      return { stepUpToken, maxAgeMs: AuthConfig.STEP_UP_TOKEN_TTL };
  }

  /** The claims of the caller's current proof, or null when there is none it may build on. */
  private readStepUpClaims(token: string | undefined, userId: string): StepUpClaims | null {
      if (!token) return null;
      try {
          const claims = this.jwtService.verify<StepUpClaims>(token, {
              secret: AuthConfig.JWT_STEP_UP_SECRET,
              issuer: 'virtex-api',
              audience: 'virtex-step-up',
          });
          return claims.stepup && claims.sub === userId ? claims : null;
      } catch {
          return null;
      }
  }

  /**
   * Whether the caller ALREADY holds a valid step-up proof for a scope.
   *
   * This is what makes federated re-authentication usable. The IdP round-trip is a full page
   * navigation, so the closure the client wanted to run does not survive it — but the proof
   * does, as an httpOnly cookie the client cannot read. Without a way to ask, the client would
   * prompt again on return and send the user back to the IdP in a loop.
   *
   * Deliberately does NOT consume a single-use token: `StepUpGuard` burns the jti on the guarded
   * route, and burning it here would spend the proof on the question rather than the action.
   */
  async verifyStepUpToken(
      token: string | undefined,
      userId: string,
      scope: StepUpScope,
  ): Promise<{ valid: boolean; expiresInMs: number }> {
      const claims = this.readStepUpClaims(token, userId);
      const nowSec = Math.floor(Date.now() / 1000);
      if (!claims || !stepUpCovers(claims, scope, nowSec)) {
          return { valid: false, expiresInMs: 0 };
      }

      // A single-use proof spent by `StepUpGuard` is still a structurally valid, unexpired JWT, so
      // the checks above pass for the ten minutes the cookie lives. Reporting it as held sent the
      // client straight to the guarded call with no prompt, where the guard answers 401
      // `step_up_token_already_used` — and since the status still said "held", the retry did the
      // same, so the action (open the billing portal, approve payroll…) could not be performed at
      // all until the cookie expired. A consumed jti is reported as not held, so the client
      // prompts for a fresh proof. Non-destructive: the question must not spend the token.
      if (SINGLE_USE_SCOPES.has(scope) && await this.atomicCache.isClaimed(`stepup_jti:${claims.jti}`)) {
          return { valid: false, expiresInMs: 0 };
      }

      const expSec = claims.scope === scope ? claims.exp : (claims.grants?.[scope] ?? claims.exp);
      return { valid: true, expiresInMs: Math.max((expSec ?? 0) * 1000 - Date.now(), 0) };
  }

  /**
   * Describe the step-up challenge for a user, so the client knows which factor to collect.
   *
   * Deliberately reports only the *kind* of factor. It is called with a valid session, so it
   * reveals nothing an attacker holding that session could not already discover, and it never
   * leaks whether a password exists for an account that has 2FA on.
   */
  async describeStepUpChallenge(
      userId: string,
  ): Promise<{ factor: StepUpFactor; ssoStartPath?: string; idpName?: string }> {
      const user = await this.usersService.findUserByIdForAuth(userId);
      if (user?.security?.isTwoFactorEnabled) return { factor: 'otp' };
      if (user?.security?.passwordHash) return { factor: 'password' };

      // No local credential. If the account is federated, the identity provider IS the factor —
      // it is the one that authenticated this person in the first place, and it can be asked to
      // do so again with `prompt=login`. Returning 'none' here is what dead-ended every SSO
      // account: the client showed an "enrol a second factor" prompt for an action that itself
      // required a second factor.
      if (user) {
          // Resolved ONCE. The provider is named so the prompt can say where the user is being
          // sent — "Continue" with no destination is exactly the redirect people are taught not
          // to accept — and the organization's IdP takes precedence over a social provider.
          const enterprise = await this.enterpriseSsoService.discoverByEmail(user.email);
          if (enterprise) {
              return {
                  factor: 'sso',
                  ssoStartPath: '/auth/step-up/sso',
                  idpName: enterprise.idpName,
              };
          }
          if (user.authProvider && this.oidcProviderService.isProviderConfigured(user.authProvider)) {
              const labels: Record<string, string> = { google: 'Google', microsoft: 'Microsoft' };
              return {
                  factor: 'sso',
                  ssoStartPath: '/auth/step-up/sso',
                  idpName: labels[user.authProvider] ?? user.authProvider,
              };
          }
      }

      return { factor: 'none' };
  }

  /**
   * Whether the account can be re-authenticated against an identity provider.
   *
   * Enterprise SSO first (resolved from the organization's configured IdP by verified email
   * domain), then a social provider recorded on the user at sign-up. Either is a real factor: the
   * user proves possession of an account at a provider we already trust for this identity.
   */
  /** Load the full user record for a step-up decision that needs fields the principal omits. */
  async findUserForStepUp(userId: string): Promise<User | null> {
      return this.usersService.findUserByIdForAuth(userId);
  }

  async hasFederatedIdentity(user: User): Promise<boolean> {
      if (await this.enterpriseSsoService.discoverByEmail(user.email)) return true;
      return Boolean(
          user.authProvider && this.oidcProviderService.isProviderConfigured(user.authProvider),
      );
  }

  /**
   * Mint a step-up token after the identity provider has re-authenticated the user.
   *
   * Called only from the SSO step-up callback, which has already validated the IdP's response —
   * state, PKCE, nonce, signature — and confirmed that the returned subject is the signed-in user.
   * It is deliberately separate from `createStepUpToken` so the two proofs cannot be confused: no
   * request body reaches this path, so there is nothing a caller could supply to reach it.
   */
  issueStepUpTokenAfterFederatedReauth(
      userId: string,
      scope: StepUpScope,
      currentToken?: string,
  ): { stepUpToken: string; maxAgeMs: number } {
      return this.mintStepUpToken(userId, scope, currentToken);
  }

  /**
   * Rate-limit re-authentication attempts.
   *
   * The counter is incremented BEFORE the factor is verified, so an attempt that fails or throws
   * still consumes budget. Reading the counter and then writing `attempts + 1` afterwards would
   * let a burst of parallel guesses all observe the same low count.
   */
  private async assertWithinStepUpAttemptBudget(userId: string): Promise<void> {
      const key = AuthService.stepUpAttemptKey(userId);
      const attempts = await this.incrementAttempts(key, AuthService.STEP_UP_WINDOW_MS);

      if (attempts > AuthService.STEP_UP_MAX_ATTEMPTS) {
          this.logger.warn(
              { event: 'step_up_rate_limited', userId },
              '[SECURITY] Step-up re-authentication rate limit reached',
          );
          throw new ForbiddenError('auth.too_many_verification_attempts_wait_minutes');
      }
  }

  /**
   * Count one attempt and return the new total, atomically.
   *
   * The counter is the whole brute-force control, so a read-then-write would let a burst of
   * parallel guesses all observe the same low count. `AtomicCacheService` performs a Redis `INCR`
   * with `PEXPIRE` on first use, so the window starts at the first attempt rather than sliding
   * forward with every one.
   *
   * This used to reach into `cacheManager.store` for a client itself — a property cache-manager 7
   * does not expose — so the atomic branch was never taken and the budget was, in practice, per
   * process. Centralising it also means the service refuses to boot a deployment where no shared
   * client exists, instead of silently approximating one.
   */
  private async incrementAttempts(key: string, windowMs: number): Promise<number> {
      return this.atomicCache.increment(key, windowMs);
  }
}
