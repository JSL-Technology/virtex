import { LEGAL_DOCUMENTS } from '@virtex/shared/types';
import { tenantRepositoryToken, TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';
import { PendingRegistrationStore } from './persistence/pending-registration-store';
import { RegistrationAlreadySettledError } from './registration-settled.error';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { RegisterCheckoutDto } from './dto/register-checkout.dto';

import { Test, TestingModule } from '@nestjs/testing';
import { TenantOnboardingService } from './tenant-onboarding.service';
import { DataSource, EntityManager } from 'typeorm';
import { recordSignupConsent } from './signup-consent';
import { OrganizationsService } from '../../organizations/organizations.service';
import { MailService } from '../../mail/mail.service';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Organization } from '../../organizations/entities/organization.entity';
import { ConflictException, InternalServerErrorException } from '@nestjs/common';
import { RegisterUserDto } from './dto/register-user.dto';
import { HumanVerifier } from '../../auth/captcha/human-verification';
import { RegistrationStrategyFactory } from './fiscal/registration-strategy.factory';
import { FiscalRegionDirectory } from '../../contracts/tenant-provisioning/tenant-provisioning.contract';
import { MfaOrchestratorService } from '../../auth/services/mfa-orchestrator.service';
import { PasswordService } from '../../auth/services/password.service';
import { JwtService } from '@nestjs/jwt';
import { MembershipService } from '../../organizations/services/membership.service';
import { RegistrationPaymentPort } from './ports/registration-payment.port';
import { ConfigService } from '@nestjs/config';
import { UserCacheService } from '../../auth/modules/user-cache.service';
import { expectLocalizedError } from '../../i18n/testing/expect-localized-error';
import { ControlPlaneService } from '../control-plane.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';
import { SignupIdentityService } from '../../auth/services/signup-identity.service';

// A new company's roles are written and read back by the database under the policies of `roles`
// and `user_roles`, which only PostgreSQL decides: that is proven as the application role in
// `roles/tenant-roles.provisioning.spec.ts` and `roles/contracts/roles-held.integration.spec.ts`.
// This suite is the orchestration around them (payment, failure, refund), on a mocked manager.
jest.mock('../../roles/tenant-roles.provisioning', () => ({
  createDefaultTenantRoles: jest.fn(async () => ({ roles: [], administrator: { id: 'role-admin', name: 'ADMINISTRATOR' } })),
}));
jest.mock('../../roles/contracts/roles-held', () => ({
  rolesHeldIn: jest.fn(async () => [{ id: 'role-admin', name: 'ADMINISTRATOR', organizationId: 'new-org' }]),
}));

describe('TenantOnboardingService', () => {
  let service: TenantOnboardingService;
  let moduleRef: TestingModule;

  const mockQueryRunner = {
    connect: jest.fn(),
    startTransaction: jest.fn(),
    commitTransaction: jest.fn(),
    rollbackTransaction: jest.fn(),
    release: jest.fn(),
    manager: {
      findOne: jest.fn(),
      // The founder's row, read back once they are the new company's member.
      findOneOrFail: jest.fn(async (_entity: unknown, { where }: { where: { id: string } }) => ({ id: where.id, email: 'test@example.com' })),
      create: jest.fn(),
      save: jest.fn(),
      // What `actAsCreatedTenant` asks of the signup's transaction: it is one, acting for no company
      // yet. The setting itself is proven in PostgreSQL (`act-as-created-tenant.integration.spec.ts`).
      queryRunner: { isTransactionActive: true },
      // Answered by what it asks: whom the address names (`user_mail_recipient`: nobody, a new
      // identity) and which company the transaction acts for (none yet). The function itself is
      // proven in PostgreSQL (`users-row-security.integration.spec.ts`).
      query: jest.fn(async (sql: string) => (sql.includes('user_mail_recipient') ? [] : [{ acting: '' }])),
    },
  };

  const mockDataSource = {
    createQueryRunner: jest.fn().mockReturnValue(mockQueryRunner),
    transaction: jest.fn(),
  };

  const mockOrganizationsService = {
    create: jest.fn(),
  };

  const mockMailService = {
    sendDuplicateRegistrationEmail: jest.fn(),
    sendRegistrationFailedEmail: jest.fn(),
  };

  // The signup's table is reached only through its functions, proven in PostgreSQL
  // (`pending-registration-row-security.integration.spec.ts`); here, what the service does with
  // what they answer.
  const mockPendingStore = {
    open: jest.fn(async () => ({ id: 'pending-1', expiresAt: new Date() })),
    attachCheckout: jest.fn(),
    claim: jest.fn(),
    complete: jest.fn(),
    fail: jest.fn(),
    purge: jest.fn(),
  };

  const mockEventEmitter = {
    emitAsync: jest.fn(),
  };

  const mockOrganizationRepo = {
      findOne: jest.fn()
  };

  const mockHumanVerifier = {
      verify: jest.fn().mockResolvedValue({ success: true, errors: [] })
  };

  // `provision` is what gives a new tenant its chart of accounts and taxes. It is part of the
  // strategy contract now because registration CALLS it — for a long time nothing did, and the
  // only caller in the repository was the strategy's own unit test.
  const mockStrategy = {
    validate: jest.fn().mockResolvedValue(true),
    provision: jest.fn().mockResolvedValue(undefined),
  };
  const mockStrategyFactory = {
      getStrategy: jest.fn().mockReturnValue(mockStrategy)
  };

  const mockFiscalRegions = { registers: jest.fn().mockResolvedValue(true) };

  const mockSubscriptions = { subscribe: jest.fn(async () => ({ id: 'subscription-1' })) };

  // Signup charges before the account exists, so a materialisation failure has to be compensated.
  const mockPaymentService = {
      voidOrphanedSubscription: jest.fn().mockResolvedValue(undefined),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TenantOnboardingService,
        // The real Identity facade (ARQ-07), over the doubles below: these tests cover the signup
        // as a whole — the human check and the codes are Identity's, the rest is onboarding's.
        SignupIdentityService,
        { provide: TenantUnitOfWork, useValue: mockDataSource },
        { provide: OrganizationsService, useValue: mockOrganizationsService },
        { provide: MailService, useValue: mockMailService },
        { provide: EventEmitter2, useValue: mockEventEmitter },
        { provide: tenantRepositoryToken(Organization), useValue: mockOrganizationRepo },
        { provide: HumanVerifier, useValue: mockHumanVerifier },
        { provide: RegistrationStrategyFactory, useValue: mockStrategyFactory },
        { provide: FiscalRegionDirectory, useValue: mockFiscalRegions },
        { provide: MfaOrchestratorService, useValue: { verifyPublicCode: jest.fn().mockResolvedValue(true) } },
        { provide: JwtService, useValue: { sign: jest.fn(), verify: jest.fn() } },
        { provide: PendingRegistrationStore, useValue: mockPendingStore },
        // Password hashing routes through PasswordService so the configured Argon2id
        // parameters and the breach check are applied consistently everywhere.
        { provide: PasswordService, useValue: { hash: jest.fn().mockResolvedValue('hashed'), assertNotBreached: jest.fn().mockResolvedValue(undefined) } },
        // Memberships are written in the same transaction as the account, so the service needs
        // the real collaborator here even though these tests assert nothing about it.
        { provide: MembershipService, useValue: { grant: jest.fn(), listFor: jest.fn().mockResolvedValue([]) } },
        // El PUERTO, no el servicio concreto: `RegistrationPaymentPort` se introdujo para
        // desacoplar Auth de PaymentService (B-01), y el módulo de prueba se quedó declarando la
        // clase. Nest no resolvía las dependencias, así que las pruebas del alta —el camino que
        // da libros a un cliente que paga— no se han ejecutado desde entonces. El doble es el
        // mismo; solo cambia con qué llave se registra.
        { provide: RegistrationPaymentPort, useValue: mockPaymentService },
        // Repairing a tenant drops the cached principals of its members, or the entitlement it
        // just wrote stays invisible until the cache expires. Nothing here asserts on it.
        { provide: UserCacheService, useValue: { clearOrganizationMembers: jest.fn() } },
        { provide: ControlPlaneService, useValue: { recordFounder: jest.fn(async () => undefined) } },
        // The subscription a signup pays for is the new organization's, in the control plane.
        { provide: SubscriptionsService, useValue: mockSubscriptions },
        { provide: ConfigService, useValue: { get: jest.fn(() => false) } },
      ],
    }).compile();

    moduleRef = module;
    service = module.get<TenantOnboardingService>(TenantOnboardingService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  /**
   * Duplicate-tenant detection during payment-first signup.
   *
   * The tax id is unique per fiscal region, not globally: the same nine digits can be a valid RNC
   * in the Dominican Republic and a valid identifier somewhere else, so the constraint has to
   * carry the region. These exercised `register()` — the unauthenticated, unpaid endpoint that no
   * longer exists — so they now go through the real signup path.
   */
  describe('human verification (through the HumanVerifier port)', () => {
    const dto = { email: 'bot@example.com', recaptchaToken: 'token-1' } as never;
    const consent = {} as never;

    it('refuses the signup when the verifier says it is not a person', async () => {
      mockHumanVerifier.verify.mockResolvedValueOnce({ success: false, errors: ['low-score'] });
      await expect(service.createPendingRegistration(dto, 'pro', consent)).rejects.toMatchObject({
        message: 'auth.security_validation_failed_re_captcha',
      });
      expect(mockHumanVerifier.verify).toHaveBeenCalledWith({ token: 'token-1', minimumScore: 0.5, action: 'register' });
    });
  });

  describe('completePendingRegistration', () => {
    const pending = {
      id: 'pending-1',
      email: 'test@example.com',
      firstName: 'Test',
      lastName: 'User',
      phone: null,
      phoneVerified: false,
      passwordHash: 'hashed',
      organizationName: 'Test Org',
      taxId: '123456789',
      // An RNC is a company's: a signup with an identifier says whose kind it is.
      taxpayerKind: 'company',
      fiscalProfile: { tipoIngresos: '01' },
      countryCode: 'DO',
      industry: null,
      companySize: null,
      address: null,
      planSlug: 'pro',
      status: 'pending',
    };

    const subscription = {
      customerId: 'cus_1',
      subscriptionId: 'sub_1',
      status: 'active',
      currentPeriodEnd: new Date(),
    };

    /** `dataSource.transaction(cb)` runs the callback with the mocked entity manager. */
    const runInTransaction = () =>
      (mockDataSource.transaction as jest.Mock).mockImplementation(
        async (cb: (m: unknown) => unknown) => cb(mockQueryRunner.manager),
      );

    it('refuses a tax id already registered in the same market', async () => {
      runInTransaction();
      mockPendingStore.claim.mockResolvedValueOnce(pending);
      (mockQueryRunner.manager.findOne as jest.Mock).mockResolvedValueOnce({ id: 'existing-org' }); // an organization already holds the tax id
      mockPendingStore.fail.mockResolvedValueOnce({ outcome: 'recorded', addressee: { email: pending.email, firstName: pending.firstName } });

      await expect(
        service.completePendingRegistration('pending-1', subscription),
      ).rejects.toThrow(ConflictException);

      expect(mockQueryRunner.manager.findOne).toHaveBeenCalledWith(Organization, {
        where: { taxId: '123456789', country: 'DO' },
      });
    });

    it('allows the same tax id in a different market', async () => {
      runInTransaction();
      mockPendingStore.claim.mockResolvedValueOnce(pending);
      (mockQueryRunner.manager.findOne as jest.Mock)
        .mockResolvedValueOnce(null) // nothing in THIS market holds the tax id
        .mockResolvedValueOnce({ id: 'plan-1', slug: 'pro' }); // the plan exists
      mockOrganizationsService.create.mockResolvedValue({ id: 'new-org', legalName: 'Test Org' });
      (mockQueryRunner.manager.create as jest.Mock).mockImplementation((_e, dto) => dto);
      (mockQueryRunner.manager.save as jest.Mock).mockResolvedValue([]);

      await expect(
        service.completePendingRegistration('pending-1', subscription),
      ).resolves.toBeDefined();

      expect(mockQueryRunner.manager.findOne).toHaveBeenCalledWith(Organization, {
        where: { taxId: '123456789', country: 'DO' },
      });
      // Claimed in the materialisation's own transaction, and completed there by the company it made.
      expect(mockPendingStore.claim).toHaveBeenCalledWith(mockQueryRunner.manager, 'pending-1');
      expect(mockPendingStore.complete).toHaveBeenCalledWith(mockQueryRunner.manager, 'pending-1', 'new-org');
    });

    it('creates the company with its whole fiscal identity on the row that creates it', async () => {
      runInTransaction();
      mockPendingStore.claim.mockResolvedValueOnce(pending);
      (mockQueryRunner.manager.findOne as jest.Mock)
        .mockResolvedValueOnce(null) // nobody in the market holds the tax id
        .mockResolvedValueOnce({ id: 'plan-1', slug: 'pro' }); // the plan exists
      mockOrganizationsService.create.mockResolvedValue({ id: 'new-org', legalName: 'Test Org' });
      (mockQueryRunner.manager.create as jest.Mock).mockImplementation((_e, dto) => dto);
      (mockQueryRunner.manager.save as jest.Mock).mockResolvedValue([]);

      await service.completePendingRegistration('pending-1', subscription);

      // The number, whose kind it is and what the authority requires travel in the INSERT: the
      // table refuses a number without its kind (`CK_organizations_taxpayer_kind`), and a second
      // save to add the kind left the first one holding exactly that (L-8b3a).
      expect(mockOrganizationsService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          taxId: '123456789',
          taxpayerKind: 'company',
          fiscalProfile: { tipoIngresos: '01' },
          taxIdVerifiedAt: expect.any(Date),
          country: 'DO',
        }),
        mockQueryRunner.manager,
      );
      expect(mockQueryRunner.manager.save).not.toHaveBeenCalledWith(Organization, expect.anything());
    });

    /**
     * The payment has already been taken by this point. Creating the organization without a plan
     * used to be a logged warning — and an organization without a plan was exempt from every
     * limit in the product, so the least-provisioned tenant was also the least restricted.
     */
    it('refuses to provision an organization whose plan does not exist', async () => {
      runInTransaction();
      mockPendingStore.claim.mockResolvedValueOnce(pending);
      mockPendingStore.fail.mockResolvedValueOnce({ outcome: 'recorded', addressee: { email: pending.email, firstName: pending.firstName } });
      (mockQueryRunner.manager.findOne as jest.Mock)
        .mockResolvedValueOnce(null) // nothing holds the tax id
        .mockResolvedValueOnce(null); // the plan slug resolves to nothing
      mockOrganizationsService.create.mockResolvedValue({ id: 'new-org', legalName: 'Test Org' });
      (mockQueryRunner.manager.create as jest.Mock).mockImplementation((_e, dto) => dto);
      (mockQueryRunner.manager.save as jest.Mock).mockResolvedValue([]);

      await expect(
        service.completePendingRegistration('pending-1', subscription),
      ).rejects.toThrow(InternalServerErrorException);
    });

    /**
     * The customer has already been charged by the time materialisation runs.
     *
     * A failure used to roll the transaction back and stop there: no account, a live subscription
     * that would renew the following month, and no record anywhere that it had happened. These
     * tests pin the compensation — mark the row, undo the charge, tell the customer — because it
     * is the part nothing would notice missing again.
     */
    describe('when a paid registration cannot be materialised', () => {
      beforeEach(() => {
        runInTransaction();
        // The pending row is claimed, then the plan lookup returns nothing.
        mockPendingStore.claim.mockResolvedValue(pending);
        (mockQueryRunner.manager.findOne as jest.Mock).mockResolvedValue(null);
        mockOrganizationsService.create.mockResolvedValue({ id: 'new-org', legalName: 'Test Org' });
        (mockQueryRunner.manager.create as jest.Mock).mockImplementation((_e, dto) => dto);
        (mockQueryRunner.manager.save as jest.Mock).mockResolvedValue([]);
        // It was awaiting payment: the failure is recorded and the applicant is to be told.
        mockPendingStore.fail.mockResolvedValue({ outcome: 'recorded', addressee: { email: pending.email, firstName: pending.firstName } });
      });

      it('records the failure against the pending registration', async () => {
        await expect(
          service.completePendingRegistration('pending-1', subscription),
        ).rejects.toThrow(InternalServerErrorException);

        expect(mockPendingStore.fail).toHaveBeenCalledWith('pending-1', expect.any(String), 'sub_1');
        expect(mockPendingStore.complete).not.toHaveBeenCalled();
      });

      it('cancels and refunds the subscription the customer paid for', async () => {
        await expect(
          service.completePendingRegistration('pending-1', subscription),
        ).rejects.toThrow(InternalServerErrorException);

        expect(mockPaymentService.voidOrphanedSubscription).toHaveBeenCalledWith(
          'sub_1',
          expect.stringContaining('pending-1'),
        );
      });

      it('tells the customer, with a reference they can quote to support', async () => {
        await expect(
          service.completePendingRegistration('pending-1', subscription),
        ).rejects.toThrow(InternalServerErrorException);

        expect(mockMailService.sendRegistrationFailedEmail).toHaveBeenCalledWith(
          pending.email,
          pending.firstName,
          'pending-1',
        );
      });

      it('still surfaces the original failure to the caller', async () => {
        // The compensation must not swallow the error: the confirm endpoint has to answer with a
        // failure, not report a success for an account that does not exist.
        await expectLocalizedError(
          service.completePendingRegistration('pending-1', subscription),
          'auth.your_plan_could_not_activated_your',
          { pendingId: 'pending-1' },
        );
      });

      /**
       * F-16: the webhook and the browser complete the same signup at once. The loser used to treat
       * its own failure as the signup's and refund the subscription the winner had bound.
       */
      it('undoes nothing when the other completion settled the signup, and says it is settled', async () => {
        mockPendingStore.fail.mockResolvedValue({ outcome: 'settled' });

        await expectLocalizedError(service.completePendingRegistration('pending-1', subscription), 'auth.registration_already_completed');
        expect(mockPaymentService.voidOrphanedSubscription).not.toHaveBeenCalled();
        expect(mockMailService.sendRegistrationFailedEmail).not.toHaveBeenCalled();
      });

      it('undoes nothing twice: a failure recorded before was already undone', async () => {
        mockPendingStore.fail.mockResolvedValue({ outcome: 'already_failed' });

        await expect(service.completePendingRegistration('pending-1', subscription)).rejects.toThrow(InternalServerErrorException);
        expect(mockPaymentService.voidOrphanedSubscription).not.toHaveBeenCalled();
        expect(mockMailService.sendRegistrationFailedEmail).not.toHaveBeenCalled();
      });

      it('undoes a charge with no signup behind it, and tells nobody it has no address for', async () => {
        mockPendingStore.fail.mockResolvedValue({ outcome: 'absent' });

        await expect(service.completePendingRegistration('pending-1', subscription)).rejects.toThrow(InternalServerErrorException);
        expect(mockPaymentService.voidOrphanedSubscription).toHaveBeenCalledWith('sub_1', expect.stringContaining('pending-1'));
        expect(mockMailService.sendRegistrationFailedEmail).not.toHaveBeenCalled();
      });

      it('undoes nothing when the failure cannot be recorded: a refund of a live account cannot be taken back', async () => {
        mockPendingStore.fail.mockRejectedValue(new Error('connection lost'));

        await expect(service.completePendingRegistration('pending-1', subscription)).rejects.toThrow(InternalServerErrorException);
        expect(mockPaymentService.voidOrphanedSubscription).not.toHaveBeenCalled();
        expect(mockMailService.sendRegistrationFailedEmail).not.toHaveBeenCalled();
      });
    });

    it('does not materialise again a signup whose failure was recorded and refunded', async () => {
      runInTransaction();
      mockPendingStore.claim.mockResolvedValueOnce({ ...pending, status: 'failed' });

      await expectLocalizedError(service.completePendingRegistration('pending-1', subscription), 'auth.registration_already_failed');
      expect(mockOrganizationsService.create).not.toHaveBeenCalled();
      expect(mockPendingStore.fail).not.toHaveBeenCalled();
      expect(mockPaymentService.voidOrphanedSubscription).not.toHaveBeenCalled();
    });

    it('answers a settled signup as settled, so the payment webhook acknowledges it', async () => {
      runInTransaction();
      mockPendingStore.claim.mockResolvedValueOnce({ ...pending, status: 'failed' });

      await expect(service.completePendingRegistration('pending-1', subscription)).rejects.toBeInstanceOf(RegistrationAlreadySettledError);
    });
  });


  /**
   * A signed-in person adding another company. The identity is the session's, never the body's;
   * the company goes through the same fiscal validation and duplicate check as a signup; and the
   * stored password hash can never be signed into, because the existing account keeps its own.
   */
  /**
   * The phone is optional, and so is its verification. The signup screen lets a person continue
   * with the number unverified when the SMS channel is down and promises they can confirm it later;
   * the server used to refuse exactly that payload on the last step.
   */
  describe('phone verification at signup', () => {
    const dto = {
      email: 'owner@example.do',
      emailVerificationCode: '123456',
      phone: '+18095551234',
      recaptchaToken: 'token',
      countryCode: 'DO',
      taxId: '131234569',
    } as unknown as RegisterUserDto;
    const validate = (input: RegisterUserDto) =>
      (service as unknown as { validateRegistration(d: RegisterUserDto): Promise<void> }).validateRegistration(input);

    it('accepts a phone number without a code, leaving it unverified', async () => {
      await expect(validate(dto)).resolves.toBeUndefined();
    });

    it('still checks a code when one is sent', async () => {
      // The code is checked by Identity, through the same orchestrator every public code goes to.
      const mfa = moduleRef.get(MfaOrchestratorService) as unknown as { verifyPublicCode: jest.Mock };
      await validate({ ...dto, phoneVerificationCode: '654321' } as RegisterUserDto);
      expect(mfa.verifyPublicCode).toHaveBeenCalledWith('+18095551234', expect.anything(), '654321');
    });
  });

  /**
   * QA C-07: an account could be created without accepting the Terms, and an acceptance given
   * could not be shown afterwards. The pending signup now carries it — editions, when, from where —
   * and the account is materialised with it.
   */
  describe('consent to the Terms and the Privacy policy', () => {
    const dto = {
      email: 'owner@example.do',
      emailVerificationCode: '123456',
      recaptchaToken: 'token',
      countryCode: 'DO',
      taxpayerKind: 'company',
      taxId: '131234569',
      password: 'Sup3r-Segura-2026!',
      firstName: 'Ana',
      lastName: 'Pérez',
      organizationName: 'Acme',
      address: 'Av. Winston Churchill 1099',
      city: 'Santo Domingo',
      state: '01',
      acceptTerms: true,
      termsVersion: LEGAL_DOCUMENTS.terms.version,
      privacyVersion: LEGAL_DOCUMENTS.privacy.version,
    } as unknown as RegisterUserDto;
    const consent = {
      termsVersion: LEGAL_DOCUMENTS.terms.version,
      privacyVersion: LEGAL_DOCUMENTS.privacy.version,
      acceptedAt: new Date('2026-10-12T10:00:00Z'),
      ipAddress: '203.0.113.7',
      userAgent: 'jest',
    };

    beforeEach(() => {
      mockFiscalRegions.registers.mockResolvedValue(true);
    });

    it('stores which editions were accepted, when, and from which address', async () => {
      const pending = await service.createPendingRegistration(dto, 'pro', consent);

      expect(pending).toEqual({ id: 'pending-1', expiresAt: expect.any(Date) });
      expect(mockPendingStore.open).toHaveBeenCalledWith(
        expect.objectContaining({
          termsVersion: LEGAL_DOCUMENTS.terms.version,
          privacyVersion: LEGAL_DOCUMENTS.privacy.version,
          termsAcceptedAt: consent.acceptedAt,
          termsAcceptedIp: '203.0.113.7',
          termsAcceptedUserAgent: 'jest',
        }),
        expect.any(Number),
      );
    });

    it('refuses a signup that did not accept, before anything is stored', async () => {
      await expect(
        service.createPendingRegistration({ ...dto, acceptTerms: false } as unknown as RegisterUserDto, 'pro', consent),
      ).rejects.toMatchObject({ messageKey: 'validation.register_checkout.terms_must_be_accepted' });
      expect(mockPendingStore.open).not.toHaveBeenCalled();
    });

    it('refuses an edition that is no longer in force', async () => {
      await expect(
        service.createPendingRegistration(dto, 'pro', { ...consent, termsVersion: '2020-01-01' }),
      ).rejects.toMatchObject({ messageKey: 'validation.register_checkout.legal_version_outdated' });
    });

    it('rejects the payload at the edge when the box was not ticked', async () => {
      const payload = plainToInstance(RegisterCheckoutDto, { acceptTerms: false, termsVersion: 'old', privacyVersion: 'old' });
      const errors = await validate(payload);
      const byProperty = Object.fromEntries(errors.map((e) => [e.property, Object.values(e.constraints ?? {})]));
      expect(byProperty['acceptTerms']).toContain('validation.register_checkout.terms_must_be_accepted');
      expect(byProperty['termsVersion']).toContain('validation.register_checkout.legal_version_outdated');
      expect(byProperty['privacyVersion']).toContain('validation.register_checkout.legal_version_outdated');
    });

    it('copies the acceptance onto the person when the account is materialised', async () => {
      const manager = { create: jest.fn((_e: unknown, row: unknown) => row), save: jest.fn() };

      await recordSignupConsent(
        manager as unknown as EntityManager,
        {
          termsVersion: LEGAL_DOCUMENTS.terms.version,
          privacyVersion: LEGAL_DOCUMENTS.privacy.version,
          termsAcceptedAt: consent.acceptedAt,
          termsAcceptedIp: '203.0.113.7',
          termsAcceptedUserAgent: 'jest',
        },
        'user-1',
        'org-1',
      );

      const rows = manager.save.mock.calls[0][1];
      expect(rows).toEqual([
        expect.objectContaining({ userId: 'user-1', organizationId: 'org-1', document: 'terms', version: LEGAL_DOCUMENTS.terms.version, ipAddress: '203.0.113.7' }),
        expect.objectContaining({ document: 'privacy', version: LEGAL_DOCUMENTS.privacy.version }),
      ]);
    });

    it('invents no acceptance for a signup that predates consent being recorded', async () => {
      const manager = { create: jest.fn(), save: jest.fn() };
      await recordSignupConsent(
        manager as unknown as EntityManager,
        { termsVersion: null, privacyVersion: null, termsAcceptedAt: null, termsAcceptedIp: null, termsAcceptedUserAgent: null },
        'user-1',
        'org-1',
      );
      expect(manager.save).not.toHaveBeenCalled();
    });
  });

  describe('provisionTenantDirect (the development seeder)', () => {
    // It reused the signup's message, which tells a customer their payment is being reversed and
    // quotes a reference it was never given (`{{pendingId}}`): there is no payment on this path.
    it('refuses the tenant when the plan catalogue is empty, saying that is what is missing', async () => {
      (mockDataSource.transaction as jest.Mock).mockImplementation(async (cb: (m: unknown) => unknown) => cb(mockQueryRunner.manager));
      // Nothing holds the tax id, no plan has the slug, and no plan is active.
      (mockQueryRunner.manager.findOne as jest.Mock).mockResolvedValue(null);
      mockOrganizationsService.create.mockResolvedValue({ id: 'dev-org', legalName: 'Dev Org' });
      (mockQueryRunner.manager.create as jest.Mock).mockImplementation((_e, dto) => dto);
      (mockQueryRunner.manager.save as jest.Mock).mockResolvedValue([]);

      await expectLocalizedError(
        service.provisionTenantDirect({
          email: 'dev@example.com',
          firstName: 'Dev',
          lastName: 'Seeder',
          password: 'a long development password',
          organizationName: 'Dev Org',
          countryCode: 'DO',
        }),
        'auth.no_subscription_plan_in_catalogue',
      );
    });
  });

  describe('createPendingAdditionalCompany', () => {
    const identity = { email: 'ana@example.com', firstName: 'Ana', lastName: 'Pérez' };
    const company = {
      organizationName: 'Segunda Empresa SRL',
      countryCode: 'do',
      taxpayerKind: 'company',
      taxId: '131000001',
      address: 'Av. 27 de Febrero 1',
      city: 'Santo Domingo',
      // The Distrito Nacional, by the code the DGII publishes for it: its name or an abbreviation
      // is no division of the Dominican Republic, and the signup is refused rather than stored
      // without one.
      state: '01',
    } as never;

    beforeEach(() => {
      mockFiscalRegions.registers.mockResolvedValue(true);
    });

    it('builds the pending company from the session identity, with an unusable password', async () => {
      mockOrganizationRepo.findOne.mockResolvedValue(null);

      await service.createPendingAdditionalCompany(identity, company, 'pro');

      expect(mockStrategy.validate).toHaveBeenCalled();
      expect(mockPendingStore.open).toHaveBeenCalledWith(
        expect.objectContaining({
          email: 'ana@example.com',
          firstName: 'Ana',
          lastName: 'Pérez',
          organizationName: 'Segunda Empresa SRL',
          countryCode: 'DO',
          planSlug: 'pro',
          passwordHash: '!unusable',
        }),
        expect.any(Number),
      );
      // The country is the market's only statement: no region id travels beside it.
      expect(mockPendingStore.open).toHaveBeenCalledWith(expect.not.objectContaining({ fiscalRegionId: expect.anything() }), expect.any(Number));
    });

    it('refuses a market the fiscal catalogue does not register, before any payment', async () => {
      mockFiscalRegions.registers.mockResolvedValue(false);

      await expect(service.createPendingAdditionalCompany(identity, company, 'pro')).rejects.toMatchObject({
        messageKey: 'auth.tax_configuration_country_not_available_right',
      });
      expect(mockFiscalRegions.registers).toHaveBeenCalledWith('do');
      expect(mockPendingStore.open).not.toHaveBeenCalled();
    });

    it('refuses a company whose tax id is already on the platform, before any payment', async () => {
      mockOrganizationRepo.findOne.mockResolvedValue({ id: 'taken' });
      jest.spyOn(moduleRef.get(SignupIdentityService), 'uniformDelay').mockResolvedValue();

      await expect(service.createPendingAdditionalCompany(identity, company, 'pro')).rejects.toMatchObject({
        messageKey: 'auth.organization_tax_id_already_registered',
      });
      expect(mockPendingStore.open).not.toHaveBeenCalled();
    });
  });
});
