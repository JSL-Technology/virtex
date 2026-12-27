import { DataSource } from 'typeorm';

import { createTestOrganization, describeWithDb, openTestDataSource, purgeFiscalRecords } from '../../common/database/testing/integration-db';
import { ModuleInboxRegistry } from '../../shared/inbox/module-inbox.registry';
import type { Viewer } from '../../shared/viewer';
import { VendorBill } from '../entities/vendor-bill.entity';
import { PayablesInboxProvider } from './payables-inbox.provider';

/** Lo que Compras dice que espera, a quién y desde qué sucursales. */
describeWithDb('la bandeja de Compras', () => {
  jest.setTimeout(60_000);

  let dataSource: DataSource;
  let organizationId: string;
  let provider: PayablesInboxProvider;
  let north: string;

  const viewer = (branches: string[] | null = null): Viewer => ({ organizationId, userId: organizationId, permissions: ['*'], branches });
  const ask = (id: string, who: Viewer) => {
    const queue = provider.queues.find((candidate) => candidate.id === id);
    if (!queue) throw new Error(`no hay cola ${id}`);
    return queue.pending(who);
  };

  beforeAll(async () => {
    dataSource = await openTestDataSource();
    organizationId = await createTestOrganization(dataSource, 'QA-INBOX-C');
    provider = new PayablesInboxProvider(dataSource.getRepository(VendorBill), new ModuleInboxRegistry());
    const one = async (sql: string, params: unknown[]) => (await dataSource.query<{ id: string }[]>(`${sql} RETURNING id`, params))[0].id;
    const supplier = await one(`INSERT INTO suppliers (organization_id, name) VALUES ($1, 'QA-Suplidora')`, [organizationId]);
    north = await one(`INSERT INTO branches (organization_id, code, name) VALUES ($1, 'QA-N', 'QA-Norte')`, [organizationId]);
    const bill = (number: string | null, status: string, due: string, branch: string | null) =>
      one(
        `INSERT INTO vendor_bills (organization_id, vendor_id, supplier_fiscal_number, date, "dueDate", total, balance, total_in_base_currency, currency_code, version, status, branch_id)
         VALUES ($1, $2, $3, '2026-01-10', $4, 100, 60, 100, 'USD', 1, $5, $6)`,
        [organizationId, supplier, number, due, status, branch],
      );
    await bill('B0100000001', 'PARTIALLY_PAID', '2026-02-10', north);
    await bill('B0100000002', 'OPEN', '2099-01-01', north);
    await bill(null, 'DRAFT', '2026-02-10', null);
    await bill('B0100000003', 'PENDING_APPROVAL', '2026-02-10', north);
  });

  afterAll(async () => {
    if (!dataSource?.isInitialized) return;
    await purgeFiscalRecords(dataSource, [
      ['DELETE FROM vendor_bills WHERE organization_id = $1', [organizationId]],
      ['DELETE FROM organizations WHERE id = $1', [organizationId]],
    ]);
    await dataSource.destroy();
  });

  it('trae las vencidas sin pagar, que no estaban en ninguna bandeja', async () => {
    const { count, items } = await ask('compras.overdue', viewer());
    expect(count).toBe(1);
    expect(items[0]).toMatchObject({
      titleParams: { number: 'B0100000001' },
      counterparty: 'QA-Suplidora',
      amount: 60,
      currencyCode: 'USD',
      action: { destination: { type: 'pay_vendor_bill', id: items[0].id } },
    });
  });

  it('un borrador sin comprobante no lleva en el título ni su id ni su importe sin formato', async () => {
    const { count, items } = await ask('compras.drafts', viewer());
    expect(count).toBe(1);
    expect(items[0]).toMatchObject({ titleKey: 'inbox.payables.draft_bill_unnumbered', titleParams: {}, counterparty: 'QA-Suplidora', amount: 100 });
  });

  it('deja las que esperan aprobación a la bandeja de aprobaciones, que ya las enseña', async () => {
    const answers = await Promise.all(provider.queues.map((queue) => queue.pending(viewer())));
    expect(answers.flatMap((answer) => answer.items).map((item) => item.titleParams?.['number'])).not.toContain('B0100000003');
  });

  it('a quien trabaja en otra sucursal no le enseña nada', async () => {
    for (const queue of provider.queues) expect((await queue.pending(viewer([organizationId]))).count).toBe(0);
  });
});
