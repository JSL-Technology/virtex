
import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'crypto';
import { Repository, EntityManager } from 'typeorm';
import { LEGAL_DOCUMENTS } from '@virtex/shared/types';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { ConfigService } from '@nestjs/config';
import { RegisterUserDto } from './dto/register-user.dto';
import type { AdditionalCompanyFields } from './dto/add-company-checkout.dto';
import { RegistrationStrategyFactory } from './fiscal/registration-strategy.factory';
import { FiscalRegionDirectory } from '../../contracts/tenant-provisioning/tenant-provisioning.contract';
import { User } from '../../users/entities/user.entity/user.entity';
import { Organization } from '../../organizations/entities/organization.entity';
import { MailService } from '../../mail/mail.service';
import { OrganizationsService } from '../../organizations/organizations.service';
import { UserRegisteredEvent } from './events/user-registered.event';
import { createDefaultTenantRoles } from '../../roles/tenant-roles.provisioning';
import { rolesHeldIn } from '../../roles/contracts/roles-held';
import { AuthConfig } from '../../auth/auth.config';
import { PendingRegistrationStatus } from './entities/pending-registration.entity';
import {
  ClaimedRegistration,
  OpenedRegistration,
  PendingRegistrationStore,
  RegistrationFailure,
} from './persistence/pending-registration-store';
import { RegistrationAlreadySettledError } from './registration-settled.error';
import { recordSignupConsent } from './signup-consent';
import type { RegisterCheckoutDto } from './dto/register-checkout.dto';
import { Plan } from '../../saas/entities/plan.entity';
import { MembershipService } from '../../organizations/services/membership.service';
import { UserCacheService } from '../../auth/modules/user-cache.service';
import { canonicalizeTaxId, normalizeFiscalFields, storedDivision } from '../../markets';
import { RegistrationPaymentPort } from './ports/registration-payment.port';
import { BadRequestError, ConflictError, InternalServerError } from '../../i18n/localized.exception';
import { PlanChangeReason } from '../../saas/plan-change';
import { ControlPlaneService } from '../control-plane.service';
import { SignupIdentityService, UNUSABLE_PASSWORD_HASH } from '../../auth/services/signup-identity.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { InjectTenantRepository, TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';
import { actAsCreatedTenant, actAsTenantWithin } from '../../shared/tenancy/tenant-job';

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

/**
 * Signing a company up: from the form to a tenant that can post its first entry (ARQ-07).
 *
 * A control-plane process, not an authentication one. It used to be `auth/services/
 * registration.service.ts`, so the module with the most critical security perimeter imported the
 * control plane, Subscriptions, Localization and Organizations, and every commercial change (a
 * plan, a market, a provisioning step) was reviewed as a change to authentication. Identity now
 * does only what is Identity's, through `SignupIdentityService`: prove the applicant, hash the
 * credential, enrol the founder. Everything else — the pending registration and its consent, the
 * fiscal validation, the organization, its roles, its membership and founder, the country's
 * books, the subscription, the compensation when a paid signup cannot be materialised — is here.
 */
@Injectable()
export class TenantOnboardingService {
  private readonly logger = new Logger(TenantOnboardingService.name);

  constructor(
    private readonly db: TenantUnitOfWork,
    private readonly organizationsService: OrganizationsService,
    private readonly mailService: MailService,
    private readonly eventEmitter: EventEmitter2,
    private readonly registrationStrategyFactory: RegistrationStrategyFactory,
    private readonly fiscalRegions: FiscalRegionDirectory,
    @InjectTenantRepository(Organization)
    private readonly organizationRepository: Repository<Organization>,
    private readonly pendingRegistrations: PendingRegistrationStore,
    private readonly signupIdentity: SignupIdentityService,
    private readonly membershipService: MembershipService,
    private readonly configService: ConfigService,
    // RegistrationPaymentPort is provided by PaymentModule and bound to PaymentService there.
    // The port breaks the Auth ↔ Payment cycle: Auth defines the contract it needs, Payment
    // fulfills it. No forwardRef needed because PaymentModule is not imported by AuthModule anymore.
    private readonly paymentService: RegistrationPaymentPort,
    private readonly userCacheService: UserCacheService,
    private readonly controlPlane: ControlPlaneService,
    private readonly subscriptions: SubscriptionsService,
  ) {}

  /**
   * Validates a registration (the applicant through Identity, then the country's fiscal rules)
   * WITHOUT persisting anything. Throws on any failure. Honeypot is handled by
   * the caller so it can return a believable success to bots.
   */
  private async validateRegistration(dto: RegisterUserDto): Promise<void> {
    // The person: a human, in control of the mailbox (and of the phone, when a code was sent).
    await this.signupIdentity.proveApplicant(dto);

    if (dto.fax) {
      // Honeypot: stop validating but don't reveal anything. Caller short-circuits.
      return;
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
    const fiscalRegionId = await this.fiscalRegions.regionIdFor(countryCode.toUpperCase());
    if (!fiscalRegionId) {
      this.logger.error(
        { event: 'fiscal_region_missing', countryCode },
        '[REGISTRATION] Supported country has no fiscal_regions row; boot seeding failed.',
      );
      throw new InternalServerError('auth.tax_configuration_country_not_available_right');
    }
    return fiscalRegionId;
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
    // Who founds it — a new identity, or somebody who already uses the product signing up another
    // company — is Identity's decision, read before anything is written.
    const founder = await this.signupIdentity.prepareFounder(manager, {
      email: data.email,
      firstName: data.firstName,
      lastName: data.lastName,
      phone: data.phone,
      phoneVerified: data.phoneVerified,
      passwordHash: data.passwordHash,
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
    // From here this transaction is the new company's: it belonged to none until now, and all it
    // writes from here on — the roles, the membership, the books, the subscription, the consent —
    // is that company's.
    await actAsCreatedTenant(manager, organization.id);

    // Fiscal identity, written on the same row the organization was just created with. The
    // identifier has been validated arithmetically and canonicalised in this request, so it is
    // verified by construction — unlike the rows that predate the canonical form.
    organization.taxpayerKind = data.taxpayerKind;
    organization.fiscalProfile = data.fiscalProfile ?? null;
    organization.taxIdVerifiedAt = taxId ? new Date() : null;
    await manager.save(Organization, organization);

    // The same provisioning a subsidiary gets, so no path can create a tenant without its roles.
    const { administrator: adminRole } = await createDefaultTenantRoles(manager, organization.id);

    // The founder signs in to it: the identity decided above, which gains this company's
    // administrator role and nothing else when it already existed (Identity's rule).
    const founderId = await founder.enrol(organization, adminRole);
    const isNewIdentity = founder.isNewIdentity;

    // The owner's membership, written in the same transaction that creates them. Registration
    // never wrote this row, so `user_organizations` held only what a one-off backfill had put
    // there and every tenant created since was invisible to the multi-tenancy that depends on it.
    // A new founder's is also the database's (`users_join_home`); granting is idempotent.
    await this.membershipService.grant(founderId, organization.id, manager);

    // Their row, read as the company they now belong to: an existing identity's was nobody's here
    // until the membership above (`users_company_people`, `UserRowSecurity1790201900000`).
    const user = await manager.findOneOrFail(User, { where: { id: founderId } });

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
      new UserRegisteredEvent(user, organization, manager, isNewIdentity)
    );

    // The caller signs the person into the tenant they just paid for, so the principal it gets
    // back describes THAT tenant — for an existing identity the stored `organizationId` still
    // points at their previous one, which is correct in the database and wrong in this response.
    user.organization = organization;
    user.organizationId = organization.id;
    // The roles the person holds in THAT tenant, read back: the administrator role the provisioning
    // above granted, and any platform role, which applies there too. The transaction acts as the
    // new company, and the person is already its member, so the policies show exactly those.
    user.roles = await rolesHeldIn(manager, user.id, organization.id);

    return { user, organization, isNewIdentity };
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
    const passwordHash = await this.signupIdentity.trustedCredentialFor(input.password);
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
    return this.db.transaction(async (manager) => {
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

    return this.db.transaction(async (manager) => {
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
  ): Promise<OpenedRegistration | null> {
    await this.validateRegistration(dto);
    // The DTO refuses a payload without acceptance; this is the net under any caller that reaches
    // the service without the HTTP pipe. No consent, no pending registration — and so no account.
    this.assertConsent(dto as Partial<RegisterCheckoutDto>, consent);

    if (dto.fax) {
      this.logger.warn(`Spam registration detected (Honeypot): ${dto.email}`);
      await this.signupIdentity.uniformDelay();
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

    const passwordHash = await this.signupIdentity.credentialFor(dto.password);

    return this.pendingRegistrations.open(
      {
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
      // The division in the one form every door stores (`storedDivision`), as the DTO checked it.
      state: storedDivision(dto.countryCode, dto.state),
      postalCode: dto.postalCode ?? null,
      countryCode: dto.countryCode.toUpperCase(),
      planSlug,
      termsVersion: consent.termsVersion,
      privacyVersion: consent.privacyVersion,
      termsAcceptedAt: consent.acceptedAt,
      termsAcceptedIp: consent.ipAddress?.slice(0, 64) ?? null,
      termsAcceptedUserAgent: consent.userAgent?.slice(0, 255) ?? null,
      },
      PENDING_REGISTRATION_TTL_MS,
    );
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
      // constant-time `SignupIdentityService.uniformDelay`, is what makes the helpful message safe to return. The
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
      await this.signupIdentity.uniformDelay();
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
  ): Promise<OpenedRegistration> {
    const strategy = this.registrationStrategyFactory.getStrategy(dto.countryCode);
    await strategy.validate(dto as RegisterUserDto);

    const fiscalRegionId = await this.resolveFiscalRegionId(dto.countryCode);
    await this.assertTaxIdFree(dto.countryCode, dto.taxId, fiscalRegionId, identity.email);

    return this.pendingRegistrations.open(
      {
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
      // The division in the one form every door stores (`storedDivision`), as the DTO checked it.
      state: storedDivision(dto.countryCode, dto.state),
      postalCode: dto.postalCode ?? null,
      countryCode: dto.countryCode.toUpperCase(),
      planSlug,
      // Adding a company asks for no acceptance (`AddCompanyCheckoutDto`), so this signup records none.
      termsVersion: null,
      privacyVersion: null,
      termsAcceptedAt: null,
      termsAcceptedIp: null,
      termsAcceptedUserAgent: null,
      },
      PENDING_REGISTRATION_TTL_MS,
    );
  }

  async attachSessionToPending(pendingId: string, sessionId: string): Promise<void> {
    await this.pendingRegistrations.attachCheckout(pendingId, sessionId);
  }

  /**
   * Payment-first signup step 2: materializes the account from a pending registration once payment
   * is confirmed, assigns the plan and subscription facts, and marks the registration completed.
   *
   * Idempotent under concurrency. The Stripe webhook and the browser's confirm call complete the
   * same registration at once, by design. The registration is claimed with a row lock inside the
   * materialisation's transaction (`PendingRegistrationStore.claim`), so the second call waits for
   * the first to commit and then finds the company it made, and returns the same person. Reading
   * the row and then deciding, as this did before, let both create the company: the loser failed
   * on the fiscal identity and refunded the subscription the winner had bound (F-16).
   */
  async completePendingRegistration(pendingId: string, subscription: CompletedSubscriptionInfo): Promise<User> {
    try {
      return await this.materializePaidRegistration(pendingId, subscription);
    } catch (error) {
      // A registration already settled has nothing to undo: it is not this call's failure.
      if (error instanceof RegistrationAlreadySettledError) throw error;
      // The customer has ALREADY been charged at this point. A failure here used to roll the
      // transaction back and stop: no account, a live subscription that would renew next month,
      // no record that any of it happened, and a screen telling the customer to "sign in in a
      // few minutes" to an account that does not exist.
      //
      // Recording the failure and undoing the charge is the compensating action. It is done
      // outside the transaction that just rolled back, and its own failure is contained, because
      // a compensation that can throw turns one bad outcome into two.
      const settled = await this.recordMaterializationFailure(pendingId, subscription, error as Error);
      if (settled) throw new RegistrationAlreadySettledError('auth.registration_already_completed');
      throw error;
    }
  }

  /**
   * Record that a paid signup could not be materialised, and undo what is left to undo.
   *
   * What is undone is decided where the registration is held (`pending_registration_fail`), not
   * here: only a registration that was awaiting payment is marked failed, and only then is the
   * applicant told; a charge is undone for it, or for a payment with no registration behind it and
   * no company holding its subscription. A registration completed by the other call, or one whose
   * failure was already recorded, is left alone. The failed row is never deleted: it is the only
   * record that this person paid.
   *
   * Returns whether the registration turned out to be settled: then there was nothing to undo.
   */
  private async recordMaterializationFailure(
    pendingId: string,
    subscription: CompletedSubscriptionInfo,
    error: Error,
  ): Promise<boolean> {
    let failure: RegistrationFailure;
    try {
      failure = await this.pendingRegistrations.fail(pendingId, error.message, subscription.subscriptionId ?? null);
    } catch (recordError) {
      // Without the record there is no telling whether the registration was completed by the other
      // call, so its charge is NOT undone: a refund of a live account cannot be taken back, and a
      // charge without its account is what this log line and the failed registration's absence
      // surface for somebody to resolve.
      this.logger.error(
        { event: 'registration_failure_not_recorded', pendingId, subscriptionId: subscription.subscriptionId, reason: error.message },
        `[BILLING] A paid registration could not be materialised and its failure could not be recorded: ${(recordError as Error).message}. Resolve it by hand.`,
      );
      return false;
    }

    if (failure.outcome === 'settled' || failure.outcome === 'already_failed') {
      this.logger.warn(
        { event: 'registration_materialization_superseded', pendingId, outcome: failure.outcome, reason: error.message },
        failure.outcome === 'settled'
          ? 'A completion of a registration that is already settled failed; nothing was undone.'
          : 'A completion of a registration whose failure was already recorded failed; nothing was undone again.',
      );
      return failure.outcome === 'settled';
    }

    this.logger.error(
      {
        event: 'registration_materialization_failed',
        pendingId,
        outcome: failure.outcome,
        subscriptionId: subscription.subscriptionId,
        reason: error.message,
      },
      '[BILLING] A paid registration could not be materialised. The customer has been charged.',
    );
    if (subscription.subscriptionId) {
      await this.paymentService.voidOrphanedSubscription(
        subscription.subscriptionId,
        `registration ${pendingId} could not be materialised: ${error.message}`,
      );
    }
    if (failure.outcome === 'recorded') {
      try {
        await this.mailService.sendRegistrationFailedEmail(failure.addressee.email, failure.addressee.firstName, pendingId);
      } catch (mailError) {
        this.logger.error(
          { event: 'registration_failure_email_not_sent', pendingId },
          `Could not tell the customer: ${(mailError as Error).message}`,
        );
      }
    }
    return false;
  }

  private async materializePaidRegistration(pendingId: string, subscription: CompletedSubscriptionInfo): Promise<User> {
    return this.db.transaction(async (manager) => {
      // Held until this transaction ends: a second completion waits here for this one.
      const pending = await this.pendingRegistrations.claim(manager, pendingId);
      if (!pending) {
        throw new BadRequestError('auth.pending_registration_not_found_has_expired');
      }
      // Its charge was undone when the failure was recorded: an account now would be one nobody pays for.
      if (pending.status === PendingRegistrationStatus.FAILED) {
        throw new RegistrationAlreadySettledError('auth.registration_already_failed');
      }

      // Idempotency: whether THIS signup has already produced its organization — not whether a
      // user with this email exists anywhere, which has a legitimate "yes" for every customer
      // registering a second company.
      if (pending.organizationId) {
        return this.materializedBy(manager, pending, pending.organizationId);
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

      await recordSignupConsent(manager, pending, user.id, organization.id);
      await this.pendingRegistrations.complete(manager, pending.id, organization.id);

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
      return user;
    });
  }

  /**
   * The person a completed signup made, in the company it made: what the second completion of the
   * same signup returns. Read as that company, whose member they are: this transaction acts as none
   * yet, and the policies would show nothing. Whom the address names comes from its bounded
   * function (`user_mail_recipient`).
   *
   * Their company is reported, not their home organization: for an existing identity registering
   * a second company they are different rows.
   */
  private async materializedBy(manager: EntityManager, pending: ClaimedRegistration, organizationId: string): Promise<User> {
    const founder = await actAsTenantWithin(manager, organizationId, async () => {
      const [person] = (await manager.query(`SELECT id FROM public.user_mail_recipient($1)`, [pending.email])) as Array<{ id: string }>;
      const found = person ? await manager.findOne(User, { where: { id: person.id } }) : null;
      if (found) found.roles = await rolesHeldIn(manager, found.id, organizationId);
      return found;
    });
    // The company is there and its founder is not one of its people any more: the signup is
    // settled, and they sign in as anybody else does.
    if (!founder) throw new RegistrationAlreadySettledError('auth.registration_already_completed');
    founder.organization = (await manager.findOne(Organization, { where: { id: organizationId } })) ?? undefined;
    founder.organizationId = organizationId;
    return founder;
  }
}
