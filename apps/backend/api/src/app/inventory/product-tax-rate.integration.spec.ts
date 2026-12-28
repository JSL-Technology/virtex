import type { DataSource } from 'typeorm';
import { ProductKind } from '@virtex/shared/types';

import { createTestOrganization, deleteTestOrganizations, describeWithDb, openTestDataSource } from '../common/database/testing/integration-db';
import { standardSalesTaxRate } from '../taxes/contracts/document-tax-rates.contract';
import { Product } from './entities/product.entity';
import { InventoryService } from './inventory.service';
import { toPublicProduct } from './public-api/public-product.dto';

/**
 * A product keeps a rate only when it is its own; one taxed at the country's general rate follows it
 * (audit 2026-12-27, FU-09). It used to keep a copy of the 18 %, and a change of law would have had
 * every sale refused until somebody edited every product.
 */
describeWithDb('the tax rate of a product', () => {
  let ds: DataSource;
  let organizationId: string;
  let inventory: InventoryService;

  beforeAll(async () => {
    ds = await openTestDataSource();
    organizationId = await createTestOrganization(ds, 'product-rate');
    await ds.query(`UPDATE organizations SET country = 'DO' WHERE id = $1`, [organizationId]);
    for (const [name, rate] of [['ITBIS 18%', 18], ['ITBIS 16%', 16]] as const) {
      await ds.query(`INSERT INTO taxes (name, rate, type, organization_id) VALUES ($1, $2, 'Porcentaje', $3)`, [name, rate, organizationId]);
    }
    const nothing = {} as never;
    inventory = new InventoryService(
      ds.getRepository(Product),
      ds,
      { postOpeningStock: async () => undefined } as never,
      { assertUsable: async () => undefined } as never,
      nothing,
      { claimImages: async () => undefined } as never,
      nothing,
    );
  });

  afterAll(async () => {
    await deleteTestOrganizations(ds, organizationId);
    await ds?.destroy();
  });

  let made = 0;
  const create = (changes: Record<string, unknown>) =>
    inventory.create({ name: `QA Café ${++made}`, price: 100, cost: 0, kind: ProductKind.SERVICE, taxTreatment: 'TAXED', ...changes } as never, organizationId);
  const kept = async (id: string) => (await ds.getRepository(Product).findOneByOrFail({ id })).taxRate;

  it.each([
    ['nothing was stated', {}],
    ['no rate of its own was stated', { taxRate: null }],
    ['the general one was stated', { taxRate: 0.18 }],
    ['it is not taxed', { taxTreatment: 'EXEMPT', taxRate: 0.16 }],
  ])('keeps none when %s', async (_case, changes) => {
    expect(await kept((await create(changes)).id)).toBeNull();
  });

  it('keeps another one the company may charge, and refuses one nobody levies', async () => {
    expect(await kept((await create({ taxRate: 0.16 })).id)).toBe(0.16);
    await expect(create({ taxRate: 0.17 })).rejects.toMatchObject({ messageKey: 'invoices.tax_rate_rate_not_valid_country' });
  });

  it('goes back to following the general one when it is edited to it, or loses its own', async () => {
    const { id } = await create({ taxRate: 0.16 });
    await inventory.update(id, { price: 120 } as never, organizationId);
    expect(await kept(id)).toBe(0.16);
    await inventory.update(id, { taxRate: 0.18 } as never, organizationId);
    expect(await kept(id)).toBeNull();
    await expect(inventory.update(id, { taxRate: 0.17 } as never, organizationId)).rejects.toMatchObject({ messageKey: 'invoices.tax_rate_rate_not_valid_country' });
  });

  it('tells an integration the rate it is sold at, never 0 for the one it follows', async () => {
    const standard = await standardSalesTaxRate(ds.manager, organizationId);
    const read = async (changes: Record<string, unknown>) =>
      toPublicProduct(await ds.getRepository(Product).findOneByOrFail({ id: (await create(changes)).id }), standard).taxRate;
    expect([await read({}), await read({ taxRate: 0.16 }), await read({ taxTreatment: 'EXEMPT' })]).toEqual([0.18, 0.16, 0]);
  });
});
