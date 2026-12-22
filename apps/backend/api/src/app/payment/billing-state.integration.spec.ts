import { DataSource, EntityManager } from 'typeorm';
import { BillingStateService, type SubscriptionSnapshot } from './billing-state.service';
import { SaasService } from '../saas/saas.service';
import { Plan } from '../saas/entities/plan.entity';
import { PlanChangeReason } from '../saas/plan-change';
import { Organization } from '../organizations/entities/organization.entity';
import { actAsTenantWithin } from '../shared/tenancy/tenant-job';
import { StripePaymentAdapter } from './adapters/stripe-payment.adapter';
import { StripeOrphanedSubscriptions } from './stripe/orphaned-subscriptions';
import { SubscriptionsService } from '../control-plane/subscriptions/subscriptions.service';
import type { Subscription } from '../control-plane/entities/subscription.entity';
import { createTestOrganization, describeWithDb, openTestDataSource } from '../common/database/testing/integration-db';
import { enableTestCompanyUnder, grantTestSubscription } from '../common/database/testing/subscriptions';

/**
 * Billing state, written the way a payment webhook writes it: as the application's role, with the
 * row-level policies on, and NO tenant in context.
 *
 * The subscription is the organization's (`control_plane.subscriptions`), and a group billed through
 * its parent is ONE subscription with its companies enabled under it. What each test proves:
 * - a plan change, a cancellation or a recovered payment reaches the whole group, because there is
 *   nothing else to reach;
 * - the history is written for each company, as its tenant;
 * - the dunning window does not move with every failed retry;
 * - a provider's reference never changes two customers' rights.
 *
 * Against the migrated schema, as `virtex_app`: as the table owner the policies do not apply and
 * every assertion about them would pass for the wrong reason.
 */
describeWithDb('billing state is recorded on the subscription, for every company that works under it', () => {
  let ds: DataSource;
  let saas: SaasService;
  let billing: BillingStateService;
  let parentId: string;
  let subsidiaryId: string;
  let independentId: string;
  let strangerId: string;
  let starter: Plan;
  let pro: Plan;
  const run = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const subscriptionId = `sub_qa_${run}`;
  const customerId = `cus_qa_${run}`;
  // Plans of this suite's own. The catalogue is upserted when the API boots (`SaasService.seedPlans`)
  // and CI runs this suite against a database that has only been migrated, so looking up `starter`
  // and `pro` failed there and nowhere else. What is under test is how a subscription moves a group
  // between two plans, not what the catalogue holds.
  const suite = `qa-billing-${run}`;

  /** A transaction as the application's role, with no tenant — what a webhook gets. */
  const asWebhook = <T>(work: (manager: EntityManager) => Promise<T>): Promise<T> =>
    ds.transaction(async (manager) => {
      await manager.query(`SET LOCAL ROLE virtex_app`);
      await manager.query(`SELECT set_config('app.current_organization', '', true)`);
      return work(manager);
    });

  const snapshot = (over: Partial<SubscriptionSnapshot> = {}): SubscriptionSnapshot => ({
    subscriptionId,
    customerId,
    status: 'active',
    periodEnd: new Date(Date.now() + 30 * 24 * 3_600_000),
    plan: pro,
    ...over,
  });

  /** What the webhook does: the subscription the provider's id bills, then the provider's word on it. */
  const webhook = (over: Partial<SubscriptionSnapshot> = {}, reason = PlanChangeReason.PROVIDER_UPDATE) =>
    asWebhook(async (manager) => {
      const billed = (await billing.subscriptionOn(manager, over.subscriptionId ?? subscriptionId)) as Subscription;
      expect(billed).not.toBeNull();
      return billing.record(manager, billed, snapshot(over), { reason, changedBy: null });
    });

  const history = async (organizationId: string) =>
    ds.query(
      `SELECT previous_plan_id, new_plan_id, reason, changed_by FROM organization_subscription_history
        WHERE organization_id = $1 ORDER BY created_at, id`,
      [organizationId],
    );

  const columns = async (organizationId: string) =>
    (
      await ds.query(
        `SELECT plan_id, subscription_status, grace_period_end, external_subscription_id, external_customer_id
           FROM organizations WHERE id = $1`,
        [organizationId],
      )
    )[0];

  beforeAll(async () => {
    ds = await openTestDataSource();
    const plans = ds.getRepository(Plan);
    [starter, pro] = await plans.save([
      // A provider event names the plan by its price, so each one has a price of its own too.
      plans.create({ slug: `${suite}-starter`, name: 'QA Starter', monthlyPriceId: `price_${suite}-starter` }),
      plans.create({ slug: `${suite}-pro`, name: 'QA Pro', monthlyPriceId: `price_${suite}-pro` }),
    ]);

    // One customer: the parent, a subsidiary created under it, and a company linked afterwards
    // that keeps its own subscription. A stranger is a customer of its own.
    parentId = await createTestOrganization(ds, 'QA billing parent');
    subsidiaryId = await createTestOrganization(ds, 'QA billing subsidiary', { inTenantOf: parentId });
    independentId = await createTestOrganization(ds, 'QA billing linked', { inTenantOf: parentId });
    strangerId = await createTestOrganization(ds, 'QA billing stranger');

    const group = await grantTestSubscription(ds, parentId, {
      planId: starter.id,
      status: 'active',
      externalSubscriptionId: subscriptionId,
      externalCustomerId: customerId,
    });
    await enableTestCompanyUnder(ds, subsidiaryId, group);
    await grantTestSubscription(ds, independentId, {
      planId: starter.id,
      status: 'active',
      externalSubscriptionId: `${subscriptionId}_own`,
      externalCustomerId: `${customerId}_own`,
    });
    await grantTestSubscription(ds, strangerId, {
      planId: starter.id,
      status: 'active',
      externalSubscriptionId: `${subscriptionId}_stranger`,
      externalCustomerId: `${customerId}_stranger`,
    });
    await ds.query(
      `INSERT INTO organization_subsidiaries (parent_organization_id, subsidiary_organization_id, ownership) VALUES ($1, $2, 100), ($1, $3, 60)`,
      [parentId, subsidiaryId, independentId],
    );

    // The adapter below needs the service for the plan a price bills and for the cache.
    saas = new SaasService(
      ds.getRepository(Plan), {} as never, {} as never, {} as never, {} as never,
      {} as never, {} as never, {} as never, ds, {} as never, {} as never, {} as never,
    );
    billing = new BillingStateService(new SubscriptionsService());
  }, 60_000);

  const eventId = `evt_qa_${run}`;

  // Deleting a company cascades through every table it owns: well past Jest's default five seconds.
  afterAll(async () => {
    if (ds?.isInitialized) {
      await ds.query(`DELETE FROM payment_webhook_events WHERE id = $1`, [eventId]);
      await ds.query(`DELETE FROM organizations WHERE id = ANY($1)`, [[subsidiaryId, independentId, parentId, strangerId].filter(Boolean)]);
      // After the companies: their subscriptions went with their organizations, and their plan
      // history pointed at the plans.
      await ds.query(`DELETE FROM saas_plans WHERE id = ANY($1)`, [[starter?.id, pro?.id].filter(Boolean)]);
    }
    if (ds?.isInitialized) await ds.destroy();
  }, 120_000);

  it('a plan change reaches the whole group and is recorded for each company — as the webhook role, with no tenant', async () => {
    const stale = await asWebhook(async (manager) => {
      const billed = (await billing.subscriptionOn(manager, subscriptionId)) as Subscription;
      expect(await billing.companiesOn(manager, billed)).toEqual([parentId, subsidiaryId].sort());
      const changed = await billing.record(manager, billed, snapshot(), { reason: PlanChangeReason.PROVIDER_UPDATE, changedBy: null });
      // The tenant context the transaction had is the one it has after: none.
      const [{ tenant }] = await manager.query(`SELECT current_setting('app.current_organization', true) AS tenant`);
      expect(tenant).toBe('');
      return changed;
    });
    expect(stale).toEqual([parentId, subsidiaryId].sort());

    expect((await columns(parentId)).plan_id).toBe(pro.id);
    expect((await columns(subsidiaryId)).plan_id).toBe(pro.id);
    // A company with its own subscription is not part of the group, though it is of the customer.
    expect((await columns(independentId)).plan_id).toBe(starter.id);

    for (const id of [parentId, subsidiaryId]) {
      expect(await history(id)).toEqual([
        { previous_plan_id: starter.id, new_plan_id: pro.id, reason: 'provider_update', changed_by: null },
      ]);
    }
  });

  it('recording the same subscription again writes nothing: the browser and the webhook can both arrive', async () => {
    await webhook({}, PlanChangeReason.CHECKOUT);
    expect(await history(parentId)).toHaveLength(1);
    expect(await history(subsidiaryId)).toHaveLength(1);
  });

  it('the dunning window opens on the first failure and does not move on the next one', async () => {
    await webhook({ status: 'past_due' });
    const opened = (await columns(parentId)).grace_period_end as Date | null;
    expect(opened).toBeInstanceOf(Date);
    // One window, the group's: the subsidiary is in it too.
    expect((await columns(subsidiaryId)).grace_period_end?.getTime()).toBe(opened?.getTime());

    await webhook({ status: 'unpaid' });
    expect(((await columns(parentId)).grace_period_end as Date | null)?.getTime()).toBe(opened?.getTime());

    await webhook({ status: 'active' });
    expect((await columns(parentId)).grace_period_end).toBeNull();
  });

  it('a subscription that is not in force does not move the plan', async () => {
    await webhook({ status: 'incomplete', plan: starter }, PlanChangeReason.CHECKOUT);
    expect((await columns(parentId)).plan_id).toBe(pro.id);
    await webhook({ status: 'active' });
  });

  it('a new provider subscription for the parent moves the companies working under the old one with it', async () => {
    const renewed = `${subscriptionId}_new`;
    await asWebhook(async (manager) =>
      billing.record(manager, await billing.subscriptionFor(manager, parentId), snapshot({ subscriptionId: renewed }), {
        reason: PlanChangeReason.CHECKOUT,
      }),
    );
    expect((await columns(parentId)).external_subscription_id).toBe(renewed);
    expect((await columns(subsidiaryId)).external_subscription_id).toBe(renewed);
    // Back to the suite's subscription, the way the provider would report it.
    await asWebhook(async (manager) =>
      billing.record(manager, (await billing.subscriptionOn(manager, renewed)) as Subscription, snapshot(), {
        reason: PlanChangeReason.PROVIDER_UPDATE,
      }),
    );
    expect((await columns(subsidiaryId)).external_subscription_id).toBe(subscriptionId);
  });

  it('a provider subscription already recorded on another contract is not applied to this one', async () => {
    // The stranger's checkout session replayed onto this customer's parent: the same provider
    // subscription would bill two customers.
    const stale = await asWebhook(async (manager) =>
      billing.record(manager, await billing.subscriptionFor(manager, parentId), snapshot({ subscriptionId: `${subscriptionId}_stranger` }), {
        reason: PlanChangeReason.CHECKOUT,
      }),
    );
    expect(stale).toEqual([]);
    expect((await columns(parentId)).external_subscription_id).toBe(subscriptionId);
    expect((await columns(strangerId)).external_subscription_id).toBe(`${subscriptionId}_stranger`);
  });

  it('a provider customer that pays for another organization is refused — by this service and by the database', async () => {
    const stale = await webhook({ customerId: `${customerId}_stranger` });
    expect(stale).toEqual([]);
    expect((await columns(parentId)).external_customer_id).toBe(customerId);

    // Written by anything else, the commit is refused: the card and the invoices of one customer's
    // provider account are never another customer's.
    await expect(
      ds.query(`UPDATE "control_plane"."subscriptions" SET "external_customer_id" = $1 WHERE "external_subscription_id" = $2`, [
        `${customerId}_stranger`,
        subscriptionId,
      ]),
    ).rejects.toThrow(/already pays for another organization/);
  });

  it('a provider subscription bills one subscription, and a company refuses a subscription written on it', async () => {
    await expect(
      ds.query(`UPDATE "control_plane"."subscriptions" SET "external_subscription_id" = $1 WHERE "external_subscription_id" = $2`, [
        subscriptionId,
        `${subscriptionId}_own`,
      ]),
    ).rejects.toThrow(/UQ_control_plane_subscriptions_external/);
    await expect(ds.query(`UPDATE organizations SET subscription_status = 'active' WHERE id = $1`, [strangerId])).resolves.toBeDefined();
    await expect(ds.query(`UPDATE organizations SET subscription_status = 'canceled' WHERE id = $1`, [strangerId])).rejects.toThrow(
      /recorded in the control plane, not on the company/,
    );
  });

  it('knows which companies are billed through their parent, and which manage their own billing', async () => {
    const manager = ds.manager;
    await expect(billing.billingParentOf(manager, subsidiaryId)).resolves.toEqual({
      organizationId: parentId,
      name: expect.stringContaining('QA billing parent'),
    });
    await expect(billing.billingParentOf(manager, parentId)).resolves.toBeNull();
    // Linked under the parent, but paying for itself.
    await expect(billing.billingParentOf(manager, independentId)).resolves.toBeNull();
  });

  it('acting as a tenant needs a transaction to act in', async () => {
    await expect(actAsTenantWithin(ds.manager, parentId, async () => undefined)).rejects.toThrow(/caller's transaction/);
  });

  it('the history row is refused without acting as its tenant — which is why the one writer does', async () => {
    await expect(
      asWebhook((manager) =>
        manager.query(
          `INSERT INTO organization_subscription_history (organization_id, previous_plan_id, new_plan_id, reason) VALUES ($1, $2, $3, 'provider_update')`,
          [parentId, starter.id, pro.id],
        ),
      ),
    ).rejects.toThrow(/row-level security/);
    // Nothing but the one row of the first change.
    expect(await history(parentId)).toHaveLength(1);
    // And the companies kept the plan the provider bills.
    expect((await columns(parentId)).plan_id).toBe(pro.id);
  });

  it('a subscription that bills one of ours is never voided as an orphan', async () => {
    // A signup's event delivered again, days after its account was created, used to cancel and refund
    // what the customer was using (guide 16 §4.4).
    const stripe = { subscriptions: { cancel: jest.fn(async () => ({})) }, invoices: { list: jest.fn(async () => ({ data: [] })) } };
    const orphans = new StripeOrphanedSubscriptions(stripe as never, { transaction: asWebhook } as never, billing);

    await expect(orphans.void(subscriptionId, 'a signup already completed')).resolves.toBe(true);
    expect(stripe.subscriptions.cancel).not.toHaveBeenCalled();

    await expect(orphans.void(`${subscriptionId}_of_nobody`, 'a signup without an account')).resolves.toBe(true);
    expect(stripe.subscriptions.cancel).toHaveBeenCalledWith(`${subscriptionId}_of_nobody`, { prorate: false });
  });

  it('two deliveries of one event at the same time: one does the work, neither fails', async () => {
    // Before, both passed a `findOne`, both did the work, and the second failed on the primary key
    // at the end — rolled back, answered 500 and redelivered by Stripe (IAM-P3). Now the first
    // statement claims the event, and the second delivery waits on that claim and finds it taken.
    const event = {
      id: eventId,
      type: 'customer.subscription.updated',
      data: { object: { id: subscriptionId } },
    };
    const stripe = {
      webhooks: { constructEvent: () => event },
      subscriptions: {
        retrieve: async () => ({
          id: subscriptionId,
          customer: customerId,
          status: 'active',
          items: { data: [{ id: 'si_qa', quantity: 1, price: { id: starter.monthlyPriceId } }] },
        }),
      },
    };
    // The adapter's own transactions, run as the application's role: the policies apply.
    const asApplication = {
      transaction: <T>(work: (manager: EntityManager) => Promise<T>) =>
        ds.transaction(async (manager) => {
          await manager.query(`SET LOCAL ROLE virtex_app`);
          return work(manager);
        }),
    };
    saas.clearOrganizationCache = jest.fn(async () => undefined);
    const adapter = new StripePaymentAdapter(
      stripe as never,
      ds.getRepository(Organization),
      { get: (key: string) => (key === 'STRIPE_WEBHOOK_SECRET' ? 'whsec_qa' : undefined) } as never,
      asApplication as never,
      saas,
      billing,
      { emit: jest.fn(), emitAsync: jest.fn() } as never,
      new StripeOrphanedSubscriptions(stripe as never, asApplication as never, billing),
    );
    const before = (await history(parentId)).length;

    const deliveries = await Promise.allSettled([
      adapter.handleWebhook(Buffer.from('{}'), 'sig'),
      adapter.handleWebhook(Buffer.from('{}'), 'sig'),
    ]);

    expect(deliveries.map((delivery) => delivery.status)).toEqual(['fulfilled', 'fulfilled']);
    // Exactly one change recorded per company, not one per delivery.
    for (const id of [parentId, subsidiaryId]) {
      const rows = await history(id);
      expect(rows).toHaveLength(before + 1);
      expect(rows[rows.length - 1]).toMatchObject({ new_plan_id: starter.id, reason: 'provider_update' });
    }
    expect(saas.clearOrganizationCache).toHaveBeenCalledWith(parentId);
    expect(saas.clearOrganizationCache).toHaveBeenCalledWith(subsidiaryId);
    const [{ count }] = await ds.query(`SELECT COUNT(*)::int AS count FROM payment_webhook_events WHERE id = $1`, [eventId]);
    expect(count).toBe(1);
  }, 60_000);
});
