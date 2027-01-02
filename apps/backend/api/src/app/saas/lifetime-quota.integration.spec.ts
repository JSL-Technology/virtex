import { EntityManager } from 'typeorm';
import { SaasService } from './saas.service';
import { SaasResource } from './enums/saas-resource.enum';
import { SaasLimitReachedException } from './exceptions/saas-exception';
import { Organization } from '../organizations/entities/organization.entity';
import {
  AppRoleHarness,
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';
import { grantTestSubscription, revokeTestSubscription } from '../common/database/testing/subscriptions';

/**
 * A lifetime quota is decided by counting what exists (IAM-P4).
 *
 * It was decided by a counter that started at zero whatever the tenant already had — the owner of
 * every signup was never counted, and in the development database 6 of 7 organizations with members
 * had no counter at all — so a tenant could go past its plan until a nightly job overwrote the
 * counter, and that job, connected as the application's role with no tenant in context, counted
 * nothing under the row-level policies.
 *
 * Against PostgreSQL as `virtex_app`, inside the tenant's context, with `customers` — a table the
 * policies isolate — on a QA plan that allows two.
 */
describeWithDb('a lifetime quota counts what exists, in the tenant, one decision at a time', () => {
  let db: AppRoleHarness;
  let saas: SaasService;
  let organizationId: string;
  let planId: string;
  const cache = new Map<string, unknown>();

  /**
   * A unit of work as the application runs it: its own connection, as the application's role, the
   * tenant stamped on it. Two of them at once are two requests racing on two connections.
   */
  const asTenant = <T>(work: (manager: EntityManager) => Promise<T>): Promise<T> =>
    db.asTenant(organizationId, (manager) => manager.transaction(work));

  /** What `CustomersService.create` does: decide, then insert, in one transaction. */
  const createCustomer = () =>
    asTenant(async (manager) => {
      await saas.enforceLimit(manager, organizationId, SaasResource.CUSTOMERS);
      await manager.query(`INSERT INTO customers (organization_id) VALUES ($1)`, [organizationId]);
    });

  const customers = async () =>
    Number((await db.admin.query(`SELECT COUNT(*)::int AS n FROM customers WHERE organization_id = $1`, [organizationId]))[0].n);

  beforeAll(async () => {
    db = await openAppRoleHarness();
    organizationId = await createTestOrganization(db.admin, 'QA cuota');
    [{ id: planId }] = await db.admin.query(
      `INSERT INTO saas_plans (slug, name, is_active) VALUES ($1, 'QA cuota', false) RETURNING id`,
      [`qa-quota-${Date.now()}`],
    );
    await db.admin.query(
      `INSERT INTO saas_plan_limits (plan_id, resource, "valueType", "limit", period, allow_overage)
       VALUES ($1, 'customers', 'NUMERIC', 2, 'lifetime', false)`,
      [planId],
    );
    await grantTestSubscription(db.admin, organizationId, { planId });

    const cacheManager = {
      get: async (key: string) => cache.get(key),
      set: async (key: string, value: unknown) => void cache.set(key, value),
      del: async (key: string) => void cache.delete(key),
    };
    saas = new SaasService(
      {} as never, {} as never, {} as never,
      db.uow.getRepository(Organization), {} as never,
      {} as never, { emit: jest.fn() } as never, {} as never,
      db.uow, cacheManager as never,
      { limitHitCounter: { labels: () => ({ inc: jest.fn() }) } } as never,
      {} as never,
      // Runs the effect at once: what this suite proves is the count, not when notices go out.
      { runAfterCommit: async (_m: unknown, _d: string, run: () => Promise<unknown>) => { await run(); } } as never,
    );
  }, 60_000);

  afterAll(async () => {
    if (db?.admin.isInitialized) {
      await db.admin.query(`DELETE FROM customers WHERE organization_id = $1`, [organizationId]);
      // The company's subscription pointed at the plan: it goes before the plan does.
      await revokeTestSubscription(db.admin, organizationId);
      await db.admin.query(`DELETE FROM saas_plan_limits WHERE plan_id = $1`, [planId]);
      await db.admin.query(`DELETE FROM saas_plans WHERE id = $1`, [planId]);
    }
    await dropTestOrganization(db.admin, organizationId);
  }, 120_000);

  afterAll(() => db?.close());

  it('counts the customers the tenant already has, not a counter that started at zero', async () => {
    // One customer existed before any metered creation: a counter would have said 0 and let two more in.
    await asTenant((manager) => manager.query(`INSERT INTO customers (organization_id) VALUES ($1)`, [organizationId]));

    await createCustomer();
    await expect(createCustomer()).rejects.toBeInstanceOf(SaasLimitReachedException);
    expect(await customers()).toBe(2);
  });

  it('two creations at the same time cannot both take the last unit', async () => {
    await db.admin.query(
      `DELETE FROM customers WHERE id = (SELECT id FROM customers WHERE organization_id = $1 ORDER BY created_at DESC LIMIT 1)`,
      [organizationId],
    );
    expect(await customers()).toBe(1);

    const outcomes = await Promise.allSettled([createCustomer(), createCustomer()]);

    expect(outcomes.map((outcome) => outcome.status).sort()).toEqual(['fulfilled', 'rejected']);
    const refusal = outcomes.find((outcome) => outcome.status === 'rejected') as PromiseRejectedResult;
    expect(refusal.reason).toBeInstanceOf(SaasLimitReachedException);
    expect(await customers()).toBe(2);
  });

  it('a deleted customer frees its unit at once, with nothing to «release»', async () => {
    await db.admin.query(
      `DELETE FROM customers WHERE id = (SELECT id FROM customers WHERE organization_id = $1 ORDER BY created_at DESC LIMIT 1)`,
      [organizationId],
    );
    await expect(createCustomer()).resolves.toBeUndefined();
    expect(await customers()).toBe(2);
  });

  // From inside a unit of work of the company, and from outside any: Nest runs guards BEFORE
  // interceptors, so `PlanLimitCheckGuard` asks before `TenantConnectionInterceptor` has opened the
  // request's. Outside one it used to count zero rows under row-level security and say «room left».
  const precheck = () => db.asTenant(organizationId, () => saas.checkLimit(organizationId, SaasResource.CUSTOMERS, 1));
  const precheckAsTheGuard = () => saas.checkLimit(organizationId, SaasResource.CUSTOMERS, 1);

  it('the guard’s pre-check gives the answer enforcement gives', async () => {
    await expect(precheck()).resolves.toBe(false);
    await expect(precheckAsTheGuard()).resolves.toBe(false);
    await db.admin.query(
      `DELETE FROM customers WHERE id = (SELECT id FROM customers WHERE organization_id = $1 ORDER BY created_at DESC LIMIT 1)`,
      [organizationId],
    );
    await expect(precheck()).resolves.toBe(true);
    await expect(precheckAsTheGuard()).resolves.toBe(true);
  });

  it('leaves no counter behind for a lifetime quota', async () => {
    const [{ n }] = await db.admin.query(
      `SELECT COUNT(*)::int AS n FROM saas_usage_metrics WHERE organization_id = $1 AND period = 'lifetime'`,
      [organizationId],
    );
    expect(n).toBe(0);
  });

  it('refuses to decide outside the transaction that creates the row', async () => {
    await expect(saas.enforceLimit(db.uow.manager, organizationId, SaasResource.CUSTOMERS)).rejects.toThrow(/inside the transaction/);
  });
});
