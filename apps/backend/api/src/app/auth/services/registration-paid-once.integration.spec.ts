import { AfterCommitService } from '../../shared/after-commit/after-commit.service';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DataSource, EntityManager } from 'typeorm';
import { RegistrationService } from './registration.service';
import { PendingRegistration, PendingRegistrationStatus } from '../entities/pending-registration.entity';
import { Organization } from '../../organizations/entities/organization.entity';
import { Plan } from '../../saas/entities/plan.entity';
import { deleteTestOrganizations, describeWithDb, newId, openTestDataSource } from '../../common/database/testing/integration-db';
import { environmentWith } from '../../config/testing/environment';

/**
 * A paid signup becomes an account once, however many are told about the payment.
 *
 * The provider's webhook and the browser coming back from the checkout both materialise it, and they
 * arrive within the same second. Neither waited for the other: both read a signup nobody had
 * completed, the second then collided with the company the first had just created, took the collision
 * for a failed signup — and cancelled and refunded the subscription of a customer whose account was
 * working, telling them by e-mail that it could not be created.
 *
 * Against the real tables, because the whole question is what two transactions see of one row.
 */
describeWithDb('a paid signup is materialised once', () => {
  let ds: DataSource;
  let plan: Plan;
  const run = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const signups: string[] = [];
  const companies: string[] = [];

  const payment = { voidOrphanedSubscription: jest.fn(async () => undefined) };
  const mail = { sendRegistrationFailedEmail: jest.fn(async () => undefined) };
  const subscribe = jest.fn(async () => ({ id: 'subscription' }));
  let service: RegistrationService;

  /** What the organizations service does that matters here — the row — slow enough for the other caller to arrive. */
  const createCompany = jest.fn(async (attributes: { legalName: string; taxId: string | null }, manager: EntityManager) => {
    await new Promise((resolve) => setTimeout(resolve, 400));
    const company = await manager.save(Organization, manager.create(Organization, { legalName: attributes.legalName, slug: `qa-signup-${await newId(ds)}`, taxId: attributes.taxId }));
    companies.push(company.id);
    return company;
  });

  const paid = (subscriptionId: string) => ({ customerId: `cus_${run}`, subscriptionId, status: 'active', currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000) });

  const signup = async (over: Partial<PendingRegistration> = {}): Promise<PendingRegistration> => {
    const repository = ds.getRepository(PendingRegistration);
    const id = await newId(ds);
    const row = await repository.save(
      repository.create({
        id,
        email: `qa-${id}@example.test`,
        firstName: 'QA',
        lastName: 'Alta',
        passwordHash: 'hashed',
        organizationName: `QA alta ${run}`,
        planSlug: plan.slug,
        status: PendingRegistrationStatus.PENDING,
        expiresAt: new Date(Date.now() + 3_600_000),
        ...over,
      }),
    );
    signups.push(row.id);
    return row;
  };

  beforeAll(async () => {
    ds = await openTestDataSource();
    plan = await ds.getRepository(Plan).save(ds.getRepository(Plan).create({ slug: `qa-signup-${run}`, name: 'QA', monthlyPriceId: `price_qa_signup_${run}` }));
    const nothing = {} as never;
    const afterCommit = new AfterCommitService(ds);
    afterCommit.onModuleInit();
    service = new RegistrationService(
      ds,
      { create: createCompany } as never,
      mail as never,
      new EventEmitter2(),
      nothing,
      nothing,
      nothing,
      nothing,
      nothing,
      ds.getRepository(Organization),
      ds.getRepository(PendingRegistration),
      nothing,
      { grant: jest.fn(async () => undefined) } as never,
      environmentWith(),
      payment as never,
      nothing,
      { recordFounder: jest.fn(async () => undefined) } as never,
      { subscribe } as never,
      afterCommit,
    );
  });

  beforeEach(() => jest.clearAllMocks());

  afterAll(async () => {
    if (!ds?.isInitialized) return;
    await ds.query(`DELETE FROM pending_registrations WHERE id = ANY($1::uuid[])`, [signups]);
    await ds.query(`DELETE FROM users WHERE email IN (SELECT 'qa-' || unnest($1::text[]) || '@example.test')`, [signups]);
    await deleteTestOrganizations(ds, ...companies);
    if (plan) await ds.query(`DELETE FROM saas_plans WHERE id = $1`, [plan.id]);
    await ds.destroy();
  });

  it('both callers get the one account, and nobody cancels its subscription', async () => {
    const { id } = await signup();
    const subscription = paid(`sub_${run}_race`);

    const [webhook, browser] = await Promise.all([
      service.completePendingRegistration(id, subscription),
      service.completePendingRegistration(id, subscription),
    ]);

    expect(browser.id).toBe(webhook.id);
    expect(browser.organizationId).toBe(webhook.organizationId);
    expect(createCompany).toHaveBeenCalledTimes(1);
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(payment.voidOrphanedSubscription).not.toHaveBeenCalled();
    expect(mail.sendRegistrationFailedEmail).not.toHaveBeenCalled();
    expect((await ds.getRepository(PendingRegistration).findOneByOrFail({ id })).status).toBe(PendingRegistrationStatus.COMPLETED);
  });

  it('a signup that cannot be created is refunded once, however many ask', async () => {
    const { id } = await signup({ planSlug: `qa-no-existe-${run}` });
    const subscription = paid(`sub_${run}_failed`);

    const answers = await Promise.allSettled([
      service.completePendingRegistration(id, subscription),
      service.completePendingRegistration(id, subscription),
    ]);

    expect(answers.map(({ status }) => status)).toEqual(['rejected', 'rejected']);
    expect(payment.voidOrphanedSubscription).toHaveBeenCalledTimes(1);
    expect(mail.sendRegistrationFailedEmail).toHaveBeenCalledTimes(1);
  });

  it('a refunded signup is not created afterwards on a subscription that no longer exists', async () => {
    const { id } = await signup({ status: PendingRegistrationStatus.FAILED, orphanedSubscriptionId: `sub_${run}_gone` });

    await expect(service.completePendingRegistration(id, { ...paid(`sub_${run}_gone`), status: 'canceled' })).rejects.toMatchObject({
      messageKey: 'auth.registration_failed_payment_returned',
    });

    expect(createCompany).not.toHaveBeenCalled();
    expect(payment.voidOrphanedSubscription).not.toHaveBeenCalled();
    expect(mail.sendRegistrationFailedEmail).not.toHaveBeenCalled();
  });

  it('nothing is refunded while the failure cannot be written down: the next delivery decides', async () => {
    const { id } = await signup({ planSlug: `qa-no-existe-${run}` });
    const repository = (service as unknown as { pendingRegistrationRepository: { update: unknown } }).pendingRegistrationRepository;
    const update = jest.spyOn(repository as never, 'update' as never).mockRejectedValueOnce(new Error('connection lost') as never);

    await expect(service.settlePaidSignup(id, paid(`sub_${run}_down`))).rejects.toThrow();

    expect(payment.voidOrphanedSubscription).not.toHaveBeenCalled();
    expect((await ds.getRepository(PendingRegistration).findOneByOrFail({ id })).status).toBe(PendingRegistrationStatus.PENDING);
    update.mockRestore();

    await expect(service.settlePaidSignup(id, paid(`sub_${run}_down`))).resolves.toBe('refunded');
    expect(payment.voidOrphanedSubscription).toHaveBeenCalledTimes(1);
    // Delivered once more, it is over: nothing is returned twice.
    await expect(service.settlePaidSignup(id, paid(`sub_${run}_down`))).resolves.toBe('refunded');
    expect(payment.voidOrphanedSubscription).toHaveBeenCalledTimes(1);
  });

  it('a payment for a signup that expired is returned: nobody else will', async () => {
    await expect(service.settlePaidSignup(await newId(ds), paid(`sub_${run}_expired`))).resolves.toBe('refunded');
    expect(payment.voidOrphanedSubscription).toHaveBeenCalledTimes(1);
  });
});
