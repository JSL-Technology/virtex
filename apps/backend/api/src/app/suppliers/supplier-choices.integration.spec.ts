import type { DataSource } from 'typeorm';
import { SupplierStatus } from '@virtex/shared/types';

import { createTestOrganization, deleteTestOrganizations, describeWithDb, openTestDataSource } from '../common/database/testing/integration-db';
import { assertSuppliersOpen } from './contracts/open-supplier';
import { Supplier } from './entities/supplier.entity';
import { SupplierChoicesService } from './supplier-choices.service';

/** A blocked supplier is offered to no new document, and none accepts it (audit 2026-12-27, FU-47). */
describeWithDb('the suppliers a field offers', () => {
  let ds: DataSource;
  let mine: string;
  let theirs: string;
  let suppliers: SupplierChoicesService;

  const names = (page: { rows: ReadonlyArray<{ name: string }> }) => page.rows.map((row) => row.name);

  beforeAll(async () => {
    ds = await openTestDataSource();
    mine = await createTestOrganization(ds, 'suppliers');
    theirs = await createTestOrganization(ds, 'suppliers-other');
    suppliers = new SupplierChoicesService(ds.getRepository(Supplier));
    await ds.getRepository(Supplier).save([
      { organizationId: mine, name: 'QA Imprenta', taxId: '131000002', paymentTermDays: 15 },
      { organizationId: mine, name: 'QA Bloqueado', status: SupplierStatus.BLOCKED, blockedReason: 'QA' },
      { organizationId: theirs, name: 'QA Ajeno' },
    ].map((row) => ds.getRepository(Supplier).create(row)));
  });

  afterAll(async () => {
    await deleteTestOrganizations(ds, mine, theirs);
    await ds?.destroy();
  });

  it('offers the ones a new document may name, and those are the ones a document accepts', async () => {
    expect(names(await suppliers.page(mine, { purpose: 'document', limit: 50 }))).toEqual(['QA Imprenta']);
    const { rows } = await suppliers.page(mine, { purpose: 'any', limit: 50 });
    expect(rows.map((row) => row.name)).toEqual(['QA Bloqueado', 'QA Imprenta']);

    await expect(assertSuppliersOpen(ds, mine, [rows[1].id])).resolves.toBeUndefined();
    await expect(assertSuppliersOpen(ds, mine, rows.map((row) => row.id))).rejects.toMatchObject({
      messageKey: 'suppliers.blocked',
      params: { supplier: 'QA Bloqueado', reason: 'QA' },
    });
  });

  it('names the one a document already holds, blocked since or not', async () => {
    const [blocked] = (await suppliers.page(mine, { purpose: 'any', search: 'bloqueado', limit: 50 })).rows;
    expect(names(await suppliers.page(mine, { purpose: 'document', ids: [blocked.id], limit: 50 }))).toEqual(['QA Bloqueado']);
    expect(await suppliers.page(theirs, { purpose: 'any', ids: [blocked.id], limit: 50 })).toEqual({ rows: [], more: false });
  });
});
