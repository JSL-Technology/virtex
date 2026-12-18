import { Injectable, Logger } from '@nestjs/common';
import { Repository } from 'typeorm';
import { generateSecret, generateSync, generateURI, verifySync } from 'otplib';
import { User } from '../../users/entities/user.entity/user.entity';
import { CryptoUtil } from '../../shared/utils/crypto.util';
import { UserCacheService } from '../modules/user-cache.service';
import { UserSecurity } from '../../users/entities/user-security.entity';
import * as crypto from 'crypto';
import { ConfigService } from '@nestjs/config';
import { PasswordService } from './password.service';
import { AuthConfig } from '../auth.config';
import { UserIdentity } from '../interfaces/authenticated-user.interface';
import { BadRequestError, UnauthorizedError } from '../../i18n/localized.exception';
import { returnedRows } from '../../shared/database/returned-rows';
import { InjectTenantRepository } from '../../shared/tenancy/tenant-unit-of-work';

@Injectable()
export class TwoFactorAuthService {
  private readonly logger = new Logger(TwoFactorAuthService.name);

  constructor(
    @InjectTenantRepository(User) private readonly userRepository: Repository<User>,
    @InjectTenantRepository(UserSecurity) private readonly userSecurityRepository: Repository<UserSecurity>,
    private readonly cryptoUtil: CryptoUtil,
    private readonly userCacheService: UserCacheService,
    private readonly configService: ConfigService,
    private readonly passwordService: PasswordService,
  ) {}

  /**
   * Checks if 2FA is enabled for a user, fetching the security entity if necessary.
   */
  async isTwoFactorEnabled(user: UserIdentity): Promise<boolean> {
    const security = user.security || await this.ensureSecurityEntity(user);
    return security.isTwoFactorEnabled;
  }

  /**
   * Begin TOTP enrolment.
   *
   * A-5 FIX: the candidate secret is staged in `pendingTwoFactorSecret` and the call is refused
   * outright when 2FA is already active.
   *
   * Previously this wrote directly into `twoFactorSecret` with no check on
   * `isTwoFactorEnabled`, and the endpoint required nothing but a valid session. An attacker
   * with a hijacked session could therefore replace the secret of an account that already had
   * 2FA on: the flag stayed true, so the owner's authenticator stopped matching and they were
   * locked out of their own account without any confirmation step ever running.
   *
   * Re-enrolling a new device is still possible — via disable (which requires step-up plus the
   * current second factor) followed by enrol.
   */
  async generateTwoFactorSecret(user: UserIdentity) {
    const security = await this.ensureSecurityEntity(user);

    if (security.isTwoFactorEnabled) {
      throw new BadRequestError('auth.two_step_verification_already_turn_off');
    }

    const secret = generateSecret();
    const appName = this.configService.get<string>('APP_NAME') || 'Virtex';
    const otpauthUrl = generateURI({ issuer: appName, label: user.email, secret, period: AuthConfig.TOTP_STEP_SECONDS });

    security.pendingTwoFactorSecret = this.cryptoUtil.encrypt(secret);
    await this.userSecurityRepository.save(security);

    return { secret, otpauthUrl };
  }

  /**
   * Pure verification of TOTP code (or Backup Code) without side effects.
   * Used for Step-up Authentication / Sudo Mode.
   */
  async verifyCode(user: UserIdentity, code: string): Promise<boolean> {
      const normalized = (code ?? '').trim().toUpperCase();
      if (!normalized) return false;

      // Backup codes are issued as XXXX-XXXX; TOTP is exactly six digits. Routing on the exact
      // shape rather than on "length > 6" means a mistyped 7-digit TOTP is rejected as a TOTP
      // instead of being silently sent down the backup-code path.
      const isTotpShaped = /^\d{6}$/.test(normalized);
      if (!isTotpShaped) {
          return this.verifyBackupCode(user, normalized);
      }

      const security = user.security || await this.ensureSecurityEntity(user);

      if (!security.isTwoFactorEnabled || !security.twoFactorSecret) {
          return false;
      }

      try {
          const decryptedSecret = this.cryptoUtil.decrypt(security.twoFactorSecret);
          return await this.verifyTotpWithReplayProtection(security, decryptedSecret, normalized);
      } catch {
          return false;
      }
  }

  /**
   * A-6 FIX: verify a TOTP code and burn the time-step it belongs to.
   *
   * A code remains valid for its whole 30-second step (plus the configured skew window), so
   * without recording what has been spent the same six digits can be replayed repeatedly inside
   * that window. That matters here beyond login: step-up re-authentication accepts the same code to
   * authorise sensitive operations, so one observed code could authorise several of them.
   * NIST SP 800-63B §5.1.4.2 requires the verifier to reject an already-used OTP.
   *
   * The step is persisted with a conditional UPDATE, so two concurrent requests presenting the
   * same code cannot both win: exactly one row update succeeds.
   */
  private async verifyTotpWithReplayProtection(
      security: UserSecurity,
      secret: string,
      code: string,
  ): Promise<boolean> {
      const window = AuthConfig.TOTP_WINDOW;
      const stepSeconds = AuthConfig.TOTP_STEP_SECONDS;
      const currentStep = Math.floor(Date.now() / 1000 / stepSeconds);

      // Identify which step within the accepted window this code belongs to.
      let matchedStep: number | null = null;
      for (let offset = -window; offset <= window; offset++) {
          const candidateStep = currentStep + offset;
          // The epoch (in seconds) and the step are passed explicitly for each candidate: generating
          // with the defaults would produce the CURRENT step's code every time, and the drift
          // window would do nothing.
          const expected = generateSync({ secret, epoch: candidateStep * stepSeconds, period: stepSeconds });
          // Constant-time comparison: both operands are fixed-length numeric strings.
          if (expected.length === code.length &&
              crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(code))) {
              matchedStep = candidateStep;
              break;
          }
      }

      if (matchedStep === null) return false;

      const lastStep = security.lastTotpStep != null ? Number(security.lastTotpStep) : null;
      if (lastStep !== null && matchedStep <= lastStep) {
          // Already spent (or an older step being replayed).
          return false;
      }

      // Atomic claim: only the first request to burn this step succeeds.
      const claim = await this.userSecurityRepository
          // tenant-scope-guard-allow: credenciales de la propia cuenta (`user_security`), en el camino
          // de autenticación, antes de que exista contexto de inquilino.
          .createQueryBuilder()
          .update(UserSecurity)
          .set({ lastTotpStep: String(matchedStep) })
          .where('id = :id', { id: security.id })
          .andWhere('(last_totp_step IS NULL OR last_totp_step < :step)', { step: matchedStep })
          .execute();

      if (!claim.affected) return false;

      security.lastTotpStep = String(matchedStep);
      return true;
  }

  /**
   * Verify a user's account password.
   *
   * Lives here rather than in the guard so that the step-up path keeps depending only on
   * services every module that uses it can already resolve. Injecting UsersService into the guard
   * would have broken RolesModule at runtime, since it imports AuthModule but not UsersModule —
   * a failure that only appears when the route is actually hit.
   *
   * @returns false when the account has no local password (a pure SSO identity), so the caller
   *          can decide the policy rather than having it silently succeed.
   */
  async verifyAccountPassword(userId: string, password: string): Promise<boolean> {
      // tenant-scope-guard-allow: la propia cuenta del llamante, por su id de sesión.
      const user = await this.userRepository.findOne({
          where: { id: userId },
          relations: ['security'],
      });

      const hash = user?.security?.passwordHash;
      if (!hash) return false;

      return this.passwordService.verify(hash, password);
  }

  /** Whether the account can be challenged for a password at all (federated identities cannot). */
  async hasLocalPassword(userId: string): Promise<boolean> {
      // tenant-scope-guard-allow: la propia cuenta del llamante, por su id de sesión.
      const user = await this.userRepository.findOne({
          where: { id: userId },
          relations: ['security'],
      });
      return Boolean(user?.security?.passwordHash);
  }

  /**
   * Bind a verified TOTP authenticator to the account.
   *
   * Re-authentication is NOT performed here. `StepUpGuard` with `StepUpScope.ENABLE_2FA` already
   * proved the caller's identity with the strongest factor the account holds, and did so before
   * this method was reached — that is the whole point of having one step-up mechanism.
   *
   * Asking for the password a second time was not defence in depth, it was a second, weaker
   * gate that made the feature unusable:
   *
   *   - The settings screen calls this AFTER completing step-up, so it had no password to send
   *     and passed an empty string. `@IsNotEmpty()` on the DTO then rejected every request with
   *     400 before the service ran, and the client rendered that as "invalid code" — so nobody,
   *     on any account, could enable 2FA from the product.
   *   - A federated identity has no `passwordHash` at all, so even with the client fixed this
   *     threw `BadRequestException` for every SSO and social account. Enabling a second factor
   *     is exactly what those accounts need in order to stop depending on the IdP.
   *
   * The protection the password was there to provide (an attacker with a stolen session binding
   * their own authenticator) is provided by the step-up guard, which demands a fresh credential
   * and burns the token on first use — see SINGLE_USE_SCOPES.
   */
  async enableTwoFactor(user: UserIdentity, token: string) {
    // tenant-scope-guard-allow: relectura fresca de la propia cuenta antes de tocar su 2FA.
    const freshUser = await this.userRepository.findOne({
        where: { id: user.id },
        relations: ['security'],
    });

    if (!freshUser?.security?.pendingTwoFactorSecret) {
      throw new BadRequestError('auth.two_step_verification_setup_has_not');
    }

    // Validate against the STAGED secret. Only once the user has proved they can generate a
    // correct code is it promoted to the live secret — so an abandoned or hostile enrolment
    // never displaces a working authenticator.
    const decryptedSecret = this.cryptoUtil.decrypt(freshUser.security.pendingTwoFactorSecret);
    const isValid = verifySync({ token, secret: decryptedSecret, period: AuthConfig.TOTP_STEP_SECONDS }).valid;
    if (!isValid) {
      throw new UnauthorizedError('auth.invalid_2_fa_token');
    }

    freshUser.security.twoFactorSecret = freshUser.security.pendingTwoFactorSecret;
    freshUser.security.pendingTwoFactorSecret = null;
    freshUser.security.isTwoFactorEnabled = true;
    // Start the replay window fresh for the newly bound authenticator.
    freshUser.security.lastTotpStep = null;

    const { codes, hashedCodes } = await this.createBackupCodes();
    freshUser.security.backupCodes = hashedCodes;

    await this.userSecurityRepository.save(freshUser.security);
    await this.userCacheService.clearUserSession(user.id);

    return { messageKey: 'auth.2_fa_enabled_successfully', backupCodes: codes };
  }

  async disableTwoFactor(user: UserIdentity) {
      // tenant-scope-guard-allow: relectura fresca de la propia cuenta antes de tocar su 2FA.
      const freshUser = await this.userRepository.findOne({
        where: { id: user.id },
        relations: ['security']
      });

      if (freshUser && freshUser.security) {
          // Use update to force nulls/false
          // `update`, not `save`: this is a partial write of explicit nulls, which is exactly
          // what `save`'s DeepPartial type refuses — and `save` would also have re-inserted the
          // fields it was not given.
          await this.userSecurityRepository.update(freshUser.security.id, {
              isTwoFactorEnabled: false,
              twoFactorSecret: null,
              // Clear the staged secret too, otherwise a stale enrolment started earlier could
              // be confirmed after the user had deliberately turned 2FA off.
              pendingTwoFactorSecret: null,
              lastTotpStep: null,
              backupCodes: null
          });
      }

      await this.userCacheService.clearUserSession(user.id);
      return { messageKey: 'auth.2_fa_disabled_successfully' };
  }

  // 10/10 SECURITY: Backup Codes Management
  async generateBackupCodes(user: UserIdentity) {
      const security = await this.ensureSecurityEntity(user);

      if (!security.isTwoFactorEnabled) {
          throw new BadRequestError('auth.cannot_generate_backup_codes_if_2_fa_not');
      }

      const { codes, hashedCodes } = await this.createBackupCodes();

      security.backupCodes = hashedCodes;
      await this.userSecurityRepository.save(security);

      return { codes };
  }

  async verifyBackupCode(user: UserIdentity, code: string): Promise<boolean> {
      const security = user.security || (await this.ensureSecurityEntity(user));

      if (!security.backupCodes || security.backupCodes.length === 0) {
          return false;
      }

      // Check against all hashed codes
      // This is O(N) where N is small (e.g., 10). Acceptable.
      for (const hashedCode of security.backupCodes) {
          // The arguments were previously swapped (verify(code, hashedCode)). PasswordService's
          // signature is verify(hash, plain), so argon2 received the plaintext code where it
          // expected an encoded hash, failed to parse it, and threw — meaning backup codes never
          // worked at all and surfaced as a 500 rather than "invalid code".
          if (await this.passwordService.verify(hashedCode, code)) {
              return this.burnBackupCode(security, hashedCode);
          }
      }

      return false;
  }

  /**
   * Spend one backup code, atomically.
   *
   * This used to be `filter` then `save`: read the array, remove the entry, write the array back.
   * Two requests presenting the SAME code concurrently both read a list containing it, both
   * matched, and both returned true — a single-use credential used twice. The window is small and
   * entirely reachable: a backup code is what somebody types when their phone is gone, and a
   * double-submitted form or a retried request hits it. The last write also wins wholesale, so a
   * code spent on the losing branch comes back.
   *
   * Two lines away, `verifyTotpWithReplayProtection` solves exactly this problem with a
   * conditional UPDATE and says why. Same problem, same answer: the update only succeeds if the
   * code is still in the array, and `affected === 1` is what proves this caller is the one that
   * spent it.
   *
   * The removal is PostgreSQL's own operation on the stored value, so the read and the write are
   * one statement and no version of the array travels through the application. `backup_codes` is
   * `jsonb`, hence the `jsonb_array_elements` rebuild rather than `array_remove`, and `@>` in the
   * WHERE clause is the guard: if another request already spent the code, the row does not match
   * and nothing is returned.
   */
  private async burnBackupCode(security: UserSecurity, hashedCode: string): Promise<boolean> {
      const spentRows = returnedRows<{ id: string }>(await this.userSecurityRepository.query(
          `
          UPDATE "user_security"
             SET "backup_codes" = COALESCE(
                   (SELECT jsonb_agg(elem)
                      FROM jsonb_array_elements("backup_codes") AS elem
                     WHERE elem <> to_jsonb($2::text)),
                   '[]'::jsonb)
           WHERE "id" = $1
             AND "backup_codes" @> jsonb_build_array($2::text)
          RETURNING "id"
          `,
          [security.id, hashedCode],
      ));

      const spent = spentRows.length === 1;

      if (spent) {
          // Keep the in-memory copy consistent for anything that reads it after this call.
          security.backupCodes = (security.backupCodes ?? []).filter((c) => c !== hashedCode);
          await this.userCacheService.clearUserSession(security.userId);
      } else {
          this.logger.warn(
              { event: 'backup_code_double_spend_blocked', userId: security.userId },
              '[SECURITY] A backup code was presented twice concurrently; the second attempt was refused',
          );
      }

      return spent;
  }

  private async createBackupCodes(): Promise<{ codes: string[], hashedCodes: string[] }> {
      const codes: string[] = [];
      const hashedCodes: string[] = [];

      for (let i = 0; i < 10; i++) {
          const code = crypto.randomBytes(4).toString('hex').toUpperCase(); // 8 chars
          // Format: XXXX-XXXX
          const formattedCode = `${code.slice(0, 4)}-${code.slice(4)}`;
          codes.push(formattedCode);
          hashedCodes.push(await this.passwordService.hash(formattedCode));
      }

      return { codes, hashedCodes };
  }

  private async ensureSecurityEntity(user: UserIdentity): Promise<UserSecurity> {
      const security = user.security;

      if (!security) {
          // tenant-scope-guard-allow: relectura fresca de la propia cuenta antes de tocar su 2FA.
          const freshUser = await this.userRepository.findOne({ where: { id: user.id }, relations: ['security'] });
          if (!freshUser) throw new UnauthorizedError('auth.user_not_found');
          if (freshUser.security) return freshUser.security;
      } else {
          return security;
      }

      // Abstraction: Delegate creation to a safe method
      return this.safeCreateSecurity(user.id);
  }

  /**
   * Safely creates the security entity, handling race conditions via DB constraints.
   */
  private async safeCreateSecurity(userId: string): Promise<UserSecurity> {
      try {
           // tenant-scope-guard-allow: `user_security` de la propia cuenta; no lleva empresa.
           await this.userSecurityRepository.createQueryBuilder()
              .insert()
              .into(UserSecurity)
              .values({ userId, isTwoFactorEnabled: false })
              .orIgnore() // Handle race condition: if exists, do nothing
              .execute();
      } catch (e) {
          // Fallback if orIgnore fails for some provider-specific reason, though unlikely with Postgres
      }

      const security = await this.userSecurityRepository.findOne({ where: { userId } });
      if (!security) {
          throw new Error('Failed to ensure security entity');
      }
      return security;
  }
}
