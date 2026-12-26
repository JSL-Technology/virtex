import { DataSource } from 'typeorm';
import { PRODUCT_DEFINITIONS } from '../catalog/product-definitions';
import { PLATFORM_MODULES } from '../../shared/product-scope/product-scope';
import {
  AppRoleHarness,
  createTestOrganization,
  describeWithDb,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';
import { grantTestSubscription } from '../../common/database/testing/subscriptions';
import { SaasCacheKeyFactory } from '../../saas/utils/saas-cache-key.factory';
import { CatalogController } from '../catalog/catalog.controller';
import { ProductCatalogService } from '../catalog/product-catalog.service';
import { isInService, ProductEntitlementsReader } from './product-entitlements.reader';
import { TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';

/**
 * What a company may use, read from the control plane — the reading the product guard decides with,
 * the session shows and the launcher offers — against PostgreSQL.
 */
describeWithDb('what each company may use, from the control plane', () => {
  jest.setTimeout(120_000);

  // AUDIT-005: `ds` is the application role (RLS on), `admin` writes the fixtures.

  let db: AppRoleHarness;

  let ds: DataSource;

  let admin: DataSource;
  let companyId: string;
  const store = new Map<string, unknown>();
  const cache = {
    get: async (key: string) => store.get(key),
    set: async (key: string, value: unknown) => void store.set(key, value),
  };
  let reader: ProductEntitlementsReader;

  /** The cell: the suite at FRONTEND_URL, Retail deployed too. */
  const catalogue = (productUrls: string | undefined) =>
    new ProductCatalogService(new TenantUnitOfWork(ds), {
      get: (key: string) => (key === 'PRODUCT_URLS' ? productUrls : key === 'CELL_CODE' ? 'primary' : undefined),
      getOrThrow: () => 'https://app.example.com',
    } as never);

  const bump = () => store.set(SaasCacheKeyFactory.limitVersion(companyId), ((store.get(SaasCacheKeyFactory.limitVersion(companyId)) as number) || 0) + 1);

  beforeAll(async () => {
    db = await openAppRoleHarness();
    ({ app: ds, admin } = db);
    reader = new ProductEntitlementsReader(new TenantUnitOfWork(ds), cache as never);
    companyId = await createTestOrganization(admin, 'QA derechos por producto');
  });

  afterAll(async () => {
    if (!ds?.isInitialized) return;
    await admin.query(`DELETE FROM "organizations" WHERE "id" = $1`, [companyId]);
    await db?.close();
  });

  it('a platform module is what the boundaries gate calls one', () => {
    for (const definition of Object.values(PRODUCT_DEFINITIONS)) {
      for (const module of definition.modules) expect(PLATFORM_MODULES).toContain(module);
    }
  });

  it('reads the products a company works under, in catalogue order, and caches them until its billing generation moves', async () => {
    expect(await reader.entitlementsOf(companyId)).toEqual([]);
    // Cached: a subscription granted behind the cache's back is not seen…
    await grantTestSubscription(ds, companyId, { product: 'retail', status: 'trialing' });
    await grantTestSubscription(ds, companyId, { product: 'erp', status: 'active', periodEnd: new Date('2027-01-31T00:00:00Z') });
    expect(await reader.entitlementsOf(companyId)).toEqual([]);
    // …until the generation moves, which every committed billing change does.
    bump();
    const read = await reader.entitlementsOf(companyId);
    expect(read.map((entitlement) => [entitlement.product, entitlement.status])).toEqual([
      ['erp', 'active'],
      ['retail', 'trialing'],
    ]);
    expect(read[0].periodEnd).toEqual(new Date('2027-01-31T00:00:00Z'));
    // And from the cache, dates are dates again.
    expect((await reader.entitlementsOf(companyId))[0].periodEnd).toBeInstanceOf(Date);
    expect(await reader.productsInService(companyId)).toEqual(['erp', 'retail']);
  });

  it('a grace period is decided when it is asked, never cached', async () => {
    const soon = new Date(Date.now() + 60_000);
    await grantTestSubscription(ds, companyId, { product: 'retail', status: 'unpaid', gracePeriodEnd: soon });
    bump();
    const [, retail] = await reader.entitlementsOf(companyId);
    expect(isInService(retail, new Date())).toBe(true);
    expect(isInService(retail, new Date(soon.getTime() + 1))).toBe(false);
  });

  it('the launcher offers what is deployed, enabled and not planned — each with whether it is in service', async () => {
    const controller = (urls?: string) => new CatalogController(catalogue(urls), reader);
    const member = { organizationId: companyId } as never;

    // Retail is enabled but this cell does not deploy it: only the suite is offered.
    expect((await controller(undefined).products(member)).map((product) => product.code)).toEqual(['erp']);

    const offered = await controller('{"retail":"https://retail.example.com"}').products(member);
    expect(offered).toEqual([
      {
        code: 'erp',
        lifecycle: 'ga',
        nameKey: 'catalog.products.erp.name',
        descriptionKey: 'catalog.products.erp.description',
        url: 'https://app.example.com',
        inService: true,
      },
      {
        code: 'retail',
        lifecycle: 'preview',
        nameKey: 'catalog.products.retail.name',
        descriptionKey: 'catalog.products.retail.description',
        url: 'https://retail.example.com',
        inService: true,
      },
    ]);

    // A product that is planned is offered to nobody, enabled or not.
    await grantTestSubscription(ds, companyId, { product: 'trade', status: 'active' });
    bump();
    const withPlanned = await controller('{"retail":"https://retail.example.com","trade":"https://trade.example.com"}').products(member);
    expect(withPlanned.map((product) => product.code)).toEqual(['erp', 'retail']);
  });
});
