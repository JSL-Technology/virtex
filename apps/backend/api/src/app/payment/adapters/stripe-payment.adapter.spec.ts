import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { PaidSignupRegistry } from '../../contracts/registration/paid-signup.contract';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { BadRequestException, ConflictException } from '@nestjs/common';
import Stripe from 'stripe';
import { StripePaymentAdapter } from './stripe-payment.adapter';
import { STRIPE_CLIENT } from '../stripe/stripe.provider';
import { Organization } from '../../organizations/entities/organization.entity';
import { SaasService } from '../../saas/saas.service';
import { BillingStateService } from '../billing-state.service';
import { PlanChangeReason } from '../../saas/plan-change';
import { SubscriptionsService } from '../../control-plane/subscriptions/subscriptions.service';
import type { StartPlanChangeRequest } from '../payment-gateway.port';

/**
 * The payment adapter had NO tests. None.
 *
 * 836 lines handling money: webhook signature verification, subscription lifecycle, dunning, the
 * compensation that refunds a customer whose account could not be created, and the reconciliation
 * endpoint that once let any member of any tenant point their employer's billing relationship at
 * their own Stripe customer. Meanwhile 458 lines of tests covered tax-id check digits, which
 * cannot lose anybody money.
 *
 * These pin the behaviours whose failure is silent — the ones where the code carries on and the
 * customer, or the ledger, is quietly wrong. The billing state is recorded by the REAL
 * `BillingStateService` on subscriptions kept in memory the way the control plane keeps them —
 * one subscription, the companies that work under it — so the dunning window and the plan rules
 * asserted here are the ones production runs. `billing-state.integration.spec.ts` proves the same
 * writes against PostgreSQL with its row-level policies on.
 */
describe('StripePaymentAdapter', () => {
  let adapter: StripePaymentAdapter;

  const stripe = {
    webhooks: { constructEvent: jest.fn() },
    subscriptions: { retrieve: jest.fn(), cancel: jest.fn() },
    invoices: { list: jest.fn() },
    refunds: { create: jest.fn() },
    checkout: { sessions: { retrieve: jest.fn(), create: jest.fn() } },
    billingPortal: { sessions: { create: jest.fn() } },
    prices: { retrieve: jest.fn() },
    customers: { create: jest.fn(), retrieve: jest.fn() },
  };

  const starter = { id: 'plan-starter', slug: 'starter', productCode: 'erp' };
  const pro = { id: 'plan-pro', slug: 'pro', productCode: 'erp' };
  const plansByPrice: Record<string, typeof starter> = { price_starter: starter, price_pro: pro };

  const order: string[] = [];
  const organizationRepository = { findOne: jest.fn(), save: jest.fn(), update: jest.fn() };
  const saasService = {
    clearOrganizationCache: jest.fn(async (id: string) => void order.push(`invalidate:${id}`)),
    planForPrice: jest.fn(async (priceId?: string | null) => (priceId ? plansByPrice[priceId] ?? null : null)),
    getPlans: jest.fn().mockResolvedValue([]),
  };
  const eventEmitter = { emit: jest.fn() };
  const paidSignups = { settle: jest.fn(async (): Promise<'created' | 'refunded'> => 'created') };

  /** A subscription as the control plane keeps it. */
  interface HeldSubscription {
    id: string;
    subscriberOrganizationId: string;
    productCode: 'erp';
    planId: string | null;
    status: string | null;
    periodStart: Date | null;
    periodEnd: Date | null;
    gracePeriodEnd: Date | null;
    externalCustomerId: string | null;
    externalSubscriptionId: string | null;
  }
  /** The subscriptions, and the subscription each company works under. */
  let held: Map<string, HeldSubscription>;
  let enabled: Map<string, string>;
  let customersOfOthers: Set<string>;

  const subscribed = (companies: string[], over: Partial<HeldSubscription> = {}): HeldSubscription => {
    const subscription: HeldSubscription = {
      id: `subscription-${held.size + 1}`,
      subscriberOrganizationId: 'customer-1',
      productCode: 'erp',
      planId: starter.id,
      status: 'active',
      periodStart: null,
      periodEnd: null,
      gracePeriodEnd: null,
      externalCustomerId: 'cus_1',
      externalSubscriptionId: 'sub_1',
      ...over,
    };
    held.set(subscription.id, subscription);
    companies.forEach((company) => enabled.set(company, subscription.id));
    return subscription;
  };

  /** `SubscriptionsService` over the two maps: what the control plane answers and records. */
  const subscriptions = {
    subscriptionBilledBy: jest.fn(async (_m: unknown, externalId: string) =>
      [...held.values()].find((subscription) => subscription.externalSubscriptionId === externalId) ?? null,
    ),
    subscriptionForBilling: jest.fn(async (_m: unknown, company: string) => {
      const id = enabled.get(company);
      return id ? held.get(id) : subscribed([company], { planId: null, status: null, externalCustomerId: null, externalSubscriptionId: null });
    }),
    companiesUnder: jest.fn(async (_m: unknown, subscriptionId: string) =>
      [...enabled.entries()].filter(([, id]) => id === subscriptionId).map(([company]) => company).sort(),
    ),
    customerPaysForAnother: jest.fn(async (_m: unknown, customer: string) => customersOfOthers.has(customer)),
    recordProviderState: jest.fn(async (_m: unknown, subscription: HeldSubscription, state: Partial<HeldSubscription>) => {
      Object.assign(subscription, Object.fromEntries(Object.entries(state).filter(([, value]) => value !== undefined)));
    }),
    changePlan: jest.fn(async (_m: unknown, subscription: HeldSubscription, plan: { id: string }) => {
      const changed = subscription.planId !== plan.id;
      subscription.planId = plan.id;
      return changed;
    }),
  };

  /**
   * The entity manager handed to `dataSource.transaction`. `query` claims webhook events, says
   * which organizations exist, and answers the billed-through-parent lookup from `parentOf`.
   */
  let parentOf: Record<string, { id: string; legal_name: string }> = {};
  /** Event ids already claimed by an earlier delivery. */
  let claimedEvents = new Set<string>();
  const manager = {
    findOne: jest.fn(),
    find: jest.fn(async () => []),
    save: jest.fn(async (_entity: unknown, row: unknown) => row),
    query: jest.fn(async (sql: string, [id]: [string]) => {
      if (sql.includes('payment_webhook_events')) {
        if (claimedEvents.has(id)) return [];
        claimedEvents.add(id);
        return [{ id }];
      }
      if (sql.includes('FROM "organizations" WHERE "id"')) return enabled.has(id) ? [{ exists: 1 }] : [];
      return parentOf[id] ? [parentOf[id]] : [];
    }),
  };
  const dataSource = {
    transaction: jest.fn(async (cb: (m: unknown) => unknown) => {
      const result = await cb(manager);
      order.push('commit');
      return result;
    }),
  };

  const subscription = (over: Partial<Stripe.Subscription> & { prices?: string[] } = {}) => {
    const { prices = ['price_starter'], ...rest } = over;
    return {
      id: 'sub_1',
      customer: 'cus_1',
      status: 'active',
      items: { data: prices.map((price, index) => ({ id: `si_${index}`, quantity: 1, price: { id: price } })) },
      ...rest,
    };
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    order.length = 0;
    held = new Map();
    enabled = new Map();
    customersOfOthers = new Set();
    parentOf = {};
    claimedEvents = new Set();
    manager.findOne.mockResolvedValue(null);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        StripePaymentAdapter,
        BillingStateService,
        { provide: SubscriptionsService, useValue: subscriptions },
        { provide: STRIPE_CLIENT, useValue: stripe },
        { provide: getRepositoryToken(Organization), useValue: organizationRepository },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string) => (key === 'STRIPE_WEBHOOK_SECRET' ? 'whsec_test' : undefined)),
          },
        },
        { provide: DataSource, useValue: dataSource },
        { provide: SaasService, useValue: saasService },
        { provide: EventEmitter2, useValue: eventEmitter },
        { provide: PaidSignupRegistry, useValue: paidSignups },
      ],
    }).compile();

    adapter = module.get(StripePaymentAdapter);
  });

  const signedEvent = (event: Partial<Stripe.Event>) => {
    stripe.webhooks.constructEvent.mockReturnValue(event);
    return adapter.handleWebhook(Buffer.from('{}'), 'sig');
  };

  describe('webhook authentication', () => {
    it('refuses a payload whose signature does not verify', async () => {
      stripe.webhooks.constructEvent.mockImplementation(() => {
        throw new Error('No signatures found matching the expected signature');
      });

      await expect(adapter.handleWebhook(Buffer.from('{}'), 'bad')).rejects.toBeInstanceOf(
        BadRequestException,
      );
      // Nothing may be processed before the signature is proven: this endpoint is public by
      // necessity, and the signature IS its authentication.
      expect(dataSource.transaction).not.toHaveBeenCalled();
    });

    it('verifies against the RAW body, not a re-serialised one', async () => {
      const raw = Buffer.from('{"id":"evt_1"}');
      stripe.webhooks.constructEvent.mockReturnValue({ id: 'evt_1', type: 'ping' } as never);

      await adapter.handleWebhook(raw, 'sig');

      // Re-serialising the parsed body changes key order and whitespace, and every signature
      // then fails. The application is created with `rawBody: true` precisely for this.
      expect(stripe.webhooks.constructEvent).toHaveBeenCalledWith(raw, 'sig', 'whsec_test');
    });

    it('processes an event exactly once', async () => {
      claimedEvents.add('evt_1'); // an earlier delivery claimed it
      subscribed(['org-1']);
      stripe.subscriptions.retrieve.mockResolvedValue(subscription());

      await expect(
        signedEvent({ id: 'evt_1', type: 'invoice.paid', data: { object: { subscription: 'sub_1' } } } as never),
      ).resolves.toMatchObject({ processed: true });

      // The webhook and the browser redirect race constantly, and Stripe retries on any non-2xx.
      expect(subscriptions.recordProviderState).not.toHaveBeenCalled();
      expect(saasService.clearOrganizationCache).not.toHaveBeenCalled();
    });

    it('claims the event before it does any of the work', async () => {
      subscribed(['org-1']);
      stripe.subscriptions.retrieve.mockResolvedValue(subscription());

      await signedEvent({ id: 'evt_claim', type: 'customer.subscription.updated', data: { object: { id: 'sub_1' } } } as never);

      // First statement of the transaction: an atomic claim, not a read followed by a late insert.
      expect(manager.query.mock.calls[0][0]).toMatch(/INSERT INTO "payment_webhook_events".*ON CONFLICT \("id"\) DO NOTHING/);
      expect(subscriptions.subscriptionBilledBy.mock.invocationCallOrder[0]).toBeGreaterThan(manager.query.mock.invocationCallOrder[0]);
    });
  });

  describe('a plan changed at Stripe reaches the product', () => {
    it('moves the plan when the subscription’s price changes', async () => {
      // The customer moved from Starter to Pro on Stripe's page. The handler synced the status and
      // the period and ignored the price, so Stripe charged Pro and the product enforced Starter.
      const billed = subscribed(['org-1']);
      stripe.subscriptions.retrieve.mockResolvedValue(subscription({ prices: ['price_pro'] }));

      await signedEvent({
        id: 'evt_plan',
        type: 'customer.subscription.updated',
        data: { object: { id: 'sub_1' } },
      } as never);

      expect(subscriptions.changePlan).toHaveBeenCalledWith(manager, billed, pro, {
        reason: PlanChangeReason.PROVIDER_UPDATE,
        changedBy: null,
      });
      expect(billed.planId).toBe(pro.id);
    });

    it('reads the subscription as Stripe has it NOW, not as the event froze it', async () => {
      // Events arrive out of order. The payload of an older event says Starter; Stripe says Pro.
      subscribed(['org-1'], { planId: pro.id });
      stripe.subscriptions.retrieve.mockResolvedValue(subscription({ prices: ['price_pro'] }));

      await signedEvent({
        id: 'evt_old',
        type: 'customer.subscription.updated',
        data: { object: { id: 'sub_1', items: { data: [{ price: { id: 'price_starter' } }] } } },
      } as never);

      expect(stripe.subscriptions.retrieve).toHaveBeenCalledWith('sub_1');
      expect(subscriptions.changePlan).toHaveBeenCalledWith(manager, expect.anything(), pro, expect.anything());
    });

    it('reaches every company that works under the subscription, because there is one subscription', async () => {
      // A subsidiary created under its parent works under the parent's subscription. `findOne`
      // updated whichever company the database returned, and a cancellation left the rest of the
      // group entitled.
      const billed = subscribed(['org-parent', 'org-sub']);
      stripe.subscriptions.retrieve.mockResolvedValue(subscription({ status: 'canceled' }));

      await signedEvent({
        id: 'evt_cancel',
        type: 'customer.subscription.deleted',
        data: { object: { id: 'sub_1' } },
      } as never);

      expect(billed.status).toBe('canceled');
      expect(subscriptions.recordProviderState).toHaveBeenCalledTimes(1);
      expect(saasService.clearOrganizationCache).toHaveBeenCalledWith('org-parent');
      expect(saasService.clearOrganizationCache).toHaveBeenCalledWith('org-sub');
    });

    it('does not apply the plan of a subscription that is not in force', async () => {
      // A checkout paid by bank slip completes `incomplete`: the plan is not the customer's until
      // the payment lands and Stripe reports the subscription active.
      const billed = subscribed(['org-1']);
      stripe.subscriptions.retrieve.mockResolvedValue(subscription({ status: 'incomplete', prices: ['price_pro'] }));

      await signedEvent({
        id: 'evt_incomplete',
        type: 'customer.subscription.updated',
        data: { object: { id: 'sub_1' } },
      } as never);

      expect(subscriptions.changePlan).not.toHaveBeenCalled();
      expect(billed.planId).toBe(starter.id);
    });

    it('invalidates the cached entitlement only after the change has committed', async () => {
      // Inside the transaction, a concurrent request could cache the OLD plan again before the
      // new one was visible, and keep serving it for a full TTL.
      subscribed(['org-1']);
      stripe.subscriptions.retrieve.mockResolvedValue(subscription({ prices: ['price_pro'] }));

      await signedEvent({ id: 'evt_order', type: 'customer.subscription.updated', data: { object: { id: 'sub_1' } } } as never);

      expect(order).toEqual(['commit', 'invalidate:org-1']);
    });

    it('a cache outage after the commit does not fail the webhook', async () => {
      // The database is already right; failing would make Stripe redeliver an event that is now
      // recorded as processed, and the cached principal expires on its own.
      subscribed(['org-1']);
      stripe.subscriptions.retrieve.mockResolvedValue(subscription());
      saasService.clearOrganizationCache.mockRejectedValueOnce(new Error('redis down'));

      await expect(
        signedEvent({ id: 'evt_redis', type: 'customer.subscription.updated', data: { object: { id: 'sub_1' } } } as never),
      ).resolves.toMatchObject({ processed: true });
    });

    it('a subscription that bills nobody of ours yet is left for its checkout to record', async () => {
      stripe.subscriptions.retrieve.mockResolvedValue(subscription({ id: 'sub_unknown' }));

      await expect(
        signedEvent({ id: 'evt_unknown', type: 'customer.subscription.updated', data: { object: { id: 'sub_unknown' } } } as never),
      ).resolves.toMatchObject({ processed: true });
      expect(subscriptions.recordProviderState).not.toHaveBeenCalled();
    });
  });

  describe('dunning', () => {
    const invoice = {
      id: 'in_1',
      amount_due: 4900,
      currency: 'usd',
      attempt_count: 1,
      next_payment_attempt: 1_700_000_000,
      subscription: 'sub_1',
    };

    it('opens a bounded grace period on the FIRST failed charge', async () => {
      const billed = subscribed(['org-1']);
      stripe.subscriptions.retrieve.mockResolvedValue(subscription({ status: 'past_due' }));

      await signedEvent({
        id: 'evt_2',
        type: 'invoice.payment_failed',
        data: { object: invoice },
      } as never);

      // Waiting for Stripe's subscription status to change means waiting out the whole retry
      // schedule — roughly a fortnight in which nothing can tell a paying customer from one whose
      // card has been failing.
      expect(billed.status).toBe('past_due');
      expect(billed.gracePeriodEnd).toBeInstanceOf(Date);
      expect(eventEmitter.emit).toHaveBeenCalledWith(
        'billing.payment_failed',
        expect.objectContaining({ organizationId: 'org-1', gracePeriodEnd: billed.gracePeriodEnd }),
      );
    });

    it('a second failed retry leaves the window where the first one opened it', async () => {
      // It used to be reset to «now + N days» on every failure, so the bounded grace period lasted
      // as long as Stripe kept retrying, plus N days.
      const opened = new Date(Date.now() + 2 * 24 * 3_600_000);
      const billed = subscribed(['org-1'], { gracePeriodEnd: opened, status: 'past_due' });
      stripe.subscriptions.retrieve.mockResolvedValue(subscription({ status: 'past_due' }));

      await signedEvent({ id: 'evt_retry', type: 'invoice.payment_failed', data: { object: invoice } } as never);

      expect(billed.gracePeriodEnd).toBe(opened);
    });

    it('never shortens a grace period that is already running', async () => {
      const farFuture = new Date(Date.now() + 90 * 24 * 3_600_000);
      const billed = subscribed(['org-1'], { gracePeriodEnd: farFuture, status: 'past_due' });
      stripe.subscriptions.retrieve.mockResolvedValue(subscription({ status: 'unpaid' }));

      await signedEvent({
        id: 'evt_3',
        type: 'invoice.payment_failed',
        data: { object: invoice },
      } as never);

      // Neither a failed retry nor the subscription turning `unpaid` cuts short a window an
      // operator granted deliberately.
      expect(billed.gracePeriodEnd).toBe(farFuture);
    });

    it('clears the grace period when the customer recovers, and invalidates the cache', async () => {
      const billed = subscribed(['org-1'], { gracePeriodEnd: new Date(), status: 'past_due' });
      stripe.subscriptions.retrieve.mockResolvedValue(subscription({ status: 'active' }));

      await signedEvent({
        id: 'evt_4',
        type: 'invoice.paid',
        data: { object: { ...invoice, amount_paid: 4900 } },
      } as never);

      expect(billed.status).toBe('active');
      expect(billed.gracePeriodEnd).toBeNull();
      // The entitlement guard reads the status from the CACHED principal. Without this the
      // customer stays locked out of the very page they just paid on.
      expect(saasService.clearOrganizationCache).toHaveBeenCalledWith('org-1');
    });

    it('tells the company that pays, not every company billed through it', async () => {
      subscribed(['org-parent', 'org-sub']);
      parentOf = { 'org-sub': { id: 'org-parent', legal_name: 'QA Matriz' } };
      stripe.subscriptions.retrieve.mockResolvedValue(subscription({ status: 'past_due' }));

      await signedEvent({ id: 'evt_5', type: 'invoice.payment_failed', data: { object: invoice } } as never);

      const notified = eventEmitter.emit.mock.calls.map(([, payload]) => (payload as { organizationId: string }).organizationId);
      expect(notified).toEqual(['org-parent']);
    });
  });

  describe('a checkout the webhook reports as completed', () => {
    const completed = (customer: string) => ({
      id: 'evt_checkout',
      type: 'checkout.session.completed',
      data: { object: { id: 'cs_1', customer, subscription: 'sub_new', metadata: { organizationId: 'org-1', initiatedBy: 'user-1' } } },
    });

    it('records the new subscription on the one the organization works under, naming who bought it', async () => {
      const billed = subscribed(['org-1', 'org-2'], { externalSubscriptionId: 'sub_old' });
      stripe.subscriptions.retrieve.mockResolvedValue(subscription({ id: 'sub_new', prices: ['price_pro'] }));

      await signedEvent(completed('cus_1') as never);

      expect(billed.externalSubscriptionId).toBe('sub_new');
      expect(subscriptions.changePlan).toHaveBeenCalledWith(manager, billed, pro, { reason: PlanChangeReason.CHECKOUT, changedBy: 'user-1' });
      expect(order).toEqual(['commit', 'invalidate:org-1', 'invalidate:org-2']);
    });

    it('hands a paid signup to identity, and is delivered again while nobody could end it', async () => {
      const signup = {
        id: 'evt_signup',
        type: 'checkout.session.completed',
        data: { object: { id: 'cs_2', customer: 'cus_9', subscription: 'sub_new', metadata: { pendingRegistrationId: 'pending-1' } } },
      };
      stripe.subscriptions.retrieve.mockResolvedValue(subscription({ id: 'sub_new', prices: ['price_pro'] }));

      // As an event, what the listener threw was logged and lost: the webhook answered «processed».
      paidSignups.settle.mockRejectedValueOnce(new Error('connection lost'));
      await expect(signedEvent(signup as never)).rejects.toThrow('connection lost');

      await expect(signedEvent({ ...signup, id: 'evt_signup_again' } as never)).resolves.toMatchObject({ processed: true });
      expect(paidSignups.settle).toHaveBeenLastCalledWith('pending-1', expect.objectContaining({ customerId: 'cus_9', subscriptionId: 'sub_new' }));
    });

    it('does not apply a checkout paid by a customer other than the organization’s', async () => {
      const billed = subscribed(['org-1'], { externalCustomerId: 'cus_theirs', externalSubscriptionId: 'sub_old' });
      stripe.subscriptions.retrieve.mockResolvedValue(subscription({ id: 'sub_new', customer: 'cus_other', prices: ['price_pro'] }));

      await signedEvent(completed('cus_other') as never);

      expect(billed.externalSubscriptionId).toBe('sub_old');
      expect(subscriptions.recordProviderState).not.toHaveBeenCalled();
    });

    it('does not apply a provider subscription already recorded on another contract', async () => {
      subscribed(['org-stranger'], { id: 'subscription-stranger', subscriberOrganizationId: 'customer-2', externalSubscriptionId: 'sub_new' } as never);
      const billed = subscribed(['org-1'], { externalSubscriptionId: 'sub_old' });
      stripe.subscriptions.retrieve.mockResolvedValue(subscription({ id: 'sub_new', prices: ['price_pro'] }));

      await signedEvent(completed('cus_1') as never);

      expect(billed.externalSubscriptionId).toBe('sub_old');
      expect(subscriptions.changePlan).not.toHaveBeenCalled();
      expect(saasService.clearOrganizationCache).not.toHaveBeenCalled();
    });

    it('does not take a provider customer that pays for another organization', async () => {
      customersOfOthers.add('cus_shared');
      const billed = subscribed(['org-1'], { externalCustomerId: null, externalSubscriptionId: 'sub_old' });
      stripe.subscriptions.retrieve.mockResolvedValue(subscription({ id: 'sub_new', customer: 'cus_shared', prices: ['price_pro'] }));

      await signedEvent(completed('cus_shared') as never);

      expect(billed.externalCustomerId).toBeNull();
      expect(billed.externalSubscriptionId).toBe('sub_old');
    });
  });

  describe('changing plan from inside the product', () => {
    const request: StartPlanChangeRequest = {
      organizationId: 'org-1',
      actorUserId: 'user-1',
      userEmail: 'qa@example.com',
      priceId: 'price_pro',
      successUrl: 'https://app/settings/billing?session_id={CHECKOUT_SESSION_ID}',
      cancelUrl: 'https://app/settings/billing',
      planChangedUrl: 'https://app/settings/billing?plan_change=confirmed',
    };

    it('changes the subscription in force instead of buying a second one', async () => {
      // Every in-app plan change opened a Checkout in `subscription` mode, which CREATES a
      // subscription: two of them billed, and the older one's events matched no organization.
      organizationRepository.findOne.mockResolvedValue({ id: 'org-1', externalSubscriptionId: 'sub_1', externalCustomerId: 'cus_1' });
      stripe.subscriptions.retrieve.mockResolvedValue(subscription({ status: 'active', prices: ['price_starter'] }));
      stripe.billingPortal.sessions.create.mockResolvedValue({ url: 'https://billing.stripe.com/flow' });

      await expect(adapter.startPlanChange(request)).resolves.toEqual({
        flow: 'subscription_update',
        url: 'https://billing.stripe.com/flow',
      });
      expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
      expect(stripe.billingPortal.sessions.create).toHaveBeenCalledWith(
        expect.objectContaining({
          customer: 'cus_1',
          flow_data: expect.objectContaining({
            type: 'subscription_update_confirm',
            subscription_update_confirm: { subscription: 'sub_1', items: [{ id: 'si_0', price: 'price_pro', quantity: 1 }] },
            after_completion: { type: 'redirect', redirect: { return_url: request.planChangedUrl } },
          }),
        }),
      );
    });

    it('asks for an unsettled subscription to be settled first', async () => {
      organizationRepository.findOne.mockResolvedValue({ id: 'org-1', externalSubscriptionId: 'sub_1' });
      stripe.subscriptions.retrieve.mockResolvedValue(subscription({ status: 'unpaid' }));

      await expect(adapter.startPlanChange(request)).rejects.toBeInstanceOf(ConflictException);
      expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
      expect(stripe.billingPortal.sessions.create).not.toHaveBeenCalled();
    });

    it('refuses to «change» to the plan the subscription already bills', async () => {
      organizationRepository.findOne.mockResolvedValue({ id: 'org-1', externalSubscriptionId: 'sub_1' });
      stripe.subscriptions.retrieve.mockResolvedValue(subscription({ prices: ['price_pro'] }));

      await expect(adapter.startPlanChange(request)).rejects.toBeInstanceOf(ConflictException);
    });

    it('buys a subscription when none is in force, in the market currency, naming who asked', async () => {
      organizationRepository.findOne.mockResolvedValue({
        id: 'org-1',
        country: 'US',
        externalSubscriptionId: 'sub_old',
        externalCustomerId: 'cus_1',
      });
      stripe.subscriptions.retrieve.mockResolvedValue(subscription({ id: 'sub_old', status: 'canceled' }));
      stripe.checkout.sessions.create.mockResolvedValue({ id: 'cs_1', url: 'https://checkout.stripe.com/cs_1' });

      await expect(adapter.startPlanChange(request)).resolves.toEqual({ flow: 'checkout', url: 'https://checkout.stripe.com/cs_1' });
      const params = stripe.checkout.sessions.create.mock.calls[0][0];
      expect(params).toMatchObject({
        customer: 'cus_1',
        mode: 'subscription',
        line_items: [{ price: 'price_pro', quantity: 1 }],
        currency: 'usd',
        metadata: { organizationId: 'org-1', planSlug: 'pro', initiatedBy: 'user-1' },
        subscription_data: { metadata: { organizationId: 'org-1', planSlug: 'pro', initiatedBy: 'user-1' } },
      });
      // The market's own methods (`markets/us/payments.ts`), not a table in this adapter.
      expect(params.payment_method_types).toEqual(['card', 'us_bank_account']);
    });

    it('creates the provider customer of an organization that has none, on the subscription its checkout completes', async () => {
      organizationRepository.findOne.mockResolvedValue({ id: 'org-1', country: 'US', legalName: 'QA', externalSubscriptionId: null, externalCustomerId: null });
      stripe.customers.create.mockResolvedValue({ id: 'cus_created' });
      stripe.checkout.sessions.create.mockResolvedValue({ id: 'cs_2', url: 'https://checkout.stripe.com/cs_2' });

      await adapter.startPlanChange(request);

      // Kept on the organization's subscription — opened for it — never written on the company.
      const opened = held.get(enabled.get('org-1') as string) as HeldSubscription;
      expect(opened.externalCustomerId).toBe('cus_created');
      expect(organizationRepository.update).not.toHaveBeenCalled();
      expect(stripe.checkout.sessions.create.mock.calls[0][0]).toMatchObject({ customer: 'cus_created' });
    });
  });

  describe('reconciling a checkout the browser came back from', () => {
    it('refuses a session that belongs to another organization', async () => {
      stripe.checkout.sessions.retrieve.mockResolvedValue({
        metadata: { organizationId: 'org-attacker' },
        status: 'complete',
        payment_status: 'paid',
      });

      await expect(
        adapter.confirmOrganizationCheckout('org-victim', 'cs_test_1'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('refuses a session with no organization at all', async () => {
      // Registration checkouts carry `{ planSlug, pendingRegistrationId }` and no organization,
      // because none exists yet. The check used to be skipped entirely when the field was absent,
      // so anyone could reconcile a signup they had paid for onto their employer — overwriting
      // its Stripe customer and subscription with their own.
      stripe.checkout.sessions.retrieve.mockResolvedValue({
        metadata: { planSlug: 'pro', pendingRegistrationId: 'pending-1' },
        status: 'complete',
        payment_status: 'paid',
      });

      await expect(
        adapter.confirmOrganizationCheckout('org-victim', 'cs_test_2'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it.each([
      ['was abandoned', { status: 'open', payment_status: 'unpaid' }],
      ['settles days later', { status: 'complete', payment_status: 'unpaid' }],
      ['was charged but carries no subscription', { status: 'complete', payment_status: 'paid', subscription: null }],
    ])('refuses to call paid a checkout that %s, and records nothing', async (_case, session) => {
      stripe.checkout.sessions.retrieve.mockResolvedValue({ metadata: { organizationId: 'org-1' }, ...session });

      await expect(adapter.confirmOrganizationCheckout('org-1', 'cs_test_5')).rejects.toMatchObject({ messageKey: 'payment.checkout_not_settled' });
      expect(subscriptions.changePlan).not.toHaveBeenCalled();
    });

    it('says an invented session is not known, and that Stripe did not answer when it did not', async () => {
      stripe.checkout.sessions.retrieve.mockRejectedValueOnce(
        new Stripe.errors.StripeInvalidRequestError({ type: 'invalid_request_error', code: 'resource_missing', message: 'No such session' }),
      );
      await expect(adapter.confirmOrganizationCheckout('org-1', 'cs_invented')).rejects.toMatchObject({ messageKey: 'payment.payment_session_not_found' });

      stripe.checkout.sessions.retrieve.mockRejectedValueOnce(
        new Stripe.errors.StripeConnectionError({ type: 'api_error', message: 'connect ECONNREFUSED' }),
      );
      await expect(adapter.confirmOrganizationCheckout('org-1', 'cs_test_6')).rejects.toMatchObject({ messageKey: 'payment.provider_unreachable' });
    });

    it('records a paid checkout on the subscription the whole group works under, naming who bought it', async () => {
      const billed = subscribed(['org-1', 'org-2'], { externalSubscriptionId: 'sub_old' });
      stripe.checkout.sessions.retrieve.mockResolvedValue({
        metadata: { organizationId: 'org-1', initiatedBy: 'user-1' },
        status: 'complete',
        payment_status: 'paid',
        subscription: subscription({ id: 'sub_new', prices: ['price_pro'] }),
      });
      organizationRepository.findOne.mockResolvedValue({ id: 'org-1', plan: pro, subscriptionStatus: 'active' });

      await adapter.confirmOrganizationCheckout('org-1', 'cs_test_3');

      // The companies working under the old provider subscription move to the new one with it:
      // it is one subscription.
      expect(billed.externalSubscriptionId).toBe('sub_new');
      expect(subscriptions.changePlan).toHaveBeenCalledTimes(1);
      expect(subscriptions.changePlan).toHaveBeenCalledWith(manager, billed, pro, { reason: PlanChangeReason.CHECKOUT, changedBy: 'user-1' });
      expect(order).toEqual(['commit', 'invalidate:org-1', 'invalidate:org-2']);
    });

    it('records the first checkout of a company that had no subscription on a new one of its own', async () => {
      stripe.checkout.sessions.retrieve.mockResolvedValue({
        metadata: { organizationId: 'org-new', initiatedBy: 'user-1' },
        status: 'complete',
        payment_status: 'paid',
        subscription: subscription({ id: 'sub_first', prices: ['price_starter'] }),
      });
      organizationRepository.findOne.mockResolvedValue({ id: 'org-new', plan: starter, subscriptionStatus: 'active' });

      await adapter.confirmOrganizationCheckout('org-new', 'cs_test_4');

      const opened = held.get(enabled.get('org-new') as string) as HeldSubscription;
      expect(opened).toMatchObject({ externalSubscriptionId: 'sub_first', externalCustomerId: 'cus_1', status: 'active', planId: starter.id });
      expect(order).toEqual(['commit', 'invalidate:org-new']);
    });
  });

  describe('compensating a charge whose account could not be created', () => {
    it('cancels first and refunds second', async () => {
      const steps: string[] = [];
      stripe.subscriptions.cancel.mockImplementation(async () => void steps.push('cancel'));
      stripe.invoices.list.mockResolvedValue({
        data: [{ amount_paid: 4900, payment_intent: 'pi_1' }],
      });
      stripe.refunds.create.mockImplementation(async () => void steps.push('refund'));

      await adapter.voidOrphanedSubscription('sub_1', 'materialisation failed');

      // Stopping the recurring charge is the part that must not be missed; a refund can be issued
      // by hand later, whereas an uncancelled subscription bills a stranger every month.
      expect(steps).toEqual(['cancel', 'refund']);
    });

    it('never throws — it runs inside a failure path already', async () => {
      stripe.subscriptions.cancel.mockRejectedValue(new Error('Stripe is down'));

      await expect(
        adapter.voidOrphanedSubscription('sub_1', 'materialisation failed'),
      ).resolves.toBeUndefined();
    });

    it('does not attempt a refund when the cancellation failed', async () => {
      stripe.subscriptions.cancel.mockRejectedValue(new Error('Stripe is down'));

      await adapter.voidOrphanedSubscription('sub_1', 'reason');

      expect(stripe.refunds.create).not.toHaveBeenCalled();
    });
  });

  describe('reading Stripe objects across API versions', () => {
    /**
     * `current_period_end` lived on the subscription root through the 2025-01 API and moved onto
     * each item afterwards. Reading only the root yields `undefined`, and `new Date(undefined *
     * 1000)` is an Invalid Date that TypeORM writes happily — so the renewal date silently became
     * null and every period calculation downstream drifted.
     */
    it('reads the period end from the subscription root', () => {
      const periodEnd = (adapter as never as {
        periodEndOf: (s: unknown) => Date | null;
      }).periodEndOf({ current_period_end: 1_700_000_000 });

      expect(periodEnd).toEqual(new Date(1_700_000_000 * 1000));
    });

    it('reads the period end from the items when the root has none', () => {
      const periodEnd = (adapter as never as {
        periodEndOf: (s: unknown) => Date | null;
      }).periodEndOf({
        items: { data: [{ current_period_end: 1_700_000_000 }, { current_period_end: 1_800_000_000 }] },
      });

      // The latest wins: a subscription with several items renews when its last item does.
      expect(periodEnd).toEqual(new Date(1_800_000_000 * 1000));
    });

    it('returns null rather than an Invalid Date when neither shape carries one', () => {
      const periodEnd = (adapter as never as {
        periodEndOf: (s: unknown) => Date | null;
      }).periodEndOf({ items: { data: [] } });

      expect(periodEnd).toBeNull();
    });

    it.each([
      [{ subscription: 'sub_1' }, 'sub_1'],
      [{ subscription: { id: 'sub_2' } }, 'sub_2'],
      [{ parent: { subscription_details: { subscription: 'sub_3' } } }, 'sub_3'],
      [{ parent: { subscription_details: { subscription: { id: 'sub_4' } } } }, 'sub_4'],
      [{}, null],
    ])('finds the subscription id in %j', (invoice, expected) => {
      const found = (adapter as never as {
        subscriptionIdOf: (i: unknown) => string | null;
      }).subscriptionIdOf(invoice);

      expect(found).toBe(expected);
    });
  });
});
