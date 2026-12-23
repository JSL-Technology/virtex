
import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'crypto';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository, EntityManager } from 'typeorm';
import { LEGAL_DOCUMENTS } from '@virtex/shared/types';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { GoogleRecaptchaValidator } from '@nestlab/google-recaptcha';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { RegisterUserDto } from '../dto/register-user.dto';
import type { AdditionalCompanyFields } from '../dto/add-company-checkout.dto';
import { RegistrationStrategyFactory } from '../strategies/registration/registration-strategy.factory';
import { MfaOrchestratorService } from './mfa-orchestrator.service';
import { VerificationType } from '../entities/verification-code.entity';
import { LocalizationService } from '../../localization/services/localization.service';
import { replaceRolesInOrganization } from '../../users/persistence/identity-writes';
import { User, UserStatus } from '../../users/entities/user.entity/user.entity';
import { Organization } from '../../organizations/entities/organization.entity';
import { MailService } from '../../mail/mail.service';
import { OrganizationsService } from '../../organizations/organizations.service';
import { UserRegisteredEvent } from '../events/user-registered.event';
import { createDefaultTenantRoles } from '../../roles/tenant-roles.provisioning';
import { AuthConfig } from '../auth.config';
import { UserSecurity } from '../../users/entities/user-security.entity';
import { PasswordService } from './password.service';
import { PendingRegistration, PendingRegistrationStatus } from '../entities/pending-registration.entity';
import { LegalAcceptance } from '../entities/legal-acceptance.entity';
import type { RegisterCheckoutDto } from '../dto/register-checkout.dto';
import { Plan } from '../../saas/entities/plan.entity';
import { MembershipService } from '../../organizations/services/membership.service';
import { UserCacheService } from '../modules/user-cache.service';
import { type RegisteredTaxpayerKind, type TaxpayerStatus, canonicalizeTaxId, normalizeFiscalFields } from '../../markets';
import { RegistrationPaymentPort } from '../ports/registration-payment.port';
import { BadRequestError, ConflictError, ForbiddenError, InternalServerError } from '../../i18n/localized.exception';
import { PlanChangeReason } from '../../saas/plan-change';
import { ControlPlaneService } from '../../control-plane/control-plane.service';
import { SubscriptionsService } from '../../control-plane/subscriptions/subscriptions.service';
import { TaxpayerChecks, TaxpayerOutcome, TaxpayerRegistry } from '../../contracts/taxpayer-registry/taxpayer-registry.contract';
import { SignupTaxpayerDto } from '../dto/signup-taxpayer.dto';

/** Subscription facts captured from Stripe when a pending registration is completed. */
export interface CompletedSubscriptionInfo {
  customerId: string;
  subscriptionId: string | null;
  status: string;
  currentPeriodEnd: Date | null;
}

/**
 * The acceptance of the Terms and the Privacy policy as the signup gave it (QA C-07).
 *
 * `ipAddress` and `userAgent` come from the request, never from the body: they are evidence of
 * where the acceptance was given, and evidence the applicant could write would prove nothing.
 */
export interface SignupConsent {
  termsVersion: string;
  privacyVersion: string;
  acceptedAt: Date;
  ipAddress: string | null;
  userAgent: string | null;
}

/**
 * How long a started signup may take to complete payment.
 *
 * Read from AuthConfig so the pending row and the transaction cookie that binds it to a browser
 * cannot be given different lifetimes — a cookie that expires first means a paid customer who
 * cannot be signed in.
 */
const PENDING_REGISTRATION_TTL_MS = AuthConfig.PENDING_REGISTRATION_TTL;

/**
 * A password hash no password produces: not a valid argon2 encoding, so verification fails closed.
 * Stored for a company added by an existing identity, whose own password is never replaced.
 */
const UNUSABLE_PASSWORD_HASH = '!unusable';

/** What the registry says of the number somebody signs up with, and never a person's name. */
export interface SignupTaxpayer {
  outcome: TaxpayerOutcome;
  kind: RegisteredTaxpayerKind | null;
  status: TaxpayerStatus | null;
  legalName: string | null;
  /** Of a person who gave a name: whether it is the registered one; null when it cannot be said. */
  nameMatches: boolean | null;
  authority: string | null;
  publishedOn: string | null;
}

interface MaterializeAccountData {
  email: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  phoneVerified: boolean;
  passwordHash: string;
  organizationName: string;
  taxId: string | null;
  fiscalRegionId: string | null;
  industry: string | null;
  companySize: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  countryCode: string | null;
  taxpayerKind: string | null;
  fiscalProfile: Record<string, string> | null;
}

@Injectable()
export class RegistrationService {
  private readonly logger = new Logger(RegistrationService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly organizationsService: OrganizationsService,
    private readonly mailService: MailService,
    private readonly eventEmitter: EventEmitter2,
    private readonly recaptchaValidator: GoogleRecaptchaValidator,
    private readonly registrationStrategyFactory: RegistrationStrategyFactory,
    private readonly localizationService: LocalizationService,
    private readonly mfaOrchestratorService: MfaOrchestratorService,
    private readonly jwtService: JwtService,
    @InjectRepository(Organization)
    private readonly organizationRepository: Repository<Organization>,
    @InjectRepository(PendingRegistration)
    private readonly pendingRegistrationRepository: Repository<PendingRegistration>,
    private readonly passwordService: PasswordService,
    private readonly membershipService: MembershipService,
    private readonly configService: ConfigService,
    // RegistrationPaymentPort is provided by PaymentModule and bound to PaymentService there.
    // The port breaks the Auth ↔ Payment cycle: Auth defines the contract it needs, Payment
    // fulfills it. No forwardRef needed because PaymentModule is not imported by AuthModule anymore.
    private readonly paymentService: RegistrationPaymentPort,
    private readonly userCacheService: UserCacheService,
    private readonly controlPlane: ControlPlaneService,
    private readonly subscriptions: SubscriptionsService,
    private readonly taxpayers: TaxpayerRegistry,
    private readonly taxpayerChecks: TaxpayerChecks,
  ) {}

  /**
   * Validates a registration (reCAPTCHA, verification codes, fiscal strategy)
   * WITHOUT persisting anything. Throws on any failure. Honeypot is handled by
   * the caller so it can return a believable success to bots.
   */
  private async validateRegistration(dto: RegisterUserDto): Promise<void> {
    const { email, phone, emailVerificationCode, phoneVerificationCode, recaptchaToken } = dto;

    /**
     * reCAPTCHA, honouring the same switch the guards honour.
     *
     * `GoogleRecaptchaGuard` respects `skipIf`, which the application wires to
     * `RECAPTCHA_DISABLED`. This validator does NOT — `validate()` performs the network call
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
      const recaptchaResult = await this.recaptchaValidator.validate({
        response: recaptchaToken,
        score: 0.5,
        action: 'register',
      });

      if (!recaptchaResult.success) {
        const emailHash = createHash('sha256').update(email.toLowerCase().trim()).digest('hex').slice(0, 12);
        this.logger.warn({ event: 'recaptcha_failed', emailHash, errors: recaptchaResult.errors }, 'Recaptcha validation failed');
        throw new ForbiddenError('auth.security_validation_failed_re_captcha');
      }
    }

    if (dto.fax) {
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

    // The country's registration rules are not conditional on anything. This used to run only
    // when the payload happened to carry a `fiscalRegionId`, and only when that id resolved to a
    // row — so a client that simply omitted the field skipped fiscal validation entirely, and a
    // stale id skipped it silently. `getStrategy` now throws for a country the product does not
    // support, which is the only safe outcome for a fiscal product.
    const strategy = this.registrationStrategyFactory.getStrategy(dto.countryCode);
    await strategy.validate(dto);
  }

  /**
   * Resolve the `fiscal_regions` row for a country code.
   *
   * The client's `fiscalRegionId` is deliberately ignored: it is attacker-controlled and, if it
   * disagreed with `countryCode`, the tenant would be validated under one country's rules and
   * provisioned under another's. The country is the single input; the row is derived from it.
   */
  private async resolveFiscalRegionId(countryCode: string): Promise<string> {
    const region = await this.localizationService.findRegionByCountryCode(
      countryCode.toUpperCase(),
    );
    if (!region) {
      this.logger.error(
        { event: 'fiscal_region_missing', countryCode },
        '[REGISTRATION] Supported country has no fiscal_regions row; boot seeding failed.',
      );
      throw new InternalServerError('auth.tax_configuration_country_not_available_right');
    }
    return region.id;
  }

  /**
   * Creates organization + admin role + admin user inside the given transaction
   * and emits the provisioning event. Pure persistence — all validation must
   * have happened already. Reused by both the direct and payment-first flows.
   */
  private async materializeAccount(
    data: MaterializeAccountData,
    manager: EntityManager,
  ): Promise<{ user: User; organization: Organization; isNewIdentity: boolean }> {
    /**
     * Somebody who already uses the product signing their SECOND company up.
     *
     * This used to be a `ConflictException`: `users.email` is globally unique, so an existing
     * address meant "duplicate registration" and the signup was refused after the customer had
     * paid. For an ERP sold across nineteen markets that is precisely backwards — accountants,
     * bookkeepers and consultants running several companies are not an edge case, they are the
     * segment, and the platform's whole multi-tenancy exists so one identity can hold several
     * tenants. The only thing standing in the way was this branch.
     *
     * Reusing the identity is safe because the signup has already PROVEN control of the mailbox:
     * `validateRegistration` verifies an emailed code against this exact address before anything
     * reaches here. Nothing about the existing account is touched — not the password, not the
     * status, not the home organization. What the person gains is a new tenant, a membership in
     * it, and the administrator role scoped to it.
     */
    const existingUser = await manager.findOne(User, {
      where: { email: data.email },
      relations: ['roles'],
    });

    // The tax id is stored in the country's canonical form, NOT as bare digits.
    //
    // `taxId.replace(/[^\d]/g, '')` deleted every non-digit for every country, which is not
    // normalisation but destruction. It reduced `DEM010203AB5` to `0102035`, so every Mexican
    // company incorporated on the same date collapsed to one stored value — and `organizations`
    // carries a unique index on `(tax_id, fiscal_region_id)`, so the second one to sign up was
    // rejected with a generic conflict, after paying. It also dropped the `K` from Chilean and
    // Guatemalan check characters and the type letter that separates a Venezuelan company from a
    // natural person. See `canonicalizeTaxId`.
    let taxId: string | null = null;
    if (data.taxId) {
      taxId = data.countryCode
        ? canonicalizeTaxId(data.countryCode, data.taxId)
        : data.taxId.trim();

      const whereClause: Record<string, unknown> = { taxId };
      if (data.fiscalRegionId) {
        whereClause.fiscalRegionId = data.fiscalRegionId;
      }
      const existingOrg = await manager.findOne(Organization, { where: whereClause });
      if (existingOrg) {
        throw new ConflictError('auth.registration_could_not_completed_check_details');
      }
    }

    const organization = await this.organizationsService.create(
      {
        legalName: data.organizationName,
        taxId: taxId || null,
        fiscalRegionId: data.fiscalRegionId,
        industry: data.industry,
        companySize: data.companySize,
        address: data.address,
        city: data.city,
        state: data.state,
        postalCode: data.postalCode,
        country: data.countryCode,
      },
      manager
    );

    // Fiscal identity, written on the same row the organization was just created with. The
    // identifier has been validated arithmetically and canonicalised in this request, so it is
    // verified by construction — unlike the rows that predate the canonical form.
    organization.taxpayerKind = data.taxpayerKind;
    organization.fiscalProfile = data.fiscalProfile ?? null;
    organization.taxIdVerifiedAt = taxId ? new Date() : null;
    await manager.save(Organization, organization);

    // The same provisioning a subsidiary gets, so no path can create a tenant without its roles.
    const { administrator: adminRole } = await createDefaultTenantRoles(manager, organization.id);

    let user: User;

    if (existingUser) {
      // An identity that already exists gains a role in the NEW tenant and nothing else. Roles
      // carry `organization_id`, so this grants no rights anywhere they already work, and their
      // active organization is deliberately left alone — they can switch to the new one when
      // they choose, rather than being moved out from under whatever they had open.
      // role-assignment-allow: tenant provisioning. This is the moment an organization is
      // created and its first administrator is the person who just signed up and paid for it —
      // there is no prior actor whose rights could be exceeded, and the role being granted is the
      // one this provisioning just created.
      // Written through the join table and scoped to the NEW tenant, so the person's roles in
      // every other tenant are neither read nor rewritten (see `users/persistence/identity-writes`).
      // role-assignment-allow: tenant provisioning, as above.
      await replaceRolesInOrganization(manager, existingUser.id, organization.id, [adminRole.id]);
      existingUser.roles = [...(existingUser.roles ?? []), adminRole];
      user = existingUser;
    } else {
      const userSecurity = manager.create(UserSecurity, {
        passwordHash: data.passwordHash,
        failedLoginAttempts: 0,
        lockoutUntil: null,
      });

      user = manager.create(User, {
        firstName: data.firstName,
        lastName: data.lastName,
        email: data.email,
        phone: data.phone ?? undefined,
        isEmailVerified: true,
        isPhoneVerified: data.phoneVerified,
        organization,
        organizationId: organization.id,
        roles: [adminRole],
        status: UserStatus.ACTIVE,
        security: userSecurity,
      });
      // identity-writes-allow: a brand-new identity from signup; it has no roles anywhere else.
      await manager.save(user);
    }

    // The owner's membership, written in the same transaction that creates them. Registration
    // never wrote this row, so `user_organizations` held only what a one-off backfill had put
    // there and every tenant created since was invisible to the multi-tenancy that depends on it.
    await this.membershipService.grant(user.id, organization.id, manager);

    // And the contract's. The company was created without a tenant, so it is a customer of its own
    // (ADR-0005), and whoever contracted it administers that contract. It grants nothing inside
    // the company: that is the membership above and the administrator role.
    await this.controlPlane.recordFounder(manager, organization.id, user.id);

    // The country's chart of accounts and taxes — IN this transaction, awaited, and fatal on
    // failure.
    //
    // This is what an ERP alta is FOR, and it never ran. `ProfileRegistrationStrategy.provision()`
    // existed and its only caller was its own unit test; the `user.registered` event below was
    // supposed to carry it, and its single listener had an empty body described as a
    // "Placeholder implementation to satisfy build requirements". So every tenant that ever paid
    // opened its books with zero accounts and zero taxes: no journal entry, no invoice, no period
    // close — a fiscal product that cannot post a debit.
    //
    // Deliberately NOT an event listener. `emitAsync` swallows the distinction between "no
    // subscriber", "subscriber threw" and "subscriber succeeded", which is exactly how this got
    // lost; and provisioning must share the transaction, so a chart of accounts that fails
    // half-written rolls back with the account rather than leaving a tenant nobody can use.
    if (data.countryCode) {
      const strategy = this.registrationStrategyFactory.getStrategy(data.countryCode);
      await strategy.provision(organization, user, manager);
    }

    // Kept as an integration point (outbound webhooks subscribe to it), but nothing the tenant
    // needs in order to function may depend on a listener existing.
    await this.eventEmitter.emitAsync(
      'user.registered',
      new UserRegisteredEvent(user, organization, manager, !existingUser)
    );

    // The caller signs the person into the tenant they just paid for, so the principal it gets
    // back describes THAT tenant — for an existing identity the stored `organizationId` still
    // points at their previous one, which is correct in the database and wrong in this response.
    user.organization = organization;
    user.organizationId = organization.id;
    // role-assignment-allow: this is shaping the RESPONSE object, not a grant. The role was
    // persisted by the provisioning above — where the owner of a brand new organization receives
    // the administrator role that same provisioning created — and there is no prior actor whose
    // rights this could exceed.
    user.roles = [adminRole];

    return { user, organization, isNewIdentity: !existingUser };
  }

  /**
   * Provision a complete tenant (organization + administrator role + user + membership + the
   * country's chart of accounts and taxes) in a single transaction, bypassing the pending/payment
   * flow.
   *
   * For trusted, non-interactive callers only — the development seeder — NOT the public signup
   * path, which must go through validation, email verification and payment. It exists so the dev
   * seeder can reuse the exact provisioning the paid flow uses (`materializeAccount`) instead of
   * hand-assembling a tenant that would drift from it.
   */
  async provisionTenantDirect(input: {
    email: string;
    firstName: string;
    lastName: string;
    password: string;
    organizationName: string;
    countryCode: string | null;
    taxId?: string | null;
    taxpayerKind?: string | null;
    planSlug?: string | null;
  }): Promise<{ user: User; organization: Organization }> {
    const passwordHash = await this.passwordService.hash(input.password);
    // Derive the fiscal region from the country (same rule as signup) so the tenant provisions its
    // chart of accounts and taxes. If the country has no region configured, fall back to null —
    // materializeAccount then skips provisioning and the caller still gets a usable admin login.
    let fiscalRegionId: string | null = null;
    if (input.countryCode) {
      try {
        fiscalRegionId = await this.resolveFiscalRegionId(input.countryCode);
      } catch {
        fiscalRegionId = null;
      }
    }
    return this.dataSource.transaction(async (manager) => {
      const { user, organization } = await this.materializeAccount(
        {
          email: input.email,
          firstName: input.firstName,
          lastName: input.lastName,
          phone: null,
          phoneVerified: false,
          passwordHash,
          organizationName: input.organizationName,
          taxId: input.taxId ?? null,
          fiscalRegionId,
          industry: null,
          companySize: null,
          address: null,
          city: null,
          state: null,
          postalCode: null,
          countryCode: input.countryCode,
          taxpayerKind: input.taxpayerKind ?? null,
          fiscalProfile: null,
        },
        manager,
      );

      await this.attachDevelopmentEntitlement(organization, input.planSlug ?? null, manager);

      return { user, organization };
    });
  }

  /**
   * Subscribe a directly-provisioned tenant, the way checkout subscribes a paying one.
   *
   * `ProductAccessGuard` refuses every non-public route of a company that works under no
   * subscription, and says why in its own comment: a company that never completed a checkout is a
   * provisioning fault, never a free pass. This method is the one path that
   * creates a tenant WITHOUT going through checkout, so it was manufacturing exactly that fault —
   * a development administrator who could log in and then got 403 SUBSCRIPTION_REQUIRED from
   * notifications, the accounting period, and everything else the guard covers. The account looked
   * healthy and was entitled to nothing.
   *
   * The entitlement written here mirrors what `completePendingRegistration` writes after Stripe
   * confirms: a plan, an active status and a period end. No Stripe identifiers, because no payment
   * happened — those columns stay null, which is what tells a reader this tenant did not pay.
   *
   * Plan choice is `DEV_SEED_PLAN`, defaulting to the highest tier so a development tenant is not
   * silently throttled by a starter limit while someone is trying to exercise the product. Testing
   * plan LIMITS therefore needs a tenant seeded on a lower tier — set that variable.
   */
  private async attachDevelopmentEntitlement(
    organization: Organization,
    planSlug: string | null,
    manager: EntityManager,
  ): Promise<void> {
    const slug = planSlug ?? this.configService.get<string>('DEV_SEED_PLAN') ?? 'enterprise';

    const plan =
      (await manager.findOne(Plan, { where: { slug } })) ??
      (await manager.findOne(Plan, { where: { isActive: true }, order: { monthlyPrice: 'DESC' } }));

    if (!plan) {
      // No plans in the database means the SaaS catalogue has not been seeded. Leaving the tenant
      // unsubscribed is honest — inventing a status with no plan behind it would exempt it from
      // every limit in the product.
      this.logger.error(
        { event: 'dev_entitlement_no_plan', organizationId: organization.id },
        '[BILLING] No SaaS plan available; development tenant left without a subscription.',
      );
      return;
    }

    const periodStart = new Date();
    const periodEnd = new Date(periodStart);
    periodEnd.setFullYear(periodEnd.getFullYear() + 1);

    await this.subscriptions.subscribe(
      manager,
      organization.id,
      { product: 'erp', plan, status: 'active', periodStart, periodEnd },
      { reason: PlanChangeReason.PLATFORM_GRANT },
    );
  }

  /**
   * Give an EXISTING tenant the fiscal package it was created without.
   *
   * A tenant can only reach this state through a provisioning failure that was recovered from
   * rather than rolled back — the dev seeder's minimal fallback is the one caller. Repairing is
   * strictly better than leaving it: the alternative is an organization that can log in but has
   * no chart of accounts, no taxes, no ledger, no journals and no open periods, which is not a
   * degraded tenant but an unusable one, and nothing else in the system ever revisits it.
   *
   * Runs the same `strategy.provision` the paid signup runs, inside one transaction, so the
   * repaired tenant is indistinguishable from one created correctly. Guarded on the exact broken
   * state (`fiscalRegionId === null`): a tenant that already has a region keeps its books
   * untouched, so calling this on a healthy tenant is a no-op rather than a double provisioning.
   */
  async provisionExistingTenant(input: {
    organizationId: string;
    countryCode: string;
    taxpayerKind?: string | null;
    planSlug?: string | null;
  }): Promise<{ books: boolean; entitlement: boolean }> {
    const fiscalRegionId = await this.resolveFiscalRegionId(input.countryCode);

    return this.dataSource.transaction(async (manager) => {
      const repaired = { books: false, entitlement: false };

      const organization = await manager.findOne(Organization, {
        where: { id: input.organizationId },
      });
      if (!organization) {
        return repaired;
      }

      // The two ways a directly-provisioned tenant is born crippled are independent: it can have
      // books and no entitlement, or an entitlement and no books. Each is repaired on its own
      // condition so neither hides the other.
      if (!organization.fiscalRegionId) {
        const owner = await manager.findOne(User, {
          where: { organizationId: organization.id },
          order: { createdAt: 'ASC' },
        });

        if (owner) {
          organization.fiscalRegionId = fiscalRegionId;
          organization.country = input.countryCode;
          organization.taxpayerKind = input.taxpayerKind ?? organization.taxpayerKind;
          await manager.save(Organization, organization);

          const strategy = this.registrationStrategyFactory.getStrategy(input.countryCode);
          await strategy.provision(organization, owner, manager);
          repaired.books = true;
        }
      }

      if (!organization.subscriptionStatus) {
        await this.attachDevelopmentEntitlement(organization, input.planSlug ?? null, manager);
        repaired.entitlement = organization.subscriptionStatus !== null;
      }

      return repaired;
    })
    .then(async (repaired) => {
      // The principal is cached (`user_session:<id>`) WITH its copy of the organization, which the
      // session shows, and what the company may use is cached under its billing generation
      // (`ProductEntitlementsReader`) — so a repair that only touches the database keeps answering
      // 403 until the caches expire, even across a fresh login. Dropping them is what makes the
      // repair take effect now.
      if (repaired.books || repaired.entitlement) {
        await this.userCacheService.clearOrganizationMembers(input.organizationId);
      }
      return repaired;
    });
  }

  /**
   * Payment-first signup step 1: validates everything and stores a pending
   * registration (password hashed). NO account is created yet — that happens
   * only once Stripe confirms the payment. Returns the pending row (or a dummy
   * for honeypot hits).
   */
  async createPendingRegistration(
    dto: RegisterUserDto,
    planSlug: string,
    consent: SignupConsent,
  ): Promise<PendingRegistration | null> {
    await this.validateRegistration(dto);
    // The DTO refuses a payload without acceptance; this is the net under any caller that reaches
    // the service without the HTTP pipe. No consent, no pending registration — and so no account.
    this.assertConsent(dto as Partial<RegisterCheckoutDto>, consent);

    if (dto.fax) {
      this.logger.warn(`Spam registration detected (Honeypot): ${dto.email}`);
      await this.simulateDelay();
      return null;
    }

    const fiscalRegionId = await this.resolveFiscalRegionId(dto.countryCode);

    /**
     * The fiscal identity is checked BEFORE the customer is sent to Stripe.
     *
     * `organizations` carries a unique index on `(tax_id, fiscal_region_id)`, and the only place
     * that used to be evaluated was `materializeAccount` — which runs after the charge. So a
     * company that was already registered paid first and was told "no se pudo completar el
     * registro" second, and the platform then had to cancel the subscription and issue a refund.
     * The check costs one indexed lookup and moves the rejection to where the customer can still
     * do something about it.
     *
     * The email is deliberately NOT pre-checked any more: an address that already exists is a
     * customer registering an additional company, which is now supported (see
     * `materializeAccount`).
     */
    await this.assertTaxIdFree(dto.countryCode, dto.taxId, fiscalRegionId, dto.email);

    await this.passwordService.assertNotBreached(dto.password);
    const passwordHash = await this.passwordService.hash(dto.password);

    const pending = this.pendingRegistrationRepository.create({
      email: dto.email,
      firstName: dto.firstName,
      lastName: dto.lastName,
      phone: dto.phone ?? null,
      phoneVerified: !!dto.phoneVerificationCode,
      passwordHash,
      organizationName: dto.organizationName,
      taxId: dto.taxId ?? null,
      taxpayerKind: dto.taxpayerKind ?? null,
      // Only the answers the country actually asks for are kept. The DTO constraint has already
      // rejected unknown keys; normalising again here means a future caller that reaches this
      // service without the HTTP pipe cannot store arbitrary data either.
      fiscalProfile: normalizeFiscalFields(
        dto.countryCode,
        dto.taxpayerKind as 'company' | 'individual' | undefined,
        dto.fiscalProfile ?? {},
      ),
      fiscalRegionId,
      industry: dto.industry ?? null,
      companySize: dto.companySize ?? null,
      address: dto.address ?? null,
      city: dto.city ?? null,
      state: dto.state ?? null,
      postalCode: dto.postalCode ?? null,
      countryCode: dto.countryCode.toUpperCase(),
      planSlug,
      termsVersion: consent.termsVersion,
      privacyVersion: consent.privacyVersion,
      termsAcceptedAt: consent.acceptedAt,
      termsAcceptedIp: consent.ipAddress?.slice(0, 64) ?? null,
      termsAcceptedUserAgent: consent.userAgent?.slice(0, 255) ?? null,
      status: PendingRegistrationStatus.PENDING,
      expiresAt: new Date(Date.now() + PENDING_REGISTRATION_TTL_MS),
    });

    return this.pendingRegistrationRepository.save(pending);
  }

  /**
   * Refuse a signup that did not accept the documents in force.
   *
   * The same rule the DTO states, restated where the pending row is written: the DTO protects the
   * HTTP route, this protects the service.
   */
  private assertConsent(dto: Partial<RegisterCheckoutDto>, consent: SignupConsent): void {
    if (dto.acceptTerms !== true) {
      throw new BadRequestError('validation.register_checkout.terms_must_be_accepted');
    }
    if (
      consent.termsVersion !== LEGAL_DOCUMENTS.terms.version ||
      consent.privacyVersion !== LEGAL_DOCUMENTS.privacy.version
    ) {
      throw new BadRequestError('validation.register_checkout.legal_version_outdated');
    }
  }

  /**
   * Copy the acceptance from the pending signup onto the person it produced.
   *
   * In the materialisation transaction, so an account never exists without the consent it was
   * created under. A pending row from before consent was recorded carries none, and none is
   * invented for it.
   */
  private async recordConsent(
    pending: PendingRegistration,
    userId: string,
    organizationId: string,
    manager: EntityManager,
  ): Promise<void> {
    if (!pending.termsAcceptedAt) return;
    const rows = (
      [
        ['terms', pending.termsVersion],
        ['privacy', pending.privacyVersion],
      ] as const
    )
      .filter(([, version]) => !!version)
      .map(([document, version]) =>
        manager.create(LegalAcceptance, {
          userId,
          organizationId,
          document,
          version: version as string,
          acceptedAt: pending.termsAcceptedAt as Date,
          ipAddress: pending.termsAcceptedIp,
          userAgent: pending.termsAcceptedUserAgent,
          source: 'signup',
        }),
      );
    if (rows.length) await manager.save(LegalAcceptance, rows);
  }

  /**
   * Refuses a fiscal identity already on the platform, BEFORE anybody is sent to pay.
   *
   * See the note in `createPendingRegistration` for why the specific message is safe to return:
   * every caller has proven who they are first — an emailed code for a new signup, a session for
   * someone adding a company.
   */
  private async assertTaxIdFree(
    countryCode: string,
    taxId: string,
    fiscalRegionId: string,
    email: string,
  ): Promise<void> {
    const canonicalTaxId = canonicalizeTaxId(countryCode, taxId);
    const duplicateOrg = await this.organizationRepository.findOne({
      where: { taxId: canonicalTaxId, fiscalRegionId },
    });
    if (duplicateOrg) {
      // Why telling the caller "this tax id is already registered" is NOT an enumeration oracle
      // here: every caller has proven its identity first — `validateRegistration` verified an
      // emailed code for a new signup, and a signed-in session for an added company — so the only party that ever sees this message is one that has PROVEN control
      // of the mailbox it registered with — not an anonymous scraper mapping which companies use
      // the platform. That gate, plus reCAPTCHA, the honeypot, the per-IP throttle and the
      // constant-time `simulateDelay`, is what makes the helpful message safe to return. The
      // message is genuinely needed: a fiscal identifier is one company, so a real employee whose
      // company is already on the platform must be told to ask for an invitation rather than being
      // left to pay for a duplicate tenant that materialisation would then reject.
      //
      // Repeated hits are still worth seeing — a verified email probing many tax ids is the abuse
      // shape the gate cannot prevent — so the attempt is logged (address hashed; it is PII).
      const emailHash = createHash('sha256')
        .update(email.toLowerCase().trim())
        .digest('hex')
        .slice(0, 12);
      this.logger.warn(
        {
          event: 'duplicate_taxid_registration_attempt',
          emailHash,
          countryCode,
          fiscalRegionId,
        },
        '[SECURITY] Registration attempted with an already-registered fiscal identifier',
      );
      await this.simulateDelay();
      throw new ConflictError('auth.organization_tax_id_already_registered');
    }
  }

  /**
   * Somebody already signed in adds ANOTHER company — an unrelated legal entity with its own
   * subscription, not a subsidiary of the one they are in.
   *
   * The public signup already supported an existing identity (see `materializeAccount`), but only
   * through the public form: a signed-in person was bounced off it, and had they reached it they
   * would have been asked to verify a mailbox their session already proves and to choose a password
   * the existing account then ignores. This is the same pending registration, built from the
   * SESSION's identity rather than from the request body, so nobody can open a company in someone
   * else's name; the company fields go through exactly the same fiscal validation and duplicate
   * check, and nothing exists until Stripe confirms the payment.
   *
   * The stored password hash is unusable on purpose: materialisation reuses the existing account
   * and never reads it. Were the account deleted before payment completed, the identity created in
   * its place could not be signed into with a password nobody chose — only recovered by email.
   */
  async createPendingAdditionalCompany(
    identity: { email: string; firstName: string; lastName: string },
    dto: AdditionalCompanyFields,
    planSlug: string,
  ): Promise<PendingRegistration> {
    const strategy = this.registrationStrategyFactory.getStrategy(dto.countryCode);
    await strategy.validate(dto as RegisterUserDto);

    const fiscalRegionId = await this.resolveFiscalRegionId(dto.countryCode);
    await this.assertTaxIdFree(dto.countryCode, dto.taxId, fiscalRegionId, identity.email);

    const pending = this.pendingRegistrationRepository.create({
      email: identity.email,
      firstName: identity.firstName,
      lastName: identity.lastName,
      phone: null,
      phoneVerified: false,
      passwordHash: UNUSABLE_PASSWORD_HASH,
      organizationName: dto.organizationName,
      taxId: dto.taxId ?? null,
      taxpayerKind: dto.taxpayerKind ?? null,
      fiscalProfile: normalizeFiscalFields(
        dto.countryCode,
        dto.taxpayerKind as 'company' | 'individual' | undefined,
        dto.fiscalProfile ?? {},
      ),
      fiscalRegionId,
      industry: dto.industry ?? null,
      companySize: dto.companySize ?? null,
      address: dto.address ?? null,
      city: dto.city ?? null,
      state: dto.state ?? null,
      postalCode: dto.postalCode ?? null,
      countryCode: dto.countryCode.toUpperCase(),
      planSlug,
      status: PendingRegistrationStatus.PENDING,
      expiresAt: new Date(Date.now() + PENDING_REGISTRATION_TTL_MS),
    });
    return this.pendingRegistrationRepository.save(pending);
  }

  async attachSessionToPending(pendingId: string, sessionId: string): Promise<void> {
    await this.pendingRegistrationRepository.update({ id: pendingId }, { stripeSessionId: sessionId });
  }

  /**
   * Payment-first signup step 2: materializes the account from a pending
   * registration once payment is confirmed, assigns the plan + subscription
   * facts, and marks the pending row completed. Idempotent: if the account was
   * already created (e.g. webhook + redirect race), returns the existing user.
   */
  async completePendingRegistration(pendingId: string, subscription: CompletedSubscriptionInfo): Promise<User> {
    let created: Organization | null;
    let user: User;
    try {
      ({ user, created } = await this.materializePaidRegistration(pendingId, subscription));
    } catch (error) {
      // The customer has ALREADY been charged at this point. A failure here used to roll the
      // transaction back and stop: no account, a live subscription that would renew next month,
      // no record that any of it happened, and a screen telling the customer to "sign in in a
      // few minutes" to an account that does not exist.
      //
      // Recording the failure and undoing the charge is the compensating action. It is done
      // outside the transaction that just rolled back, and its own failure is contained, because
      // a compensation that can throw turns one bad outcome into two.
      await this.recordMaterializationFailure(pendingId, subscription, error as Error);
      throw error;
    }
    // What the authority said of the company the day it opened its books.
    if (created) {
      await this.taxpayerChecks.record({ organizationId: created.id, subjectType: 'ORGANIZATION', subjectId: created.id, occasion: 'RECORDED', countryCode: created.country, documentType: null, taxId: created.taxId });
    }
    return user;
  }

  /**
   * Whose a tax number is, for whoever signs up with it: a company's registered name, which is public,
   * so nobody types it; of a person, only whether the name they gave is the registered one.
   *
   * It takes the token their e-mail was verified with and not the six digits, which this route would
   * otherwise let somebody guess at. What it knows never decides who may sign up: the registry may be
   * weeks old, and a new company is not in it.
   */
  async taxpayerOf(dto: SignupTaxpayerDto): Promise<SignupTaxpayer> {
    if (!this.isPreVerifiedToken(dto.emailVerificationCode)) throw new BadRequestError('auth.email_verification_code_required');
    await this.verifyCode(dto.email, VerificationType.EMAIL_VERIFY, dto.emailVerificationCode);
    const { outcome, taxpayer, source } = await this.taxpayers.lookup(dto.countryCode, dto.taxId);
    const person = taxpayer?.kind === 'INDIVIDUAL';
    return {
      outcome,
      kind: taxpayer?.kind ?? null,
      status: taxpayer?.status ?? null,
      legalName: person ? null : (taxpayer?.legalName ?? null),
      nameMatches: person && dto.name?.trim() ? await this.taxpayers.nameMatches(dto.countryCode, dto.taxId, dto.name) : null,
      authority: source?.authority ?? null,
      publishedOn: source?.publishedOn ?? null,
    };
  }

  /**
   * Mark a paid signup as unrecoverable and undo its charge.
   *
   * Leaves the row in `FAILED` with the reason and the subscription id on it, so the charge is a
   * work item somebody can resolve rather than an invisible loss. The row is deliberately NOT
   * deleted: it is the only record that this person paid.
   */
  private async recordMaterializationFailure(
    pendingId: string,
    subscription: CompletedSubscriptionInfo,
    error: Error,
  ): Promise<void> {
    this.logger.error(
      {
        event: 'registration_materialization_failed',
        pendingId,
        subscriptionId: subscription.subscriptionId,
        reason: error.message,
      },
      '[BILLING] A paid registration could not be materialised. The customer has been charged.',
    );

    try {
      await this.pendingRegistrationRepository.update(
        { id: pendingId, status: PendingRegistrationStatus.PENDING },
        {
          status: PendingRegistrationStatus.FAILED,
          failureReason: error.message.slice(0, 500),
          orphanedSubscriptionId: subscription.subscriptionId,
        },
      );
    } catch (updateError) {
      this.logger.error(
        { event: 'registration_failure_not_recorded', pendingId },
        `Could not record the failure: ${(updateError as Error).message}`,
      );
    }

    if (subscription.subscriptionId) {
      await this.paymentService.voidOrphanedSubscription(
        subscription.subscriptionId,
        `registration ${pendingId} could not be materialised: ${error.message}`,
      );
    }

    const pending = await this.pendingRegistrationRepository.findOne({ where: { id: pendingId } });
    if (pending) {
      try {
        await this.mailService.sendRegistrationFailedEmail(pending.email, pending.firstName, pendingId);
      } catch (mailError) {
        this.logger.error(
          { event: 'registration_failure_email_not_sent', pendingId },
          `Could not tell the customer: ${(mailError as Error).message}`,
        );
      }
    }
  }

  /** `created` is null when this signup had already produced its company. */
  private async materializePaidRegistration(
    pendingId: string,
    subscription: CompletedSubscriptionInfo,
  ): Promise<{ user: User; created: Organization | null }> {
    return this.dataSource.transaction(async (manager) => {
      const pending = await manager.findOne(PendingRegistration, { where: { id: pendingId } });
      if (!pending) {
        throw new BadRequestError('auth.pending_registration_not_found_has_expired');
      }

      // Idempotency: the Stripe webhook and the browser's confirm call race each other, and both
      // land here. The question is whether THIS signup has already produced its organization —
      // not whether a user with this email exists anywhere, which is what it used to ask and
      // which now has a legitimate "yes" for every customer registering a second company.
      if (pending.organizationId) {
        const already = await manager.findOne(User, {
          where: { email: pending.email },
          relations: ['roles'],
        });
        if (already) {
          if (pending.status !== PendingRegistrationStatus.COMPLETED) {
            pending.status = PendingRegistrationStatus.COMPLETED;
            await manager.save(pending);
          }
          // Report the tenant THIS signup created, not the user's home organization: for an
          // existing identity registering a second company they are different rows.
          already.organization =
            (await manager.findOne(Organization, { where: { id: pending.organizationId } })) ??
            undefined;
          already.organizationId = pending.organizationId;
          return { user: already, created: null };
        }
      }

      const { user, organization, isNewIdentity } = await this.materializeAccount(
        {
          email: pending.email,
          firstName: pending.firstName,
          lastName: pending.lastName,
          phone: pending.phone,
          phoneVerified: pending.phoneVerified,
          passwordHash: pending.passwordHash,
          organizationName: pending.organizationName,
          taxId: pending.taxId,
          fiscalRegionId: pending.fiscalRegionId,
          industry: pending.industry,
          companySize: pending.companySize,
          address: pending.address,
          city: pending.city,
          state: pending.state,
          postalCode: pending.postalCode,
          countryCode: pending.countryCode,
          taxpayerKind: pending.taxpayerKind,
          fiscalProfile: pending.fiscalProfile,
        },
        manager
      );

      // An organization without a plan is exempt from every limit in the product, so this used
      // to log a warning and carry on — creating exactly the tenant that could consume without
      // bound. The payment has already been taken at this point, so failing loudly (and rolling
      // the transaction back) is the only correct outcome: the customer is charged and the
      // account is not silently mis-provisioned.
      const plan = await manager.findOne(Plan, { where: { slug: pending.planSlug } });
      if (!plan) {
        this.logger.error(
          { event: 'registration_plan_missing', pendingId, planSlug: pending.planSlug },
          '[BILLING] Paid registration references a plan that does not exist.',
        );
        throw new InternalServerError('auth.your_plan_could_not_activated_your', { pendingId });
      }
      // The paid subscription is the new organization's, and the company works under it.
      await this.subscriptions.subscribe(
        manager,
        organization.id,
        {
          product: 'erp',
          plan,
          status: subscription.status,
          periodEnd: subscription.currentPeriodEnd,
          externalCustomerId: subscription.customerId,
          externalSubscriptionId: subscription.subscriptionId,
        },
        { reason: PlanChangeReason.REGISTRATION, changedBy: user.id },
      );

      await this.recordConsent(pending, user.id, organization.id, manager);

      pending.status = PendingRegistrationStatus.COMPLETED;
      pending.organizationId = organization.id;
      await manager.save(pending);

      this.logger.log(
        {
          event: 'registration_materialized',
          organizationId: organization.id,
          planSlug: pending.planSlug,
          newIdentity: isNewIdentity,
        },
        `Materialized ${isNewIdentity ? 'a new account' : 'an additional organization'} (org ${organization.id}, plan ${pending.planSlug}).`,
      );
      // Report the tenant THIS signup created, as the idempotent path above does: for someone
      // adding a company it is not their home organization, and it is where they should land.
      // Not saved — the person's home organization is left exactly as it was.
      user.organization = organization;
      user.organizationId = organization.id;
      return { user, created: organization };
    });
  }

  private async verifyCode(target: string, type: VerificationType, code: string) {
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

  private async simulateDelay() {
    return new Promise((resolve) => setTimeout(resolve, AuthConfig.SIMULATED_DELAY_MS));
  }
}
