import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DataSource } from 'typeorm';
import { PRODUCT_CODES, VERTICAL_PRODUCT_CODES, productDescriptionKey, productNameKey } from '@virtex/shared/types';
import { I18nService } from '../../i18n/i18n.service';
import { cellDeployments } from '../../config/product-deployments';
import { describeWithDb, openTestDataSource } from '../../common/database/testing/integration-db';
import { PRODUCT_CATALOGUE, PRODUCT_DEFINITIONS } from './product-definitions';
import { ProductCatalogService } from './product-catalog.service';
import { SHARED_CAPABILITIES, SHARED_CAPABILITY_CODES } from './shared-capabilities';
import { environmentWith, type Variables } from '../../config/testing/environment';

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
    // Lots, serials and expiry are built (V4); selling without a connection is not, and Retail
    // needs it: no vertical is ready yet, and the registry says so.
    expect(SHARED_CAPABILITIES['inventory-traceability'].status).toBe('available');
    expect(SHARED_CAPABILITIES['offline-sales'].status).toBe('missing');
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
      const deployed = (variables: Variables) => cellDeployments('https://app.example.com', environmentWith(variables).get('PRODUCT_URLS'));
      expect([...deployed({})]).toEqual([['erp', 'https://app.example.com']]);
      expect([...deployed({ PRODUCT_URLS: '' })]).toEqual([['erp', 'https://app.example.com']]);
      expect(Object.fromEntries(deployed({ PRODUCT_URLS: '{"retail":"https://retail.example.com"}' }))).toEqual({
        erp: 'https://app.example.com',
        retail: 'https://retail.example.com',
      });
    });

    it('refuses an address map that names no product of the catalogue, the ERP, or a non-http address', () => {
      const parseProductUrls = (written: string) => environmentWith({ PRODUCT_URLS: written }).get('PRODUCT_URLS');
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
  let ds: DataSource;

  const service = (cellCode = 'primary', nodeEnv = 'test') =>
    new ProductCatalogService(ds, environmentWith({ NODE_ENV: nodeEnv, CELL_CODE: cellCode, FRONTEND_URL: 'https://app.example.com' }));

  beforeAll(async () => {
    ds = await openTestDataSource();
  });

  afterAll(async () => {
    await ds?.destroy();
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
    await ds.query(`UPDATE "control_plane"."products" SET "lifecycle" = 'ga' WHERE "code" = 'retail'`);
    try {
      const unmet = PRODUCT_DEFINITIONS.retail.requires.filter((code) => SHARED_CAPABILITIES[code].status !== 'available');
      expect(unmet).toEqual(expect.arrayContaining(['offline-sales', 'promotions']));
      expect(unmet).not.toContain('inventory-traceability');
      expect(await service().inconsistencies()).toEqual([
        `retail is generally available but requires ${unmet.join(', ')}, which the platform does not have yet`,
      ]);
      await expect(service('primary', 'production').onApplicationBootstrap()).rejects.toThrow(/retail is generally available but requires/);
    } finally {
      await ds.query(`UPDATE "control_plane"."products" SET "lifecycle" = 'preview' WHERE "code" = 'retail'`);
    }
  });

  it('refuses to serve, outside development, when code, configuration and control plane disagree', async () => {
    await ds.query(`INSERT INTO "control_plane"."products" ("code", "lifecycle") VALUES ('qa-unknown', 'planned')`);
    try {
      const wrong = service('qa-nowhere');
      expect(await wrong.inconsistencies()).toEqual([
        'the control plane records qa-unknown, which the code does not know',
        'this deployment is configured as cell "qa-nowhere", which the control plane does not have',
      ]);
      await expect(service('qa-nowhere', 'production').onApplicationBootstrap()).rejects.toThrow(/FATAL: Product catalogue inconsistent/);
      await expect(service('qa-nowhere', 'development').onApplicationBootstrap()).resolves.toBeUndefined();
    } finally {
      await ds.query(`DELETE FROM "control_plane"."products" WHERE "code" = 'qa-unknown'`);
    }
  });
});
