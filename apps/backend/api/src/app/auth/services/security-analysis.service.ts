import { Injectable, Logger } from '@nestjs/common';
import { IsNull, Not, Repository } from 'typeorm';
import * as Bowser from 'bowser';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { GeoService } from '../../geo/geo.service';
import { AuditTrailService } from '../../audit/audit.service';
import { AuthConfig } from '../auth.config';
import { User } from '../../users/entities/user.entity/user.entity';
import { VerificationType } from '../entities/verification-code.entity';
import { VerificationCodeStore } from './verification-code-store';
import { UserSecurity } from '../../users/entities/user-security.entity';
import { RefreshToken } from '../entities/refresh-token.entity';
import { UsersService } from '../../users/users.service';
import { TwoFactorAuthService } from './two-factor-auth.service';
import { returnedRows } from '../../shared/database/returned-rows';
import { InjectTenantRepository, TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';

@Injectable()
export class SecurityAnalysisService {
  private readonly logger = new Logger(SecurityAnalysisService.name);

  constructor(
    private readonly geoService: GeoService,
    private readonly auditService: AuditTrailService,
    private readonly usersService: UsersService,
    private readonly codes: VerificationCodeStore,
    @InjectTenantRepository(UserSecurity)
    private readonly userSecurityRepository: Repository<UserSecurity>,
    @InjectTenantRepository(RefreshToken)
    private readonly refreshTokenRepository: Repository<RefreshToken>,
    private readonly eventEmitter: EventEmitter2,
    private readonly twoFactorAuthService: TwoFactorAuthService,
    // Where a person was last seen is in their own session rows, read as them
    // (`RefreshTokenRowSecurity1790201500000`).
    private readonly db: TenantUnitOfWork,
  ) {}

  /**
   * Checks for "Impossible Travel" anomalies based on the user's last login IP.
   * Emits a 'security.suspicious_travel' event when suspicious speed is detected,
   * rather than blocking login — avoids false positives from VPN or flights.
   */
  async checkImpossibleTravel(userId: string, currentIp?: string): Promise<void> {
    if (!currentIp || !userId) return;

    // The previous location comes from the SESSION record, not from the audit log.
    //
    // This check could never fire before. It read `auditService.getLastLogin().ipAddress`, but
    // the login listener records the address inside `new_value.ipAddressMasked` and passes only
    // six arguments to `record()` — whose seventh parameter is `ipAddress` — so the column was
    // always NULL and the guard returned on its first line. Even had it been populated, the
    // stored value is masked (`186.19.*.*`), which no geolocation database can resolve.
    //
    // `refresh_tokens` already stores the resolved country, city and coordinates for every
    // session, written from the real address at sign-in and never afterwards. It is the correct
    // source: it exists, it is accurate, and using it adds no new personal data anywhere.
    const previous = await this.lastKnownLocation(userId);
    if (!previous) return;

    const currentLocation = this.geoService.getLocation(currentIp);

    if (currentLocation.ll && previous.ll) {
      const [currentLat, currentLon] = currentLocation.ll;
      const [lastLat, lastLon] = previous.ll;

      const distanceKm = this.geoService.calculateDistance(lastLat, lastLon, currentLat, currentLon);
      const timeDiffHours = (Date.now() - previous.at.getTime()) / (1000 * 60 * 60);

      // Avoid division by zero
      const safeTimeDiff = timeDiffHours < 0.01 ? 0.01 : timeDiffHours;

      const speed = distanceKm / safeTimeDiff;

      const maxSpeed = AuthConfig.IMPOSSIBLE_TRAVEL_MAX_SPEED;
      const minDistance = AuthConfig.IMPOSSIBLE_TRAVEL_MIN_DISTANCE;

      if (distanceKm > minDistance && speed > maxSpeed) {
        this.logger.warn(
          { event: 'impossible_travel', userId, distanceKm: Math.round(distanceKm), speedKmh: Math.round(speed) },
          `[SECURITY] Suspicious travel detected for user ${userId}. ` +
          `Distance: ${distanceKm.toFixed(2)} km, Time: ${timeDiffHours.toFixed(2)} h, Speed: ${speed.toFixed(2)} km/h.`,
        );
        // The raw addresses are deliberately NOT in the payload: listeners persist and email
        // this, and the country pair is what a human needs to judge the alert.
        this.eventEmitter.emit('security.suspicious_travel', {
          userId,
          speed: speed.toFixed(2),
          distanceKm: distanceKm.toFixed(2),
          fromCountry: previous.country,
          toCountry: currentLocation.country,
          at: new Date().toISOString(),
        });
      }
    }
  }

  /**
   * Validates a 2FA code (TOTP or SMS).
   *
   * TOTP verification is delegated to `TwoFactorAuthService.verifyCode`, which burns the accepted
   * time-step. This method used to call `authenticator.verify()` directly, so the login path had
   * NO replay protection while the step-up path did — two implementations of the same check with
   * different security properties, and the weaker one on the more exposed route.
   *
   * What that allowed, concretely: a code observed once (a phishing proxy, a shoulder-surf, an
   * infostealer reading the authenticator screen) stayed usable for the remainder of its 30-second
   * step at `POST /auth/login`; and because the login path never advanced `last_totp_step`, the
   * same six digits could then be spent AGAIN to authorise a step-up action. It also made
   * `AUTH_TOTP_WINDOW` dead configuration here, since `authenticator.verify` defaults to a window
   * of zero and the drift tolerance operators had configured simply did not apply.
   * (NIST SP 800-63B §5.1.4.2: the verifier shall reject an already-used OTP.)
   */
  async validateTwoFactorCode(user: User, code: string): Promise<boolean> {
    let isValid2FA = false;

    // 1. Try TOTP (Authenticator App) if secret exists
    if (user.security?.twoFactorSecret) {
      isValid2FA = await this.twoFactorAuthService.verifyCode(user, code);
    }

    // 2. If not valid via TOTP, try the SMS code, as the person. Its attempts are counted by the
    // database and bounded (H-08: NIST SP 800-63B §5.2.2; OWASP ASVS 2.2.4; CWE-307): the throttle
    // guard is a coarse defence, the per-challenge counter the fine-grained one. A code that ran out
    // of attempts or expired is removed, and the caller (mfa-orchestrator) answers Unauthorized.
    if (!isValid2FA) {
      isValid2FA = (await this.codes.redeem(VerificationType.LOGIN_2FA, { person: user.id }, code)) === 'valid';
    }

    return isValid2FA;
  }

  /**
   * Where this user was last seen, from the session records.
   *
   * Only rows that actually carry coordinates are considered: a session opened from an address
   * the geolocation database does not know contributes nothing, and treating "unknown" as a
   * position would manufacture the very alert this is meant to raise honestly.
   */
  private async lastKnownLocation(
    userId: string,
  ): Promise<{ ll: [number, number]; country: string | null; at: Date } | null> {
    const row = await this.db.withinPerson(userId, () =>
      this.refreshTokenRepository.findOne({
        where: { userId, latitude: Not(IsNull()), longitude: Not(IsNull()) },
        order: { lastActiveAt: 'DESC' },
        select: ['latitude', 'longitude', 'country', 'lastActiveAt', 'createdAt'],
      }),
    );

    if (!row || row.latitude === null || row.longitude === null) return null;
    return {
      ll: [Number(row.latitude), Number(row.longitude)],
      country: row.country ?? null,
      at: row.lastActiveAt ?? row.createdAt,
    };
  }


  /**
   * Lightweight User Agent Parser.
   * Uses 'bowser' (MIT) to safely parse user agent strings.
   * Returns generic names for fuzzy matching (e.g. 'Chrome' instead of 'Chrome 120.0.1')
   */
  parseUserAgent(userAgent: string): { browser: string; os: string; deviceType: string } {
    if (!userAgent) return { browser: 'Unknown', os: 'Unknown', deviceType: 'Unknown' };

    try {
      const parsed = Bowser.parse(userAgent);
      // We explicitly ignore version numbers for fuzzy matching to avoid false positives on auto-updates
      // I-15 FIX: also return deviceType (desktop/mobile/tablet) so refresh_tokens.device_type
      // is populated instead of always being null.
      return {
        browser: parsed.browser.name || 'Unknown',
        os: parsed.os.name || 'Unknown',
        deviceType: parsed.platform?.type || 'Unknown',
      };
    } catch (error) {
      this.logger.warn(`Failed to parse User Agent: ${userAgent}`);
      return { browser: 'Unknown', os: 'Unknown', deviceType: 'Unknown' };
    }
  }

  /**
   * Count one failed authentication attempt and lock the account once the budget is spent.
   *
   * The increment is done by the DATABASE, not by reading a value into memory and writing back
   * `value + 1`. The read-modify-write version lost increments under exactly the conditions the
   * counter exists for: a credential-stuffing run fires attempts in parallel, every one of them
   * reads the same count, and they all write the same number — so a burst of fifty guesses could
   * register as one. Worse, `usersService.save(user)` persisted the whole entity graph, so two
   * concurrent failures could also clobber unrelated fields of `user_security`.
   *
   * A single UPDATE with `failed_login_attempts = failed_login_attempts + 1` is atomic per row,
   * and the lockout is applied in the same statement so there is no window between passing the
   * threshold and being locked.
   */
  async handleFailedLoginAttempt(user: User): Promise<{ lockedNow: boolean }> {
    if (!user.security) return { lockedNow: false };

    const maxAttempts = AuthConfig.MAX_FAILED_ATTEMPTS;
    const lockoutMs = AuthConfig.LOCKOUT_DURATION;

    // `was_locked` is read from the row as it was BEFORE this statement (the `FROM` subquery sees
    // the pre-update snapshot), so the caller can tell the attempt that ENGAGED the lock from the
    // ones made while it was already on. Only the first deserves an email to the owner (QA C-09);
    // the rest are the same lockout continuing.
    const [updated] = returnedRows<{
      failed_login_attempts: number;
      lockout_until: string | null;
      was_locked: boolean;
    }>(await this.userSecurityRepository.query(
      `
      UPDATE "user_security" us
         SET "failed_login_attempts" = us."failed_login_attempts" + 1,
             "lockout_until" = CASE
               WHEN us."failed_login_attempts" + 1 >= $2 THEN now() + ($3 || ' milliseconds')::interval
               ELSE us."lockout_until"
             END
        FROM (
          SELECT "id", ("lockout_until" IS NOT NULL AND "lockout_until" > now()) AS was_locked
            FROM "user_security" WHERE "id" = $1
        ) prev
       WHERE us."id" = $1 AND prev."id" = us."id"
       RETURNING us."failed_login_attempts", us."lockout_until", prev.was_locked
      `,
      [user.security.id, maxAttempts, String(lockoutMs)],
    ));

    // Keep the in-memory copy consistent with what the row now holds, so a caller that inspects
    // it after this call (the login path reports lockout state) does not see a stale value.
    if (!updated) return { lockedNow: false };
    user.security.failedLoginAttempts = Number(updated.failed_login_attempts);
    user.security.lockoutUntil = updated.lockout_until ? new Date(updated.lockout_until) : null;
    const lockedNow =
      !updated.was_locked && !!user.security.lockoutUntil && user.security.lockoutUntil > new Date();
    return { lockedNow };
  }

  /**
   * Clear the failed-attempt budget after a successful authentication.
   *
   * ## Why this is called from `TokenService` and not from the login path
   *
   * It used to be called from exactly one place — `AuthService.login`, on the branch that issues a
   * session WITHOUT a second factor. Every other way of authenticating skipped it: the 2FA branch
   * returns before reaching it, and so do WebAuthn, the federated flows and the invitation flow.
   *
   * For an account with 2FA the counter therefore only ever went up. After five typos accumulated
   * across the life of the account, `failed_login_attempts + 1 >= MAX` was permanently true, so
   * every subsequent mistype — one, ever — locked the account for fifteen minutes. The control
   * punished precisely the people who had enabled the second factor, and it did so more the longer
   * they had used it.
   *
   * It now hangs off `TokenService.generateAuthResponse`, which is the single point every
   * successful authentication passes through, so "authenticated" and "budget cleared" cannot come
   * apart again. `generate-auth-response.spec.ts` fixes that.
   *
   * ## Why the write is a conditional UPDATE
   *
   * The previous version mutated the in-memory entity and called `usersService.save(user)`, which
   * persists the whole entity graph — the same read-modify-write that `handleFailedLoginAttempt`
   * above documents having caused lost increments and clobbered neighbouring columns. Now that
   * this runs on EVERY sign-in rather than on some of them, that shape would matter far more
   * often. One statement, one row, only the two columns that are this control's business, and
   * only when there is something to clear.
   */
  async resetLoginAttempts(user: User): Promise<void> {
    const securityId = user.security?.id;
    if (!securityId) return;

    await this.userSecurityRepository.query(
      `
      UPDATE "user_security"
         SET "failed_login_attempts" = 0,
             "lockout_until" = NULL
       WHERE "id" = $1
         AND ("failed_login_attempts" <> 0 OR "lockout_until" IS NOT NULL)
      `,
      [securityId],
    );

    // Keep the in-memory copy truthful for anything that inspects it later in the request.
    if (user.security) {
      user.security.failedLoginAttempts = 0;
      user.security.lockoutUntil = null;
    }
  }
}
