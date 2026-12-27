import { DataSource, EntityManager } from 'typeorm';
import {
  AppRoleHarness,
  describeWithDb,
  newId,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';
import { enableTestCompanyUnder, grantTestSubscription } from '../../common/database/testing/subscriptions';
import { Plan } from '../../saas/entities/plan.entity';
import { PlanChangeReason } from '../../saas/plan-change';
import { ControlPlaneService } from '../control-plane.service';
import { Subscription } from '../entities/subscription.entity';
import { SubscriptionsService } from './subscriptions.service';
import { TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';

/**
 * Subscriptions in the control plane (M4), against PostgreSQL and as `virtex_app`: the role the
 * application runs as, with the row-level policies on, so the grants, the derivation of the
 * company's columns and the history written as each company are all proved for real.
 *
 * What a subscription is: the ORGANIZATION's contract for a product. Each company works under one
 * per product. A group billed through its parent is one subscription with its companies under it,
 * and a company that changes organization takes its own contract along — or, when its contract
 * also pays for companies that stay, works under its new parent's.
 */
describeWithDb('subscriptions in the control plane', () => {
  jest.setTimeout(180_000);

  // AUDIT-005: `ds` is the application role (RLS on), `admin` writes the fixtures.

  let db: AppRoleHarness;

  let ds: DataSource;

  let admin: DataSource;
  const service = new SubscriptionsService();
  let controlPlane: ControlPlaneService;
  const companies: string[] = [];
  const users: string[] = [];
  let starter: Plan;
  let pro: Plan;
  let retailPlan: Plan;
  const run = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  /** A transaction as the application's role. */
  const asApp = <T>(work: (manager: EntityManager) => Promise<T>): Promise<T> =>
    ds.transaction(async (manager) => {
      await manager.query(`SET LOCAL ROLE virtex_app`);
      return work(manager);
    });

  async function company(label: string, inTenantOf?: string): Promise<string> {
    const id = await newId(admin);
    const name = `QA suscripciones ${label} ${id.slice(0, 8)}`;
    if (inTenantOf) {
      await admin.query(
        `INSERT INTO "organizations" ("id", "legal_name", "country", "timezone", "tenant_id")
         SELECT $1, $2, 'DO', 'America/Santo_Domingo', "tenant_id" FROM "organizations" WHERE "id" = $3`,
        [id, name, inTenantOf],
      );
    } else {
      await admin.query(`INSERT INTO "organizations" ("id", "legal_name", "country", "timezone") VALUES ($1, $2, 'DO', 'America/Santo_Domingo')`, [id, name]);
    }
    companies.push(id);
    return id;
  }

  /** A person who administers the contract of the organization `ofCompany` belongs to. */
  async function contractOwner(ofCompany: string): Promise<string> {
    const id = await newId(admin);
    await admin.query(`INSERT INTO users (id, email, "firstName", "lastName", status) VALUES ($1, $2, 'QA', 'Contrato', 'ACTIVE')`, [
      id,
      `qa-subscriptions-${id}@virtex.test`,
    ]);
    users.push(id);
    await admin.query(
      `INSERT INTO "control_plane"."organization_members" ("subscriber_organization_id", "user_id", "role")
       SELECT t."subscriber_organization_id", $2, 'OWNER'
         FROM "organizations" o JOIN "control_plane"."tenants" t ON t."id" = o."tenant_id" WHERE o."id" = $1`,
      [ofCompany, id],
    );
    return id;
  }

  const customerOf = async (legalEntityId: string): Promise<string> =>
    (
      await admin.query(
        `SELECT t."subscriber_organization_id" AS "id" FROM "organizations" o JOIN "control_plane"."tenants" t ON t."id" = o."tenant_id" WHERE o."id" = $1`,
        [legalEntityId],
      )
    )[0].id;

  const subscriptionOf = async (legalEntityId: string) =>
    (
      await admin.query(
        `SELECT s.* FROM "control_plane"."product_enablements" e JOIN "control_plane"."subscriptions" s ON s."id" = e."subscription_id"
          WHERE e."legal_entity_id" = $1 AND e."product_code" = 'erp'`,
        [legalEntityId],
      )
    )[0] as { id: string; subscriber_organization_id: string; plan_id: string | null; status: string | null } | undefined;

  const columns = async (legalEntityId: string) =>
    (
      await admin.query(
        `SELECT "plan_id", "subscription_status", "subscription_period_end", "external_subscription_id", "external_customer_id"
           FROM "organizations" WHERE "id" = $1`,
        [legalEntityId],
      )
    )[0];

  const history = (legalEntityId: string) =>
    admin.query(
      `SELECT "previous_plan_id", "new_plan_id", "reason", "changed_by" FROM "organization_subscription_history"
        WHERE "organization_id" = $1 ORDER BY "created_at", "id"`,
      [legalEntityId],
    );

  beforeAll(async () => {
    db = await openAppRoleHarness();
    ({ app: ds, admin } = db);
    controlPlane = new ControlPlaneService(new TenantUnitOfWork(ds), service);
    const plans = ds.getRepository(Plan);
    [starter, pro] = await plans.save([
      plans.create({ slug: `qa-sub-starter-${run}`, name: 'QA Starter', isActive: false }),
      plans.create({ slug: `qa-sub-pro-${run}`, name: 'QA Pro', isActive: false }),
    ]);
    retailPlan = await plans.save(plans.create({ slug: `qa-sub-retail-${run}`, name: 'QA Retail', isActive: false, productCode: 'retail' }));
  });

  afterAll(async () => {
    if (!ds?.isInitialized) return;
    await admin.query(`DELETE FROM "organization_subsidiaries" WHERE "parent_organization_id" = ANY($1::uuid[]) OR "subsidiary_organization_id" = ANY($1::uuid[])`, [companies]);
    await admin.query(`DELETE FROM "organizations" WHERE "id" = ANY($1::uuid[])`, [companies]);
    await admin.query(`DELETE FROM "users" WHERE "id" = ANY($1::uuid[])`, [users]);
    await admin.query(`DELETE FROM "saas_plans" WHERE "id" = ANY($1::uuid[])`, [[starter?.id, pro?.id, retailPlan?.id].filter(Boolean)]);
    await db?.close();
  });

  it('subscribes a company: a subscription of its organization, the company under it, its history and its columns', async () => {
    const id = await company('alta');
    const periodEnd = new Date(Date.now() + 30 * 86_400_000);
    await asApp((manager) =>
      service.subscribe(
        manager,
        id,
        { product: 'erp', plan: starter, status: 'active', periodEnd, externalSubscriptionId: `sub_qa_${run}`, externalCustomerId: `cus_qa_${run}` },
        { reason: PlanChangeReason.REGISTRATION, changedBy: null },
      ),
    );
    const subscription = await subscriptionOf(id);
    expect(subscription).toMatchObject({ subscriber_organization_id: await customerOf(id), plan_id: starter.id, status: 'active' });
    expect(await columns(id)).toMatchObject({
      plan_id: starter.id,
      subscription_status: 'active',
      external_subscription_id: `sub_qa_${run}`,
      external_customer_id: `cus_qa_${run}`,
    });
    expect((await columns(id)).subscription_period_end.getTime()).toBe(periodEnd.getTime());
    expect(await history(id)).toEqual([{ previous_plan_id: null, new_plan_id: starter.id, reason: 'registration', changed_by: null }]);

    // A company already enabled for the product is a fault of the caller, never overwritten.
    await expect(
      asApp((manager) => service.subscribe(manager, id, { product: 'erp', plan: pro, status: 'active' }, { reason: PlanChangeReason.PLATFORM_GRANT })),
    ).rejects.toThrow(/already works under a erp subscription/);
  });

  it('a company created under another works under its parent’s subscription, and a plan change reaches both, once each', async () => {
    const parent = await company('matriz');
    const subsidiary = await company('filial', parent);
    await grantTestSubscription(ds, parent, { planId: starter.id, status: 'active' });

    await asApp((manager) =>
      service.enableUnder(manager, subsidiary, parent, { reason: PlanChangeReason.BILLED_THROUGH_PARENT, changedBy: null }),
    );
    expect((await subscriptionOf(subsidiary))?.id).toBe((await subscriptionOf(parent))?.id);
    expect((await columns(subsidiary)).plan_id).toBe(starter.id);
    expect(await history(subsidiary)).toEqual([
      { previous_plan_id: null, new_plan_id: starter.id, reason: 'billed_through_parent', changed_by: null },
    ]);

    const changed = await asApp(async (manager) => {
      const subscription = (await manager.findOne(Subscription, { where: { id: (await subscriptionOf(parent))?.id } })) as Subscription;
      const first = await service.changePlan(manager, subscription, pro, { reason: PlanChangeReason.PROVIDER_UPDATE, changedBy: null });
      // Assigning the plan it already has writes nothing: the browser and the webhook both arrive.
      const second = await service.changePlan(manager, subscription, pro, { reason: PlanChangeReason.CHECKOUT, changedBy: null });
      return [first, second];
    });
    expect(changed).toEqual([true, false]);
    for (const id of [parent, subsidiary]) {
      expect((await columns(id)).plan_id).toBe(pro.id);
      expect((await history(id)).filter((row: { reason: string }) => row.reason === 'provider_update')).toEqual([
        { previous_plan_id: starter.id, new_plan_id: pro.id, reason: 'provider_update', changed_by: null },
      ]);
    }
  });

  it('never attaches a plan of another product', async () => {
    const id = await company('producto');
    await grantTestSubscription(ds, id, { planId: starter.id });
    await expect(
      asApp(async (manager) => {
        const subscription = (await manager.findOne(Subscription, { where: { id: (await subscriptionOf(id))?.id } })) as Subscription;
        return service.changePlan(manager, subscription, retailPlan, { reason: PlanChangeReason.PROVIDER_UPDATE });
      }),
    ).rejects.toThrow(/is a plan of retail, not of erp/);
    // Whoever writes: the key to the plan is composite.
    await expect(
      admin.query(`UPDATE "control_plane"."subscriptions" SET "plan_id" = $1 WHERE "id" = $2`, [retailPlan.id, (await subscriptionOf(id))?.id]),
    ).rejects.toThrow(/FK_control_plane_subscriptions_plan/);
  });

  it('a company never works under a subscription of another organization — checked at commit', async () => {
    const ours = await company('nuestra');
    const theirs = await company('ajena');
    const subscriptionId = await grantTestSubscription(ds, theirs, { planId: starter.id });
    await expect(enableTestCompanyUnder(ds, ours, subscriptionId)).rejects.toThrow(/works under a erp subscription of another organization/);
    expect(await subscriptionOf(ours)).toBeUndefined();
  });

  it('the first checkout of a company without a subscription is recorded on a new one of its organization', async () => {
    const id = await company('primera compra');
    const opened = await asApp((manager) => service.subscriptionForBilling(manager, id));
    expect(opened).toMatchObject({ subscriberOrganizationId: await customerOf(id), status: null, planId: null });
    // The second time it is the same one, locked.
    const again = await asApp((manager) => service.subscriptionForBilling(manager, id));
    expect(again.id).toBe(opened.id);
    expect(await columns(id)).toMatchObject({ plan_id: null, subscription_status: null });
  });

  describe('a company that joins another organization’s group', () => {
    it('takes its own contract along: same subscription, same rights, now the new organization’s', async () => {
      const parent = await company('grupo destino');
      await grantTestSubscription(ds, parent, { planId: pro.id });
      const joining = await company('con contrato propio');
      await grantTestSubscription(ds, joining, { planId: starter.id, externalSubscriptionId: `sub_own_${run}`, externalCustomerId: `cus_own_${run}` });
      const before = await subscriptionOf(joining);
      const actor = await contractOwner(joining);

      const stale = await asApp((manager) => controlPlane.joinGroup(manager, parent, joining, actor));

      expect(stale).toEqual([]);
      const after = await subscriptionOf(joining);
      expect(after?.id).toBe(before?.id);
      expect(after?.subscriber_organization_id).toBe(await customerOf(parent));
      expect(await columns(joining)).toMatchObject({ plan_id: starter.id, external_subscription_id: `sub_own_${run}` });
    });

    it('whose contract also pays for companies that stay works under its new parent’s, with its history', async () => {
      const parent = await company('grupo nuevo');
      await grantTestSubscription(ds, parent, { planId: pro.id });
      const former = await company('grupo anterior');
      const shared = await grantTestSubscription(ds, former, { planId: starter.id });
      const leaving = await company('filial que se va', former);
      await enableTestCompanyUnder(ds, leaving, shared);
      const actor = await contractOwner(leaving);

      const stale = await asApp((manager) => controlPlane.joinGroup(manager, parent, leaving, actor));

      expect(stale).toEqual([leaving]);
      expect((await subscriptionOf(leaving))?.id).toBe((await subscriptionOf(parent))?.id);
      expect((await columns(leaving)).plan_id).toBe(pro.id);
      // The company that stays keeps the contract, and the contract stays where it was.
      expect((await subscriptionOf(former))?.id).toBe(shared);
      expect((await subscriptionOf(former))?.subscriber_organization_id).toBe(await customerOf(former));
      expect((await history(leaving)).pop()).toEqual({
        previous_plan_id: starter.id,
        new_plan_id: pro.id,
        reason: 'billed_through_parent',
        changed_by: actor,
      });
    });

    it('is refused when the new parent does not have the product its old contract gave it', async () => {
      const parent = await company('matriz sin contrato');
      const former = await company('grupo con contrato');
      const shared = await grantTestSubscription(ds, former, { planId: starter.id });
      const leaving = await company('filial sin destino', former);
      await enableTestCompanyUnder(ds, leaving, shared);
      const actor = await contractOwner(leaving);

      await expect(asApp((manager) => controlPlane.joinGroup(manager, parent, leaving, actor))).rejects.toMatchObject({
        messageKey: 'organizations.subsidiary_product_not_contracted',
        params: expect.objectContaining({ product: 'catalog.products.erp.name' }),
      });
      expect(await customerOf(leaving)).toBe(await customerOf(former));
    });

    it('is refused when its contract is paid by the same provider account as one that stays', async () => {
      const parent = await company('destino');
      await grantTestSubscription(ds, parent, { planId: pro.id });
      const former = await company('cuenta compartida');
      await grantTestSubscription(ds, former, { planId: starter.id, externalCustomerId: `cus_shared_${run}`, externalSubscriptionId: `sub_a_${run}` });
      const leaving = await company('misma cuenta', former);
      await grantTestSubscription(ds, leaving, { planId: starter.id, externalCustomerId: `cus_shared_${run}`, externalSubscriptionId: `sub_b_${run}` });
      const actor = await contractOwner(leaving);

      await expect(asApp((manager) => controlPlane.joinGroup(manager, parent, leaving, actor))).rejects.toMatchObject({ messageKey: 'organizations.subsidiary_billing_account_shared' });
    });

    it('takes every subscription of an organization it leaves empty, so none is lost with it', async () => {
      const parent = await company('absorbe');
      await grantTestSubscription(ds, parent, { planId: pro.id });
      const absorbed = await company('absorbida');
      await grantTestSubscription(ds, absorbed, { planId: starter.id });
      // A contract of its organization that no company works under any more.
      const [{ id: idle }] = await admin.query(
        `INSERT INTO "control_plane"."subscriptions" ("subscriber_organization_id", "product_code", "status") VALUES ($1, 'erp', 'canceled') RETURNING "id"`,
        [await customerOf(absorbed)],
      );
      const actor = await contractOwner(absorbed);

      await asApp((manager) => controlPlane.joinGroup(manager, parent, absorbed, actor));

      const [{ owner }] = await admin.query(`SELECT "subscriber_organization_id" AS "owner" FROM "control_plane"."subscriptions" WHERE "id" = $1`, [idle]);
      expect(owner).toBe(await customerOf(parent));
    });
  });
});
