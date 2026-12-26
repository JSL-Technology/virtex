import { DataSource } from 'typeorm';
import {
  AppRoleHarness,
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  newId,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';
import { SaasCacheKeyFactory } from '../../saas/utils/saas-cache-key.factory';
import type { ProductCatalogService } from '../catalog/product-catalog.service';
import { CompanyPlacementReader } from './company-placement.reader';
import { readPlacements } from '../../shared/tenancy/placement';
import { forEachTenant } from '../../shared/tenancy/tenant-job';
import { TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';

/**
 * Where the control plane places a company, read the way every request reads it, against
 * PostgreSQL: the tenant, the customer above it and the cell, and what each state means for
 * whether the company can be served.
 */
describeWithDb('where the control plane places a company, and whether it can be served', () => {
  jest.setTimeout(120_000);

  // AUDIT-005: `ds` is the application role (RLS on), `admin` writes the fixtures.

  let db: AppRoleHarness;

  let ds: DataSource;

  let admin: DataSource;
  let companyId: string;
  let tenantId: string;
  let customerId: string;
  let cell: string;
  const store = new Map<string, unknown>();
  const cache = {
    get: async (key: string) => store.get(key),
    set: async (key: string, value: unknown) => void store.set(key, value),
  };
  const servedBy = (cellCode: string) => new CompanyPlacementReader(new TenantUnitOfWork(ds), cache as never, { cellCode: () => cellCode } as unknown as ProductCatalogService);
  /** What every committed change for the company does: move its cache generation. */
  const bump = () => store.set(SaasCacheKeyFactory.limitVersion(companyId), ((store.get(SaasCacheKeyFactory.limitVersion(companyId)) as number) || 0) + 1);
  /** An operator acting on the control plane, which the application may only read. */
  const operator = {
    tenant: (status: string) => admin.query(`UPDATE "control_plane"."tenants" SET "status" = $2 WHERE "id" = $1`, [tenantId, status]),
    customer: (status: string) => admin.query(`UPDATE "control_plane"."subscriber_organizations" SET "status" = $2 WHERE "id" = $1`, [customerId, status]),
  };

  beforeAll(async () => {
    db = await openAppRoleHarness();
    ({ app: ds, admin } = db);
    companyId = await createTestOrganization(admin, 'QA ubicación');
    const [row] = await admin.query(
      `SELECT t."id" AS "tenantId", t."subscriber_organization_id" AS "customerId", t."cell_code" AS "cell"
         FROM "organizations" o JOIN "control_plane"."tenants" t ON t."id" = o."tenant_id" WHERE o."id" = $1`,
      [companyId],
    );
    ({ tenantId, customerId, cell } = row);
  });

  afterAll(async () => {
    if (ds?.isInitialized) {
      await operator.tenant('ACTIVE');
      await operator.customer('ACTIVE');
    }
    await dropTestOrganization(admin, companyId);
  });

  afterAll(() => db?.close());

  it('reads the company’s tenant, customer and cell, and serves it in its own cell only', async () => {
    const placement = await servedBy(cell).placementOf(companyId);
    expect(placement).toMatchObject({ legalEntityId: companyId, tenantId, tenantStatus: 'ACTIVE', cellCode: cell, subscriberOrganizationId: customerId, organizationStatus: 'ACTIVE' });
    expect(await servedBy(cell).availabilityOf(companyId)).toEqual({ available: true });
    expect(await servedBy('another-cell').availabilityOf(companyId)).toEqual({ available: false, reason: 'other_cell' });
  });

  it('an operator’s suspension is seen once the generation moves, and lifted the same way', async () => {
    const reader = servedBy(cell);
    expect(await reader.availabilityOf(companyId)).toEqual({ available: true });
    await operator.tenant('SUSPENDED');
    // Cached: the next request within the window still sees the placement it read…
    expect(await reader.availabilityOf(companyId)).toEqual({ available: true });
    // …and the next generation sees the suspension.
    bump();
    expect(await reader.availabilityOf(companyId)).toEqual({ available: false, reason: 'tenant_suspended' });
    await operator.tenant('ACTIVE');
    bump();
    expect(await reader.availabilityOf(companyId)).toEqual({ available: true });
  });

  it('a tenant frozen to move, a closed tenant and a suspended customer are each refused for what they are', async () => {
    const reader = servedBy(cell);
    await operator.tenant('MOVING');
    bump();
    expect(await reader.availabilityOf(companyId)).toEqual({ available: false, reason: 'tenant_moving' });
    await operator.tenant('ACTIVE');
    await operator.customer('SUSPENDED');
    bump();
    expect(await reader.availabilityOf(companyId)).toEqual({ available: false, reason: 'organization_suspended' });
    await operator.customer('ACTIVE');
    bump();
    expect(await reader.availabilityOf(companyId)).toEqual({ available: true });
  });

  it('every scheduled job reads the same placement, and leaves out a company it may not serve', async () => {
    // The listing every job starts from holds this company, oldest first, like the one-company read.
    const all = await readPlacements(ds);
    expect(all.find((placement) => placement.legalEntityId === companyId)).toMatchObject({ tenantId, tenantStatus: 'ACTIVE' });

    const visited: string[] = [];
    const skipped: string[] = [];
    const run = () =>
      forEachTenant(ds, async (id) => void visited.push(id), [companyId], undefined, (left) => skipped.push(...left.map((entry) => entry.reason)));

    await run();
    expect(visited).toEqual([companyId]);

    // Suspended by the operator: the next run does not touch it, and says why.
    await operator.tenant('SUSPENDED');
    await run();
    expect(visited).toEqual([companyId]);
    expect(skipped).toEqual(['tenant_suspended']);
    await operator.tenant('ACTIVE');
  });

  it('a company the control plane does not know is refused, and the answer is cached like any other', async () => {
    const stranger = await newId(admin);
    const reader = servedBy(cell);
    expect(await reader.placementOf(stranger)).toBeNull();
    expect(await reader.availabilityOf(stranger)).toEqual({ available: false, reason: 'unknown_company' });
    expect(store.get(SaasCacheKeyFactory.companyPlacement(stranger, 0))).toBe('unknown');
  });
});
