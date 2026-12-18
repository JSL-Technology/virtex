import { Injectable, Inject, Logger } from '@nestjs/common';
import * as crypto from 'crypto';
import { Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { randomInt, randomUUID } from 'crypto';
import { User } from '../../users/entities/user.entity/user.entity';
import { VerificationCode, VerificationType } from '../entities/verification-code.entity';
import { MailService } from '../../mail/mail.service';
import { AbstractSmsProvider } from './abstract-sms.provider';
import { SecurityAnalysisService } from './security-analysis.service';
import { AuditTrailService } from '../../audit/audit.service';
import { ActionType } from '../../audit/entities/audit-log.entity';
import { TokenService } from './token.service';
import { UsersService } from '../../users/users.service';
import { UserSecurity } from '../../users/entities/user-security.entity';
import { TwoFactorAuthService } from './two-factor-auth.service';
import { FrontendUrlService } from '../../mail/frontend-url.service';
import { SmsAbuseGuardService } from './sms-abuse.guard.service';
import { AuthConfig } from '../auth.config';
import { BadRequestError, InternalServerError, ServiceUnavailableError, UnauthorizedError, isLocalizedError } from '../../i18n/localized.exception';
import { I18nService } from '../../i18n/i18n.service';
import { DEFAULT_LANGUAGE, matchLanguage } from '@virtex/shared/types';
import { currentLanguage } from '../../i18n/request-locale';
import { InjectTenantRepository } from '../../shared/tenancy/tenant-unit-of-work';

/** A stable, non-identifying handle for a verification destination, for logs. */
function hashTarget(target: string): string {
  return crypto.createHash('sha256').update(target.toLowerCase().trim()).digest('hex').slice(0, 12);
}

/**
 * Canonicalise a verification destination to the case it is stored and looked up under.
 *
 * The HTTP DTOs already do this, but the code stored against a `target` and the pre-verification
 * token's `sub` are security-relevant bindings, so the invariant is re-asserted here rather than
 * trusted to every present and future caller. Trimming and lower-casing leave an E.164 phone
 * number untouched (it carries no letters) and bring an email into one canonical form.
 */
function normalizeTarget(target: string): string {
  return typeof target === 'string' ? target.trim().toLowerCase() : target;
}

@Injectable()
export class MfaOrchestratorService {
  private readonly logger = new Logger(MfaOrchestratorService.name);

  constructor(
    @InjectTenantRepository(VerificationCode)
    private readonly verificationCodeRepository: Repository<VerificationCode>,
    @InjectTenantRepository(UserSecurity)
    private readonly userSecurityRepository: Repository<UserSecurity>,
    private readonly smsProvider: AbstractSmsProvider,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly securityAnalysisService: SecurityAnalysisService,
    private readonly auditService: AuditTrailService,
    private readonly tokenService: TokenService,
    private readonly usersService: UsersService,
    private readonly twoFactorAuthService: TwoFactorAuthService,
    private readonly mailService: MailService,
    private readonly links: FrontendUrlService,
    private readonly smsAbuseGuard: SmsAbuseGuardService,
    private readonly i18n: I18nService,
  ) {}

  async sendEmailOtp(userId: string, email: string) {
    // Only the first name is needed, for the greeting. `findOne` now requires a tenant because
    // it resolves roles, and loading an authorization graph to address an email would be absurd.
    const user = await this.usersService.findBasicById(userId);
    if (!user) throw new BadRequestError('auth.user_not_found');

    const code = randomInt(100000, 999999).toString();
    const hash = await argon2.hash(code);

    await this.verificationCodeRepository.delete({ userId, type: VerificationType.EMAIL_VERIFY });

    const verificationCode = this.verificationCodeRepository.create({
      userId,
      code: hash,
      target: email,
      type: VerificationType.EMAIL_VERIFY,
      expiresAt: new Date(Date.now() + AuthConfig.MFA_CODE_EXPIRATION),
    });

    await this.verificationCodeRepository.save(verificationCode);

    await this.mailService.sendVerificationCodeEmail(email, code, user.firstName);
  }

  async verifyEmailOtp(userId: string, code: string) {
    const record = await this.verificationCodeRepository.findOne({
      where: { userId, type: VerificationType.EMAIL_VERIFY },
    });

    if (!record) {
      throw new BadRequestError('auth.no_verification_code_found_or_expired');
    }

    if (new Date() > record.expiresAt) {
      await this.verificationCodeRepository.delete(record.id);
      throw new BadRequestError('auth.verification_code_expired');
    }

    // 10/10 SECURITY: Brute force protection for OTP
    record.attempts += 1;
    record.lastAttemptAt = new Date();

    if (record.attempts > 5) {
        await this.verificationCodeRepository.delete(record.id);
        throw new BadRequestError('auth.too_many_attempts_please_request_new_code');
    }

    await this.verificationCodeRepository.save(record);

    const isValid = await argon2.verify(record.code, code);
    if (!isValid) {
      throw new BadRequestError('auth.invalid_verification_code');
    }

    await this.verificationCodeRepository.delete(record.id);

    return { messageKey: 'auth.email_verified_successfully' };
  }

  async sendPhoneOtp(userId: string, phoneNumber: string) {
    // Authenticated, but the destination is still caller-supplied, so it spends the same budget.
    await this.smsAbuseGuard.assertMaySend(phoneNumber);

    const code = randomInt(100000, 999999).toString();
    const hash = await argon2.hash(code);

    await this.verificationCodeRepository.delete({ userId, type: VerificationType.PHONE_VERIFY });

    const verificationCode = this.verificationCodeRepository.create({
      userId,
      code: hash,
      target: phoneNumber, // Bind code to specific phone number
      type: VerificationType.PHONE_VERIFY,
      expiresAt: new Date(Date.now() + AuthConfig.MFA_CODE_EXPIRATION),
    });

    await this.verificationCodeRepository.save(verificationCode);

    await this.smsProvider.send(phoneNumber, this.verificationSms(code, currentLanguage()));
  }

  /**
   * The text of a verification SMS, in the reader's language.
   *
   * It was the English literal `Your verification code is: …` whatever language the person was
   * signing up in. The code leads, so it shows in a lock-screen preview, and the expiry follows.
   */
  private verificationSms(code: string, language: string | null | undefined): string {
    return this.i18n.translate('auth.sms.verification_code', matchLanguage(language) ?? DEFAULT_LANGUAGE, {
      code,
      app: this.configService.get<string>('APP_NAME', 'Virtex'),
      minutes: Math.round(AuthConfig.MFA_CODE_EXPIRATION / 60000),
    });
  }

  async verifyPhoneOtp(userId: string, code: string, phoneNumber: string) {
    const record = await this.verificationCodeRepository.findOne({
      where: { userId, type: VerificationType.PHONE_VERIFY },
    });

    if (!record) {
      throw new BadRequestError('auth.no_verification_code_found_or_expired');
    }

    if (new Date() > record.expiresAt) {
      await this.verificationCodeRepository.delete(record.id);
      throw new BadRequestError('auth.verification_code_expired');
    }

    // Brute-force protection — mirrors verifyEmailOtp (CWE-307, NIST SP 800-63B §5.2.2)
    record.attempts += 1;
    record.lastAttemptAt = new Date();
    if (record.attempts > 5) {
      await this.verificationCodeRepository.delete(record.id);
      throw new BadRequestError('auth.too_many_attempts_please_request_new_code');
    }
    await this.verificationCodeRepository.save(record);

    // Validate that the OTP was issued for this specific phone number (stored in `target`)
    if (record.target && record.target !== phoneNumber) {
      throw new BadRequestError('auth.invalid_phone_number_for_this_verification_code');
    }

    const isValid = await argon2.verify(record.code, code);
    if (!isValid) {
      throw new BadRequestError('auth.invalid_verification_code');
    }

    await this.usersService.update(userId, {
      phone: phoneNumber,
      isPhoneVerified: true
    });

    await this.verificationCodeRepository.delete(record.id);

    return { messageKey: 'auth.phone_number_verified_successfully' };
  }

  async sendLoginOtp(user: User) {
      const code = randomInt(100000, 999999).toString();
      const hash = await argon2.hash(code);

      await this.verificationCodeRepository.delete({ userId: user.id, type: VerificationType.LOGIN_2FA });

      await this.verificationCodeRepository.save({
          userId: user.id,
          code: hash,
          type: VerificationType.LOGIN_2FA,
          expiresAt: new Date(Date.now() + AuthConfig.MFA_CODE_EXPIRATION)
      });

      if (user.phone) {
          await this.smsProvider.send(user.phone, `Your Login Code: ${code}`);
      }
  }

  /**
   * A verification code for somebody who is not signed in yet.
   *
   * `recipient` carries what the registration wizard already knows about them — their first name,
   * the language they are reading in, the country they are signing up in. All optional: the
   * endpoint is also reached before any of it exists.
   */
  async sendPublicVerification(
    rawTarget: string,
    type: VerificationType,
    recipient: { firstName?: string; language?: string; country?: string } = {},
  ) {
    const target = normalizeTarget(rawTarget);
    const code = randomInt(100000, 999999).toString();
    const hash = await argon2.hash(code);

    await this.verificationCodeRepository.delete({ target, type });

    let magicLinkNonce: string | undefined;
    if (type === VerificationType.EMAIL_VERIFY) {
      magicLinkNonce = randomUUID();
    }

    const verificationCode = this.verificationCodeRepository.create({
      target,
      code: hash,
      type,
      payload: magicLinkNonce,
      expiresAt: new Date(Date.now() + AuthConfig.MFA_CODE_EXPIRATION),
    });

    await this.verificationCodeRepository.save(verificationCode);

    if (type === VerificationType.EMAIL_VERIFY) {
      const magicLinkToken = this.jwtService.sign(
        { email: target, nonce: magicLinkNonce, type: 'reg_email_magic_link' },
        {
          secret: this.configService.getOrThrow('JWT_SECRET'),
          expiresIn: '15m',
        },
      );
      // Was `/es/auth/register`, which has no country segment and therefore matches no route:
      // the link landed on the authenticated shell, whose guard redirected to the login page and
      // dropped `email_token` on the way. Every registration confirmation email was a dead end.
      //  Con el idioma y el país de quien se registra. Sin ellos el enlace apuntaba siempre a
      //  `/es/do/…`, así que quien se registraba en inglés recibía un correo en inglés cuyo enlace
      //  lo dejaba en una pantalla en castellano.
      const magicLinkUrl = this.links.confirmRegistrationEmail(
        magicLinkToken,
        recipient.language,
        recipient.country,
      );
      const expiresMinutes = Math.round(AuthConfig.MFA_CODE_EXPIRATION / 60000);
      try {
        //  El nombre real. Era el literal `'Usuario'`, de modo que todos los correos de
        //  verificación del producto empezaban «Hola Usuario» —en castellano, a quien había
        //  elegido inglés, y sobre una persona cuyo nombre el asistente ya había pedido.
        await this.mailService.sendRegistrationEmailVerification(
          target,
          code,
          recipient.firstName?.trim() || null,
          magicLinkUrl,
          expiresMinutes,
          recipient.language,
        );
      } catch (err) {
        // Hashed, not in the clear: the address is personal data and this is the one place the
        // module wrote one out in full.
        this.logger.error(
          { event: 'registration_email_failed', targetHash: hashTarget(target) },
          `Failed to send registration verification email: ${(err as Error).message}`,
        );
        throw new InternalServerError('auth.verification_email_could_not_sent_check');
      }
    } else if (type === VerificationType.PHONE_VERIFY) {
      // Unauthenticated, and it sends to whatever number the body carries — the exact shape of
      // SMS pumping. reCAPTCHA and a per-IP throttle do not stop it; refusing destinations the
      // product does not sell to, and capping what one campaign can cost, does.
      await this.smsAbuseGuard.assertMaySend(target);
      try {
        await this.smsProvider.send(target, this.verificationSms(code, recipient.language ?? currentLanguage()));
      } catch (err) {
        this.logger.error(
          { event: 'verification_sms_failed', targetHash: hashTarget(target) },
          `Failed to send verification SMS: ${(err as Error).message}`,
        );
        // The provider's own reason is kept when it gave one (no SMS service configured, a number
        // outside the allowed markets). Anything else is the channel being unavailable — a 503 the
        // signup screen treats as "continue with the number unverified" — not a server fault: it
        // was a 500, which is neither true nor something the screen could act on.
        if (isLocalizedError(err)) throw err;
        throw new ServiceUnavailableError('auth.verification_sms_could_not_sent_try');
      }
    }
  }

  async verifyPublicCode(rawTarget: string, type: VerificationType, code: string) {
    const target = normalizeTarget(rawTarget);
    const record = await this.verificationCodeRepository.findOne({
      where: { target, type },
    });

    if (!record) {
      throw new BadRequestError('auth.no_verification_code_found_or_expired');
    }

    if (new Date() > record.expiresAt) {
      await this.verificationCodeRepository.delete(record.id);
      throw new BadRequestError('auth.verification_code_expired');
    }

    // Brute force protection
    record.attempts += 1;
    record.lastAttemptAt = new Date();
    if (record.attempts > 5) {
      await this.verificationCodeRepository.delete(record.id);
      throw new BadRequestError('auth.too_many_attempts_please_request_new_code');
    }
    await this.verificationCodeRepository.save(record);

    const isValid = await argon2.verify(record.code, code);
    if (!isValid) {
      throw new BadRequestError('auth.invalid_verification_code');
    }

    await this.verificationCodeRepository.delete(record.id);

    // Key separation: pre-verification tokens use their own secret (NIST SP 800-57 §5.2, CWE-321)
    const preVerifiedToken = this.jwtService.sign(
      { sub: target, verType: type, type: 'VERIFICATION_PRE_VERIFIED' },
      { secret: AuthConfig.JWT_PREVERIFY_SECRET, expiresIn: '30m' },
    );

    return { messageKey: 'auth.verified_successfully', preVerifiedToken };
  }

  async confirmEmailMagicLink(token: string): Promise<{ preVerifiedToken: string }> {
    let payload: { email: string; nonce: string; type: string };

    try {
      // session-revocation-allow: an EMAIL MAGIC LINK. It proves control of an inbox and is
      // exchanged for a pre-verified token; it is not a session and grants no access on its own.
      payload = this.jwtService.verify(token, {
        secret: this.configService.getOrThrow('JWT_SECRET'),
      });
    } catch {
      throw new BadRequestError('auth.verification_link_has_expired_invalid');
    }

    if (payload.type !== 'reg_email_magic_link') {
      throw new BadRequestError('auth.invalid_token_type');
    }

    // The token was minted from an already-canonical target, but the lookup and the
    // pre-verification `sub` are re-normalised so a token signed before this change still resolves.
    const email = normalizeTarget(payload.email);

    const record = await this.verificationCodeRepository.findOne({
      where: { target: email, type: VerificationType.EMAIL_VERIFY },
    });

    if (!record) {
      throw new BadRequestError('auth.verification_link_has_already_used_has');
    }

    if (new Date() > record.expiresAt) {
      await this.verificationCodeRepository.delete(record.id);
      throw new BadRequestError('auth.verification_link_has_expired');
    }

    if (record.payload !== payload.nonce) {
      throw new BadRequestError('auth.verification_link_not_valid');
    }

    await this.verificationCodeRepository.delete(record.id);

    // Key separation: pre-verification tokens use their own secret (NIST SP 800-57 §5.2, CWE-321)
    const preVerifiedToken = this.jwtService.sign(
      { sub: email, verType: VerificationType.EMAIL_VERIFY, type: 'VERIFICATION_PRE_VERIFIED' },
      { secret: AuthConfig.JWT_PREVERIFY_SECRET, expiresIn: '30m' },
    );

    return { preVerifiedToken };
  }

  async complete2faLogin(user: User, code: string, ipAddress?: string, userAgent?: string, rememberMe = false) {
      // A locked account cannot complete a second factor either.
      //
      // The lockout was only ever consulted on the password step, so once an attacker had the
      // password the second factor was an unbounded oracle: every wrong code was rejected and
      // nothing accumulated. Checking here closes both routes into this method — the inline
      // `twoFactorCode` on POST /auth/login and the cookie-bound POST /auth/verify-2fa.
      if (user.security?.lockoutUntil && new Date() < user.security.lockoutUntil) {
          throw new UnauthorizedError('auth.account_temporarily_locked_after_too_many');
      }

      // 1. Try Standard TOTP
      let isValid2FA = await this.securityAnalysisService.validateTwoFactorCode(user, code);
      let method = '2FA';

      // 2. If TOTP failed, try Backup Code
      if (!isValid2FA) {
          // Check format of backup code (e.g., 8 chars) to avoid unnecessary DB hits?
          // Nah, just try verify.
          const isBackupCode = await this.twoFactorAuthService.verifyBackupCode(user, code);
          if (isBackupCode) {
              isValid2FA = true;
              method = 'BACKUP_CODE';
          }
      }

      if (!isValid2FA) {
         // A failed second factor counts against the same lockout budget as a failed password.
         //
         // Nothing did this before. `POST /auth/login` accepts `twoFactorCode` in the same body as
         // the password (see LoginUserDto), and that path never touches the pending-session
         // counter, so an attacker who already held the password could grind six-digit codes
         // bounded only by a per-IP throttle — trivially evaded from a botnet — against an account
         // that would never lock. Counting the attempt here covers every route that completes a
         // second factor, because they all arrive through this method.
         // (NIST SP 800-63B §5.2.2; OWASP ASVS 2.2.1; CWE-307.)
         await this.securityAnalysisService.handleFailedLoginAttempt(user);

         await this.auditService.record(
            user.id,
            'User',
            user.id,
            ActionType.LOGIN_FAILED,
            {
              emailHash: crypto.createHash('sha256').update((user.email || '').toLowerCase().trim()).digest('hex').slice(0, 12),
              reason: 'Invalid 2FA/Backup Code',
            },
            undefined
         );
         throw new UnauthorizedError('auth.invalid_two_step_recovery_code');
      }

    // Reset attempts on successful 2FA
    if (user.security && (user.security.failedLoginAttempts > 0 || user.security.lockoutUntil)) {
       user.security.failedLoginAttempts = 0;
       user.security.lockoutUntil = null;
       await this.userSecurityRepository.save(user.security);
    }

    // H-13 FIX: Minimize PII in audit payloads. Store userId as primary identifier;
    // use hashed email (not plain-text) and truncated UA to reduce exposure in logs
    // (OWASP Logging Cheat Sheet; GDPR data minimization; CWE-532).
    await this.auditService.record(
        user.id,
        'User',
        user.id,
        ActionType.LOGIN,
        {
          emailHash: crypto.createHash('sha256').update((user.email || '').toLowerCase().trim()).digest('hex').slice(0, 12),
          ipHash: ipAddress ? crypto.createHash('sha256').update(ipAddress).digest('hex').slice(0, 12) : undefined,
          uaHash: userAgent ? crypto.createHash('sha256').update(userAgent).digest('hex').slice(0, 12) : undefined,
          method,
        },
        undefined,
    );

    return await this.tokenService.generateAuthResponse(user, {}, ipAddress, userAgent, rememberMe);
  }
}
