import type { DataSource } from 'typeorm';
import { ProductKind, ProductStatus, TrackingMethod } from '@virtex/shared/types';

import { createTestOrganization, deleteTestOrganizations, describeWithDb, openTestDataSource } from '../common/database/testing/integration-db';
import { Product } from './entities/product.entity';
import { ProductChoicesService } from './product-choices.service';

/** The ones that serve, in order, a page of them, saying whether there are more (audit 2026-12-27, FU-47). */
describeWithDb('the products a field offers', () => {
  let ds: DataSource;
  let mine: string;
  let theirs: string;
  let products: ProductChoicesService;

  const names = (page: { rows: ReadonlyArray<{ name: string }> }) => page.rows.map((row) => row.name);

  beforeAll(async () => {
    ds = await openTestDataSource();
    mine = await createTestOrganization(ds, 'products');
    theirs = await createTestOrganization(ds, 'products-other');
    products = new ProductChoicesService(ds.getRepository(Product));
    const product = (organizationId: string, name: string, more: Partial<Product>) => ({ organizationId, name, price: 100, cost: 60, stock: 0, status: ProductStatus.ACTIVE, kind: ProductKind.GOOD, ...more });
    await ds.getRepository(Product).save([
      product(mine, 'QA Café', { sku: 'CAF-1', barcode: '7460000000017', stock: 8, salesUnitOfMeasure: 'CAJA', trackingMethod: TrackingMethod.LOT, tracksExpiry: true }),
      product(mine, 'QA Azúcar', { sku: 'AZU-1', status: ProductStatus.INACTIVE }),
      product(mine, 'QA Instalación', { sku: 'INS-1', kind: ProductKind.SERVICE }),
      product(theirs, 'QA Ajeno', { sku: 'AJE-1' }),
    ].map((row) => ds.getRepository(Product).create(row)));
  });

  afterAll(async () => {
    await deleteTestOrganizations(ds, mine, theirs);
    await ds?.destroy();
  });

  it('offers for a sale or a purchase what is in the catalogue, and for the stock what has one', async () => {
    const page = (purpose: 'any' | 'sale' | 'purchase' | 'stock') => products.page(mine, { purpose, limit: 50 }).then(names);
    expect(await page('any')).toEqual(['QA Azúcar', 'QA Café', 'QA Instalación']);
    expect(await page('sale')).toEqual(['QA Café', 'QA Instalación']);
    expect(await page('purchase')).toEqual(['QA Café', 'QA Instalación']);
    // Withdrawn and still on the shelf: it is counted and written off.
    expect(await page('stock')).toEqual(['QA Azúcar', 'QA Café']);
  });

  it('finds a product by its name, its code and the code on its packaging, and brings what a line takes from it', async () => {
    for (const search of ['café', 'caf-1', '7460000000017']) {
      const { rows, more } = await products.page(mine, { purpose: 'sale', search, limit: 50 });
      expect(more).toBe(false);
      expect(rows).toEqual([expect.objectContaining({ name: 'QA Café', sku: 'CAF-1', kind: 'GOOD', price: 100, cost: 60, stock: 8, salesUnitOfMeasure: 'CAJA', purchaseUnitOfMeasure: null, trackingMethod: 'LOT', tracksExpiry: true, withdrawn: false })]);
    }
  });

  it('names one a document holds after it left the catalogue, and says that it did', async () => {
    const [sugar] = (await products.page(mine, { purpose: 'stock', search: 'azú', limit: 50 })).rows;
    expect((await products.page(mine, { purpose: 'sale', ids: [sugar.id], limit: 50 })).rows).toEqual([expect.objectContaining({ name: 'QA Azúcar', withdrawn: true })]);
  });

  it('says there are more than the ones it brings, and never another company’s', async () => {
    const first = await products.page(mine, { purpose: 'any', limit: 2 });
    expect([names(first), first.more]).toEqual([['QA Azúcar', 'QA Café'], true]);
    expect((await products.page(mine, { purpose: 'any', limit: 3 })).more).toBe(false);
    const [other] = (await products.page(theirs, { purpose: 'any', limit: 50 })).rows;
    expect(await products.page(mine, { purpose: 'any', ids: [other.id], limit: 50 })).toEqual({ rows: [], more: false });
  });
});
