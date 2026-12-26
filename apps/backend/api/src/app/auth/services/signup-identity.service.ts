import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'crypto';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { EntityManager } from 'typeorm';
import { HumanVerifier } from '../captcha/human-verification';
import { MfaOrchestratorService } from './mfa-orchestrator.service';
import { PasswordService } from './password.service';
import { VerificationType } from '../entities/verification-code.entity';
import { AuthConfig } from '../auth.config';
import { User, UserStatus } from '../../users/entities/user.entity/user.entity';
import { UserSecurity } from '../../users/entities/user-security.entity';
import { actAsCreatedPersonWithin } from '../../shared/tenancy/tenant-job';
import { replaceRolesInOrganization } from '../../users/persistence/identity-writes';
import type { Organization } from '../../organizations/entities/organization.entity';
import type { Role } from '../../roles/entities/role.entity';
import { BadRequestError, ForbiddenError } from '../../i18n/localized.exception';

/** What a signup proves about the person: the human check and the codes sent to their mailbox and phone. */
export interface SignupApplicantProof {
  email: string;
  phone?: string | null;
  emailVerificationCode?: string | null;
  phoneVerificationCode?: string | null;
  recaptchaToken?: string | null;
  /** The honeypot: a bot fills it. */
  fax?: string | null;
}

/** The person a new company is founded by. */
export interface FounderIdentity {
  email: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  phoneVerified: boolean;
  /** From `credentialFor` (a signup), `trustedCredentialFor` (the seeder) or `UNUSABLE_PASSWORD_HASH`. */
  passwordHash: string;
}

/** The founder decided, waiting for the company they found. */
export interface FounderEnrolment {
  readonly isNewIdentity: boolean;
  /**
   * Makes them a person who can sign in to `organization`, as its administrator; their id. Their
   * row is read by the caller once they are the company's member: until then it is not the
   * company's to read.
   */
  enrol(organization: Organization, administrator: Role): Promise<string>;
}

/**
 * A password hash no password produces: not a valid argon2 encoding, so verification fails closed.
 * Stored for a company added by an existing identity, whose own password is never replaced.
 */
export const UNUSABLE_PASSWORD_HASH = '!unusable';

/**
 * What onboarding asks of Identity, and nothing else (ARQ-07).
 *
 * Signing a company up is a control-plane process (`control-plane/onboarding`): the pending
 * registration, the fiscal validation, the organization, its roles, its subscription, the
 * compensation when a paid signup cannot be materialised. It used to live in `auth/` as a
 * 1,041-line `RegistrationService` that imported the control plane, Subscriptions, Localization and
 * Organizations, so every commercial change was a change to the authentication module.
 *
 * What is Identity's is here: proving the applicant is a human who controls the mailbox, turning a
 * chosen password into a credential, and making the founder a person who can sign in — a new
 * identity, or an existing one that gains the new company's administrator role and nothing else.
 */
@Injectable()
export class SignupIdentityService {
  private readonly logger = new Logger(SignupIdentityService.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly humanVerifier: HumanVerifier,
    private readonly mfaOrchestratorService: MfaOrchestratorService,
    private readonly jwtService: JwtService,
    private readonly passwordService: PasswordService,
  ) {}

  /**
   * The applicant is a human (reCAPTCHA) and controls the mailbox (an emailed code), and the
   * phone too when a phone code was sent. Throws on any failure.
   *
   * A honeypot hit returns after the human check without verifying anything: the caller answers it
   * with a believable success, and must check `fax` itself.
   */
  async proveApplicant(applicant: SignupApplicantProof): Promise<void> {
    const { email, phone, emailVerificationCode, phoneVerificationCode, recaptchaToken } = applicant;

    /**
     * reCAPTCHA, honouring the same switch the guards honour.
     *
     * `HumanVerificationGuard` (reCAPTCHA) respects `skipIf`, which the application wires to
     * `RECAPTCHA_DISABLED`. This validator does NOT — `verify()` performs the network call
     * whatever the module is configured with. Signup is the one flow whose reCAPTCHA check lives
     * here rather than on a guard, so with the flag on (its default in development) every
     * `POST /auth/register-checkout` answered
     * "Error de validación de seguridad (reCAPTCHA)" and the product could not be signed up for
     * locally at all — while the README described the flag as making the check "skip".
     *
     * Read from the same variable rather than from NODE_ENV: staging must keep the check unless
     * somebody deliberately turns it off, which is the rule `auth.config.ts` and the environment
     * schema already encode.
     */
    const recaptchaDisabled = this.configService.get<boolean>('RECAPTCHA_DISABLED', false) === true;

    if (!recaptchaDisabled) {
      const recaptchaResult = await this.humanVerifier.verify({
        token: recaptchaToken ?? undefined,
        minimumScore: 0.5,
        action: 'register',
      });

      if (!recaptchaResult.success) {
        const emailHash = createHash('sha256').update(email.toLowerCase().trim()).digest('hex').slice(0, 12);
        this.logger.warn({ event: 'recaptcha_failed', emailHash, errors: recaptchaResult.errors }, 'Recaptcha validation failed');
        throw new ForbiddenError('auth.security_validation_failed_re_captcha');
      }
    }

    if (applicant.fax) {
      // Honeypot: stop validating but don't reveal anything. Caller short-circuits.
      return;
    }

    if (!emailVerificationCode) {
      throw new BadRequestError('auth.email_verification_code_required');
    }
    await this.verifyCode(email, VerificationType.EMAIL_VERIFY, emailVerificationCode);

    // A phone number is optional contact data, and its verification is optional too. The e-mail,
    // which IS verified above, is what proves the person controls the account. The signup screen
    // lets a person continue with the number unverified (typically when the SMS channel is down)
    // and promises they can confirm it later from their profile; this used to refuse exactly that
    // payload with `mobile_verification_code_required`, so the promise ended in an error on the
    // last step. A code that IS sent must still be correct: it is never silently ignored.
    if (phone && phoneVerificationCode) {
      await this.verifyCode(phone, VerificationType.PHONE_VERIFY, phoneVerificationCode);
    }
  }

  /** The credential for a password a person chose: refused if it is known breached, then hashed. */
  async credentialFor(password: string): Promise<string> {
    await this.passwordService.assertNotBreached(password);
    return this.passwordService.hash(password);
  }

  /**
   * The credential for a password nobody chose at a form — the development seeder's, configured or
   * generated per boot. Hashed without the breach lookup, which is a network call to a third party
   * that a local boot must not depend on.
   */
  trustedCredentialFor(password: string): Promise<string> {
    return this.passwordService.hash(password);
  }

  /**
   * Who will found the new company: an identity that already exists, or one to be created. Read
   * first, inside the caller's transaction, so the founder is decided before the company is
   * written; `FounderEnrolment.enrol` then makes them a person who can sign in to it.
   *
   * Somebody who already uses the product signing their SECOND company up keeps their identity.
   * This used to be a `ConflictException`: `users.email` is globally unique, so an existing address
   * meant "duplicate registration" and the signup was refused after the customer had paid. For an
   * ERP sold across nineteen markets that is precisely backwards — accountants, bookkeepers and
   * consultants running several companies are not an edge case, they are the segment, and the
   * platform's whole multi-tenancy exists so one identity can hold several tenants.
   *
   * Reusing the identity is safe because the signup has already PROVEN control of the mailbox
   * (`proveApplicant`, or a signed-in session for an added company). Nothing about the existing
   * account is touched — not the password, not the status, not the home organization. What the
   * person gains is the administrator role scoped to the new tenant.
   */
  async prepareFounder(manager: EntityManager, founder: FounderIdentity): Promise<FounderEnrolment> {
    // Whom the address names, and nothing else of them: the transaction acts for nobody yet, and
    // the person, if they exist, is not one of anybody's here (`user_mail_recipient`,
    // `UserRowSecurity1790201900000`).
    const [existing] = (await manager.query(`SELECT id FROM public.user_mail_recipient($1)`, [founder.email])) as Array<{ id: string }>;
    return {
      isNewIdentity: !existing,
      enrol: (organization, administrator) =>
        existing
          ? this.grantAdministrator(manager, existing.id, organization, administrator)
          : this.createFounder(manager, founder, organization, administrator),
    };
  }

  /** An identity that already exists gains a role in the NEW tenant and nothing else. */
  private async grantAdministrator(manager: EntityManager, personId: string, organization: Organization, administrator: Role): Promise<string> {
    // Roles carry `organization_id`, so this grants no rights anywhere they already work, and their
    // active organization is deliberately left alone — they can switch to the new one when they
    // choose, rather than being moved out from under whatever they had open.
    // role-assignment-allow: tenant provisioning. This is the moment an organization is
    // created and its first administrator is the person who just signed up and paid for it —
    // there is no prior actor whose rights could be exceeded, and the role being granted is the
    // one this provisioning just created.
    // Written through the join table and scoped to the NEW tenant, so the person's roles in
    // every other tenant are neither read nor rewritten (see `users/persistence/identity-writes`).
    // role-assignment-allow: tenant provisioning, as above.
    await replaceRolesInOrganization(manager, personId, organization.id, [administrator.id]);
    return personId;
  }

  private async createFounder(manager: EntityManager, founder: FounderIdentity, organization: Organization, administrator: Role): Promise<string> {
    const user = manager.create(User, {
      firstName: founder.firstName,
      lastName: founder.lastName,
      email: founder.email,
      phone: founder.phone ?? undefined,
      isEmailVerified: true,
      isPhoneVerified: founder.phoneVerified,
      organization,
      organizationId: organization.id,
      roles: [administrator],
      status: UserStatus.ACTIVE,
    });
    // identity-writes-allow: a brand-new identity from signup; it has no roles anywhere else.
    await manager.save(user);
    // Their credentials, with the password they chose, written as them in this same transaction
    // (`UserSecurityRowSecurity1790201800000`): the onboarding acts for the person it created.
    await actAsCreatedPersonWithin(manager, user.id, () =>
      manager.save(manager.create(UserSecurity, { userId: user.id, passwordHash: founder.passwordHash })),
    );
    return user.id;
  }

  /**
   * The same wait for every refusal that could tell an anonymous caller something, so the timing
   * of an answer does not say more than its words.
   */
  uniformDelay(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, AuthConfig.SIMULATED_DELAY_MS));
  }

  private async verifyCode(target: string, type: VerificationType, code: string): Promise<void> {
    if (this.isPreVerifiedToken(code)) {
      let payload: { sub: string; verType: string; type: string };
      try {
        // session-revocation-allow: a PRE-VERIFICATION token, issued during signup to record that
        // an address or phone was confirmed. It stands in for a one-time code, belongs to no
        // account yet, and cannot authenticate anything.
        payload = this.jwtService.verify(code, {
          secret: AuthConfig.JWT_PREVERIFY_SECRET,
        });
      } catch {
        throw new BadRequestError('auth.verification_code_has_expired_invalid');
      }
      if (payload.type !== 'VERIFICATION_PRE_VERIFIED' || payload.sub !== target || payload.verType !== type) {
        throw new BadRequestError('auth.verification_code_does_not_match');
      }
    } else {
      await this.mfaOrchestratorService.verifyPublicCode(target, type, code);
    }
  }

  private isPreVerifiedToken(code: string): boolean {
    return code.split('.').length === 3;
  }
}
