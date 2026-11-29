import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DataSource } from 'typeorm';
import { PRODUCT_CODES, productDescriptionKey, productNameKey } from '@virtex/shared/types';
import { I18nService } from '../../i18n/i18n.service';
import { cellDeployments, parseProductUrls } from '../../config/product-deployments';
import { describeWithDb, openTestDataSource } from '../../common/database/testing/integration-db';
import { PRODUCT_CATALOGUE, PRODUCT_DEFINITIONS } from './product-definitions';
import { ProductCatalogService } from './product-catalog.service';

/**
 * The product catalogue (ADR-0014): what each product is (code), where it is in its life (control
 * plane) and where this cell serves it (configuration) — three sources that must agree.
 */
describe('product catalogue', () => {
  /** The platform modules the boundaries gate knows: the values of `MODULE_OF_FOLDER`. */
  const gateModules = (): Set<string> => {
    const config = readFileSync(join(__dirname, '../../../../../../../tools/verify/module-boundaries.config.mjs'), 'utf8');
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
    // The suite sold today runs on every module; a planned product names none until it is designed.
    expect(new Set(PRODUCT_DEFINITIONS.erp.modules)).toEqual(known);
    expect(PRODUCT_DEFINITIONS.trade.modules).toEqual([]);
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
  let ds: DataSource;
  const originalEnv = process.env['NODE_ENV'];

  const service = (cellCode = 'primary') =>
    new ProductCatalogService(ds, {
      get: (key: string) => (key === 'CELL_CODE' ? cellCode : undefined),
      getOrThrow: () => 'https://app.example.com',
    } as never);

  beforeAll(async () => {
    ds = await openTestDataSource();
  });

  afterAll(async () => {
    process.env['NODE_ENV'] = originalEnv;
    await ds?.destroy();
  });

  it('records every product, in catalogue order: the suite generally available, Retail in preview, the rest planned', async () => {
    expect(await service().entries()).toEqual([
      { code: 'erp', lifecycle: 'ga' },
      { code: 'retail', lifecycle: 'preview' },
      { code: 'trade', lifecycle: 'planned' },
      { code: 'food', lifecycle: 'planned' },
      { code: 'factory', lifecycle: 'planned' },
      { code: 'health', lifecycle: 'planned' },
    ]);
    expect(await service().inconsistencies()).toEqual([]);
  });

  it('refuses to serve, outside development, when code, configuration and control plane disagree', async () => {
    await ds.query(`INSERT INTO "control_plane"."products" ("code", "lifecycle") VALUES ('qa-unknown', 'planned')`);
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
      await ds.query(`DELETE FROM "control_plane"."products" WHERE "code" = 'qa-unknown'`);
    }
  });
});
