import { DataSource } from 'typeorm';

import { createTestOrganization, describeWithDb, openTestDataSource, purgeFiscalRecords } from '../../common/database/testing/integration-db';
import { ModuleInboxRegistry } from '../../shared/inbox/module-inbox.registry';
import type { Viewer } from '../../shared/viewer';
import { Invoice } from '../entities/invoice.entity';
import { SalesInboxProvider } from './sales-inbox.provider';

/** Lo que Ventas dice que espera, a quién y desde qué sucursales. */
describeWithDb('la bandeja de Ventas', () => {
  jest.setTimeout(60_000);

  let dataSource: DataSource;
  let organizationId: string;
  let provider: SalesInboxProvider;
  let north: string;

  const viewer = (branches: string[] | null = null): Viewer => ({ organizationId, userId: organizationId, permissions: ['*'], branches });
  const ask = (id: string, who: Viewer) => {
    const queue = provider.queues.find((candidate) => candidate.id === id);
    if (!queue) throw new Error(`no hay cola ${id}`);
    return queue.pending(who);
  };

  beforeAll(async () => {
    dataSource = await openTestDataSource();
    organizationId = await createTestOrganization(dataSource, 'QA-INBOX-V');
    provider = new SalesInboxProvider(dataSource.getRepository(Invoice), new ModuleInboxRegistry());
    const one = async (sql: string, params: unknown[]) => (await dataSource.query<{ id: string }[]>(`${sql} RETURNING id`, params))[0].id;
    const customer = await one(`INSERT INTO customers (organization_id, "companyName") VALUES ($1, 'QA-Colmado')`, [organizationId]);
    north = await one(`INSERT INTO branches (organization_id, code, name) VALUES ($1, 'QA-N', 'QA-Norte')`, [organizationId]);
    const invoice = (number: string, status: string, due: string, branch: string | null, balance: number) =>
      one(
        `INSERT INTO invoices (organization_id, customer_id, "customerName", "invoiceNumber", "issueDate", "dueDate", status, currency_code,
                               subtotal, tax, total, balance, total_in_base_currency, version, branch_id)
         VALUES ($1, $2, 'QA-Colmado', $3, '2026-01-10', $4, $5, 'USD', 100, 0, 100, $6, 100, 1, $7)`,
        [organizationId, customer, number, due, status, balance, branch],
      );
    await invoice('QA-VENCIDA', 'Partially Paid', '2026-02-10', north, 40);
    await invoice('QA-VENCIDA-2', 'Pending', '2026-03-10', null, 100);
    await invoice('QA-PAGADA', 'Paid', '2026-02-10', north, 0);
    await invoice('QA-FUTURA', 'Pending', '2099-01-01', north, 100);
    await invoice('', 'Draft', '2026-02-10', north, 100);
  });

  afterAll(async () => {
    if (!dataSource?.isInitialized) return;
    await purgeFiscalRecords(dataSource, [
      ['DELETE FROM invoices WHERE organization_id = $1', [organizationId]],
      ['DELETE FROM organizations WHERE id = $1', [organizationId]],
    ]);
    await dataSource.destroy();
  });

  it('trae las vencidas con lo que falta por cobrar y con el paso que las resuelve', async () => {
    const { count, items } = await ask('ventas.overdue', viewer());
    expect(count).toBe(2);
    expect(items[0]).toMatchObject({
      titleParams: { number: 'QA-VENCIDA' },
      counterparty: 'QA-Colmado',
      amount: 40,
      currencyCode: 'USD',
      action: { destination: { type: 'collect_invoice', id: items[0].id } },
    });
  });

  it('a quien trabaja en una sucursal le enseña solo las suyas', async () => {
    expect((await ask('ventas.overdue', viewer([north]))).items.map((item) => item.titleParams?.['number'])).toEqual(['QA-VENCIDA']);
    expect((await ask('ventas.drafts', viewer([organizationId]))).count).toBe(0);
  });

  it('nombra un borrador por su cliente y su fecha, que es lo que lo distingue', async () => {
    expect((await ask('ventas.drafts', viewer())).items[0]).toMatchObject({ titleKey: 'inbox.sales.draft_invoice_unnumbered', titleParams: {} });
  });

  it('pide editar para enseñar borradores: quien no puede terminarlos no los tiene pendientes', () => {
    expect(Object.fromEntries(provider.queues.map((queue) => [queue.id, queue.permissions]))).toEqual({
      'ventas.overdue': ['invoices:view'],
      'ventas.drafts': ['invoices:view', 'invoices:edit'],
    });
  });
});
