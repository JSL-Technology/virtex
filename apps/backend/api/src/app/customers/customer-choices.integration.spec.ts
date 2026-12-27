import type { DataSource } from 'typeorm';
import { CustomerStatus } from '@virtex/shared/types';

import { createTestOrganization, deleteTestOrganizations, describeWithDb, openTestDataSource } from '../common/database/testing/integration-db';
import { CustomerChoicesService } from './customer-choices.service';
import { Customer } from './entities/customer.entity';

/** A new document names a customer in use; an old one still says whose it is (audit 2026-12-27, FU-47). */
describeWithDb('the customers a field offers', () => {
  let ds: DataSource;
  let mine: string;
  let theirs: string;
  let customers: CustomerChoicesService;

  const names = (page: { rows: ReadonlyArray<{ name: string }> }) => page.rows.map((row) => row.name);

  beforeAll(async () => {
    ds = await openTestDataSource();
    mine = await createTestOrganization(ds, 'customers');
    theirs = await createTestOrganization(ds, 'customers-other');
    customers = new CustomerChoicesService(ds.getRepository(Customer));
    await ds.getRepository(Customer).save([
      { organizationId: mine, companyName: 'QA Bodega', taxId: '131000001', paymentTermDays: 30 },
      { organizationId: mine, companyName: 'QA Antiguo', status: CustomerStatus.INACTIVE },
      { organizationId: theirs, companyName: 'QA Ajeno' },
    ].map((row) => ds.getRepository(Customer).create(row)));
  });

  afterAll(async () => {
    await deleteTestOrganizations(ds, mine, theirs);
    await ds?.destroy();
  });

  it('offers the ones a new document may name, with the days they are given to pay', async () => {
    expect(names(await customers.page(mine, { purpose: 'document', limit: 50 }))).toEqual(['QA Bodega']);
    expect(names(await customers.page(mine, { purpose: 'any', limit: 50 }))).toEqual(['QA Antiguo', 'QA Bodega']);
    expect((await customers.page(mine, { purpose: 'document', search: '131000001', limit: 50 })).rows).toEqual([
      expect.objectContaining({ name: 'QA Bodega', taxId: '131000001', paymentTermDays: 30 }),
    ]);
  });

  it('names the one a document already holds, whatever happened to it since', async () => {
    const [old] = (await customers.page(mine, { purpose: 'any', search: 'antiguo', limit: 50 })).rows;
    expect(names(await customers.page(mine, { purpose: 'document', ids: [old.id], limit: 50 }))).toEqual(['QA Antiguo']);
    expect(await customers.page(theirs, { purpose: 'any', ids: [old.id], limit: 50 })).toEqual({ rows: [], more: false });
  });
});
