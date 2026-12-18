import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DataSource } from 'typeorm';
import { PRODUCT_CODES, VERTICAL_PRODUCT_CODES, productDescriptionKey, productNameKey } from '@virtex/shared/types';
import { I18nService } from '../../i18n/i18n.service';
import { cellDeployments, parseProductUrls } from '../../config/product-deployments';
import {
  AppRoleHarness,
  describeWithDb,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';
import { PRODUCT_CATALOGUE, PRODUCT_DEFINITIONS } from './product-definitions';
import { ProductCatalogService } from './product-catalog.service';
import { SHARED_CAPABILITIES, SHARED_CAPABILITY_CODES } from './shared-capabilities';
import { TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';

const REPOSITORY = join(__dirname, '../../../../../../..');

/**
 * The product catalogue (ADR-0014): what each product is (code), where it is in its life (control
 * plane) and where this cell serves it (configuration) — three sources that must agree.
 */
describe('product catalogue', () => {
  /** The platform modules the boundaries gate knows: the values of `MODULE_OF_FOLDER`. */
  const gateModules = (): Set<string> => {
    const config = readFileSync(join(REPOSITORY, 'tools/verify/module-boundaries.config.mjs'), 'utf8');
    const block = config.slice(config.indexOf('export const MODULE_OF_FOLDER'), config.indexOf('};', config.indexOf('export const MODULE_OF_FOLDER')));
    return new Set([...block.matchAll(/:\s*'([a-z]+)'/g)].map((m) => m[1]));
  };

  it('defines every product of the shared catalogue, in its order, on modules the boundaries gate knows', () => {
    expect(PRODUCT_CATALOGUE.map((definition) => definition.code)).toEqual([...PRODUCT_CODES]);
    const known = gateModules();
    expect(known.size).toBeGreaterThan(5);
    for (const definition of PRODUCT_CATALOGUE) {
      for (const module of definition.modules) expect(known).toContain(module);
    }
    // The suite sold today runs on every module and requires nothing it does not have.
    expect(new Set(PRODUCT_DEFINITIONS.erp.modules)).toEqual(known);
    expect(PRODUCT_DEFINITIONS.erp.requires).toEqual([]);
  });

  it('makes every product but the suite a vertical, each on the foundation and needing something of its industry', () => {
    expect([...VERTICAL_PRODUCT_CODES]).toEqual(PRODUCT_CODES.filter((code) => code !== 'erp'));
    // The twelve of the proposal (ADR-0025) and Accounting, for accounting firms (ADR-0029).
    expect(VERTICAL_PRODUCT_CODES).toHaveLength(13);
    for (const code of VERTICAL_PRODUCT_CODES) {
      const { modules, requires } = PRODUCT_DEFINITIONS[code];
      expect(modules).toEqual(expect.arrayContaining(['plataforma', 'identidad', 'configuracion', 'contabilidad', 'finanzas']));
      expect(new Set(modules).size).toBe(modules.length);
      expect(requires.length).toBeGreaterThan(0);
      expect(new Set(requires).size).toBe(requires.length);
      for (const capability of requires) expect(SHARED_CAPABILITY_CODES).toContain(capability);
    }
  });

  it('states every shared capability once, owned by a module the boundaries gate knows, with the evidence of what exists', () => {
    const known = gateModules();
    expect(Object.keys(SHARED_CAPABILITIES).sort()).toEqual([...SHARED_CAPABILITY_CODES].sort());
    for (const code of SHARED_CAPABILITY_CODES) {
      const capability = SHARED_CAPABILITIES[code];
      expect(capability.code).toBe(code);
      expect(known).toContain(capability.owner);
      if (capability.status === 'missing') {
        expect(capability.evidence).toEqual([]);
      } else {
        expect(capability.evidence.length).toBeGreaterThan(0);
        for (const path of capability.evidence) expect([path, existsSync(join(REPOSITORY, path))]).toEqual([path, true]);
      }
    }
    // Something every vertical builds on is still missing: no vertical is ready, and the registry says so.
    expect(SHARED_CAPABILITIES['inventory-traceability'].status).toBe('missing');
  });

  it('names every product and says what it is for, in every language', () => {
    const i18n = new I18nService();
    for (const code of PRODUCT_CODES) {
      for (const language of ['es', 'en', 'pt'] as const) {
        expect(i18n.has(productNameKey(code))).toBe(true);
        expect(i18n.translate(productNameKey(code), language)).toMatch(/^VIRTEX /);
        expect(i18n.translate(productDescriptionKey(code), language)).not.toBe(productDescriptionKey(code));
      }
    }
  });

  describe('what the cell deploys', () => {
    it('serves the ERP at FRONTEND_URL and the rest where PRODUCT_URLS says', () => {
      expect([...cellDeployments('https://app.example.com', undefined)]).toEqual([['erp', 'https://app.example.com']]);
      expect(Object.fromEntries(cellDeployments('https://app.example.com', '{"retail":"https://retail.example.com"}'))).toEqual({
        erp: 'https://app.example.com',
        retail: 'https://retail.example.com',
      });
    });

    it('refuses an address map that names no product of the catalogue, the ERP, or a non-http address', () => {
      expect(parseProductUrls('')).toEqual({});
      expect(() => parseProductUrls('not json')).toThrow(/JSON object/);
      expect(() => parseProductUrls('["retail"]')).toThrow(/JSON object/);
      expect(() => parseProductUrls('{"shop":"https://x.example.com"}')).toThrow(/no product of the catalogue/);
      expect(() => parseProductUrls('{"erp":"https://x.example.com"}')).toThrow(/FRONTEND_URL/);
      expect(() => parseProductUrls('{"retail":"javascript:alert(1)"}')).toThrow(/http\(s\) URL/);
    });
  });
});

describeWithDb('product catalogue in the control plane', () => {
  jest.setTimeout(60_000);
  // AUDIT-005: `ds` is the application role (RLS on), `admin` writes the fixtures.
  let db: AppRoleHarness;
  let ds: DataSource;
  let admin: DataSource;
  const originalEnv = process.env['NODE_ENV'];

  const service = (cellCode = 'primary') =>
    new ProductCatalogService(new TenantUnitOfWork(ds), {
      get: (key: string) => (key === 'CELL_CODE' ? cellCode : undefined),
      getOrThrow: () => 'https://app.example.com',
    } as never);

  beforeAll(async () => {
    db = await openAppRoleHarness();
    ({ app: ds, admin } = db);
  });

  afterAll(async () => {
    process.env['NODE_ENV'] = originalEnv;
    await db?.close();
  });

  it('records every product, in catalogue order: the suite generally available, Retail in preview, the rest planned', async () => {
    expect(await service().entries()).toEqual([
      { code: 'erp', lifecycle: 'ga' },
      { code: 'retail', lifecycle: 'preview' },
      ...PRODUCT_CODES.slice(2).map((code) => ({ code, lifecycle: 'planned' })),
    ]);
    expect(await service().inconsistencies()).toEqual([]);
  });

  it('refuses a vertical generally available ahead of the shared capabilities it requires', async () => {
    await admin.query(`UPDATE "control_plane"."products" SET "lifecycle" = 'ga' WHERE "code" = 'retail'`);
    try {
      const unmet = PRODUCT_DEFINITIONS.retail.requires.filter((code) => SHARED_CAPABILITIES[code].status !== 'available');
      expect(unmet).toEqual(expect.arrayContaining(['offline-sales', 'promotions', 'inventory-traceability']));
      expect(await service().inconsistencies()).toEqual([
        `retail is generally available but requires ${unmet.join(', ')}, which the platform does not have yet`,
      ]);
      process.env['NODE_ENV'] = 'production';
      await expect(service().onApplicationBootstrap()).rejects.toThrow(/retail is generally available but requires/);
    } finally {
      process.env['NODE_ENV'] = originalEnv;
      await admin.query(`UPDATE "control_plane"."products" SET "lifecycle" = 'preview' WHERE "code" = 'retail'`);
    }
  });

  it('refuses to serve, outside development, when code, configuration and control plane disagree', async () => {
    await admin.query(`INSERT INTO "control_plane"."products" ("code", "lifecycle") VALUES ('qa-unknown', 'planned')`);
    try {
      const wrong = service('qa-nowhere');
      expect(await wrong.inconsistencies()).toEqual([
        'the control plane records qa-unknown, which the code does not know',
        'this deployment is configured as cell "qa-nowhere", which the control plane does not have',
      ]);
      process.env['NODE_ENV'] = 'production';
      await expect(wrong.onApplicationBootstrap()).rejects.toThrow(/FATAL: Product catalogue inconsistent/);
      process.env['NODE_ENV'] = 'development';
      await expect(wrong.onApplicationBootstrap()).resolves.toBeUndefined();
    } finally {
      process.env['NODE_ENV'] = originalEnv;
      await admin.query(`DELETE FROM "control_plane"."products" WHERE "code" = 'qa-unknown'`);
    }
  });
});
