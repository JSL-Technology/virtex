import { DataSource } from 'typeorm';

import {
  createTestOrganization,
  describeWithDb,
  openTestDataSource,
  purgeFiscalRecords,
  stateTestBooksCurrency,
} from '../common/database/testing/integration-db';
import { testOwed } from '../owed.testing';
import { testSalesFigures } from '../sales-figures.testing';
import { HeadlineFiguresService } from '../dashboard/headline-figures.service';
import { PERMISSIONS } from '../shared/permissions';
import type { Viewer } from '../shared/viewer';
import { OverviewFiguresService } from './overview-figures.service';
import { RecentActivityService } from './recent-activity.service';
import { UpcomingEventsService } from './upcoming-events.service';

/**
 * The home page.
 *
 * What it showed first was invented in the browser: six invoices and payments that did not exist.
 * What it showed next was right and was for the administrator: a dozen of its calls were refused to
 * everybody else. These tests are about both properties: nothing appears here that is not in a
 * table, and each person gets what they may read, within their branches, without a refusal.
 */
describeWithDb('the home page', () => {
  jest.setTimeout(120_000);

  let dataSource: DataSource;
  let activity: RecentActivityService;
  let events: UpcomingEventsService;
  let figures: OverviewFiguresService;

  let organizationId: string;
  let customerId: string;
  let supplierId: string;
  let actorId: string;
  let north: string;
  let south: string;
  const companies: string[] = [];

  /** Whoever holds these permissions, everywhere or only in these branches. */
  const who = (permissions: string[], branches: string[] | null = null): Viewer => ({ organizationId, userId: actorId, permissions, branches });
  const admin = () => who(['*']);
  const seller = (branches: string[] | null = null) => who([PERMISSIONS.INVOICES_VIEW], branches);

  const one = async (sql: string, params: unknown[]): Promise<string> => (await dataSource.query<{ id: string }[]>(`${sql} RETURNING id`, params))[0].id;
  /** `days` from the company's today, which is not the server's for four hours every evening. */
  const inDays = async (days: number): Promise<string> =>
    (await dataSource.query<{ day: string }[]>(`SELECT to_char((now() AT TIME ZONE 'America/Santo_Domingo')::date + $1::int, 'YYYY-MM-DD') AS day`, [days]))[0].day;

  beforeAll(async () => {
    dataSource = await openTestDataSource();
    activity = new RecentActivityService(dataSource);
    events = new UpcomingEventsService(dataSource, testOwed());
    figures = new OverviewFiguresService(new HeadlineFiguresService(dataSource, testSalesFigures(), testOwed()), dataSource);
  });

  beforeEach(async () => {
    organizationId = await createTestOrganization(dataSource, 'QA-HOME');
    companies.push(organizationId);
    await stateTestBooksCurrency(dataSource, organizationId, 'DOP');
    actorId = await one(`INSERT INTO users (email, "firstName", "lastName") VALUES ($1, 'Ada', 'Lovelace')`, [
      `qa-home-${Math.random().toString(36).slice(2, 10)}@example.test`,
    ]);
    customerId = await one(`INSERT INTO customers (organization_id, "companyName") VALUES ($1, 'QA-Distribuidora Nacional')`, [organizationId]);
    supplierId = await one(`INSERT INTO suppliers (organization_id, name) VALUES ($1, 'QA-Suplidora del Este')`, [organizationId]);
    north = await one(`INSERT INTO branches (organization_id, code, name) VALUES ($1, 'QA-N', 'QA-Norte')`, [organizationId]);
    south = await one(`INSERT INTO branches (organization_id, code, name) VALUES ($1, 'QA-S', 'QA-Sur')`, [organizationId]);
  });

  afterAll(async () => {
    if (!dataSource?.isInitialized) return;
    await purgeFiscalRecords(dataSource, [
      ['DELETE FROM invoices WHERE organization_id = ANY($1::uuid[])', [companies]],
      ['DELETE FROM vendor_bills WHERE organization_id = ANY($1::uuid[])', [companies]],
      ['DELETE FROM organizations WHERE id = ANY($1::uuid[])', [companies]],
    ]);
    await dataSource.destroy();
  });

  interface InvoiceFixture {
    balance?: number;
    issue?: string;
    due?: string;
    branch?: string;
    status?: string;
    type?: string;
    cancellation?: string;
  }
  const invoice = async (number: string, total: number, options: InvoiceFixture = {}): Promise<string> =>
    one(
      `INSERT INTO invoices (organization_id, customer_id, "customerName", "invoiceNumber", "issueDate", "dueDate", status, type,
                             currency_code, exchange_rate, subtotal, tax, total, net_receivable, balance, total_in_base_currency, version, branch_id, cancellation_mode)
       VALUES ($1, $2, 'QA-Distribuidora Nacional', $3, $4, $5, $6, $7, 'DOP', 1, $8, 0, $8, $8, $9, $8, 1, $10, $11)`,
      [
        organizationId, customerId, number, options.issue ?? (await inDays(0)), options.due ?? (await inDays(5)), options.status ?? 'Pending',
        options.type ?? 'INVOICE', total, options.balance ?? total, options.branch ?? null, options.cancellation ?? null,
      ],
    );
  const bill = async (number: string, total: number, due: string, branch: string | null = null): Promise<string> =>
    one(
      `INSERT INTO vendor_bills (organization_id, vendor_id, supplier_fiscal_number, date, "dueDate", total, balance, total_in_base_currency, currency_code, version, status, branch_id)
       VALUES ($1, $2, $3, $4, $5, $6, $6, $6, 'USD', 1, 'OPEN', $7)`,
      [organizationId, supplierId, number, await inDays(-10), due, total, branch],
    );
  const audited = async (entity: string, action: string, payload: object, entityId = '00000000-0000-4000-8000-000000000001', ago = '0 seconds'): Promise<void> => {
    await dataSource.query(
      `INSERT INTO audit_logs (organization_id, user_id, entity, entity_id, "actionType", new_value, created_at) VALUES ($1, $2, $3, $4, $5, $6, clock_timestamp() - $7::interval)`,
      [organizationId, actorId, entity, entityId, action, JSON.stringify(payload), ago],
    );
  };
  const period = async (name: string, start: string, end: string): Promise<string> =>
    one(`INSERT INTO accounting_periods (organization_id, name, start_date, end_date, status) VALUES ($1, $2, $3, $4, 'OPEN')`, [organizationId, name, start, end]);

  it('answers somebody with no permission at all with nothing, never with a refusal', async () => {
    const id = await invoice('QA-FAC-1', 1_000);
    await audited('invoices', 'CREATE', { invoiceNumber: 'QA-FAC-1' }, id);

    const nobody = who([]);
    expect(await activity.list(nobody)).toEqual([]);
    expect(await events.list(nobody)).toEqual([]);
    expect(await figures.list(nobody)).toEqual([]);
  });

  describe('activity', () => {
    it('reports what actually happened, with the document’s own number and amount', async () => {
      await audited('invoices', 'CREATE', { invoiceNumber: 'FAC-00000042', customerName: 'QA-Distribuidora Nacional', total: 45_800, currencyCode: 'DOP' });

      const [item] = await activity.list(admin());
      expect(item).toMatchObject({
        entity: 'invoices',
        action: 'CREATE',
        reference: 'FAC-00000042',
        counterparty: 'QA-Distribuidora Nacional',
        amount: 45_800,
        currencyCode: 'DOP',
        actorName: 'Ada Lovelace',
      });
    });

    it('names the customer or the supplier when the trail holds only their id', async () => {
      await audited('customer_payments', 'CREATE', { receiptNumber: 'REC-1', totalAmount: 10, customerId }, customerId);
      await audited('vendor_bills', 'CREATE', { supplierFiscalNumber: 'B01', total: 20, vendorId: supplierId }, supplierId);

      const lines = await activity.list(admin());
      expect(lines.map((line) => [line.reference, line.counterparty])).toEqual([
        ['B01', 'QA-Suplidora del Este'],
        ['REC-1', 'QA-Distribuidora Nacional'],
      ]);
    });

    it('tells a payment to a supplier once, as the payment and not as each bill it settled', async () => {
      await audited('payment_batches', 'CREATE', { number: 'PAY-2026-000001' });
      await audited('vendor_payment', 'CREATE', { amount: 5 }, '00000000-0000-4000-8000-000000000002');
      await audited('vendor_payment', 'CREATE', { amount: 6 }, '00000000-0000-4000-8000-000000000003');

      expect((await activity.list(admin())).map((line) => [line.entity, line.reference])).toEqual([['payment_batches', 'PAY-2026-000001']]);
    });

    it('gives a document one line, however many times issuing it saved it', async () => {
      await audited('invoices', 'CREATE', { invoiceNumber: null, total: 5 }, customerId);
      await audited('invoices', 'UPDATE', { invoiceNumber: 'FAC-7', total: 5 }, customerId);
      await audited('invoices', 'UPDATE', { invoiceNumber: 'FAC-7', total: 7 }, customerId);

      // The latest state, told as the creation it was.
      expect(await activity.list(admin())).toEqual([expect.objectContaining({ action: 'CREATE', reference: 'FAC-7', amount: 7 })]);
    });

    it('does not say that something was created now because it changed now', async () => {
      await audited('products', 'CREATE', { name: 'QA-Café' }, undefined, '3 days');
      // Selling it moves its stock.
      await audited('products', 'UPDATE', { name: 'QA-Café' });

      expect(await activity.list(admin())).toEqual([expect.objectContaining({ action: 'UPDATE', reference: 'QA-Café' })]);
    });

    it('leaves out the provisioning noise and whoever merely looked', async () => {
      await audited('accounting_periods', 'CREATE', { name: 'Enero 2026' });
      await audited('document_sequences', 'CREATE', { prefix: 'FAC' });
      await audited('invoices', 'READ', { invoiceNumber: 'FAC-00000042' });

      expect(await activity.list(admin())).toEqual([]);
    });

    it('shows each person only the documents they may read', async () => {
      await audited('invoices', 'CREATE', { invoiceNumber: 'FAC-1' });
      await audited('quotes', 'CREATE', { quoteNumber: 'COT-1' }, customerId);
      await audited('journal_entries', 'CREATE', { entryNumber: 'NOMINA-2026-000001' });

      // Not "shown but redacted": that the payroll entry exists is most of the secret. And a quote
      // is read with the permission of its own list.
      expect((await activity.list(seller())).map((line) => line.reference)).toEqual(['COT-1', 'FAC-1']);
    });

    it('understands a wildcard grant the way the permission guard does', async () => {
      await audited('invoices', 'CREATE', { invoiceNumber: 'FAC-00000042' });
      expect(await activity.list(who(['*']))).toHaveLength(1);
      expect(await activity.list(who(['invoices:*']))).toHaveLength(1);
    });

    it('shows somebody limited to a branch only their branch’s documents', async () => {
      const mine = await invoice('FAC-N', 10, { branch: north });
      const theirs = await invoice('FAC-S', 10, { branch: south });
      const nobodys = await invoice('FAC-0', 10);
      for (const [id, number] of [[mine, 'FAC-N'], [theirs, 'FAC-S'], [nobodys, 'FAC-0']]) await audited('invoices', 'CREATE', { invoiceNumber: number }, id);
      await audited('products', 'CREATE', { name: 'QA-Martillo' });

      const lines = await activity.list(who([PERMISSIONS.INVOICES_VIEW, PERMISSIONS.PRODUCTS_VIEW], [north]));
      expect(lines.map((line) => line.reference)).toEqual(['QA-Martillo', 'FAC-N']);
      expect(await activity.list(admin())).toHaveLength(4);
    });
  });

  describe('what falls due next', () => {
    it('lists what is to come, and leaves what is late to the inbox', async () => {
      const today = await invoice('FAC-HOY', 1_000, { due: await inDays(0) });
      await invoice('FAC-PROXIMA', 1_000, { due: await inDays(5) });
      await invoice('FAC-VENCIDA', 2_000, { due: await inDays(-5) });

      const found = await events.list(admin());
      expect(found.map((event) => [event.kind, event.reference])).toEqual([
        ['RECEIVABLE_DUE', 'FAC-HOY'],
        ['RECEIVABLE_DUE', 'FAC-PROXIMA'],
      ]);
      // The document itself, so the line opens it and can be collected. It carried only the list.
      expect(found[0].documentId).toBe(today);
    });

    it('carries the balance outstanding, not the invoice total', async () => {
      await invoice('FAC-4', 5_000, { balance: 1_250, status: 'Partially Paid' });
      expect((await events.list(admin()))[0].amount).toBe(1_250);
    });

    it('says who a supplier’s bill is from and in what currency', async () => {
      await bill('B0100000001', 500, await inDays(4));
      expect((await events.list(admin()))[0]).toMatchObject({ kind: 'PAYABLE_DUE', counterparty: 'QA-Suplidora del Este', amount: 500, currencyCode: 'USD' });
    });

    it('includes a period that is still open and about to end, and not one that ended', async () => {
      await dataSource.query(`UPDATE organizations SET created_at = now() - interval '1 year' WHERE id = $1`, [organizationId]);
      await period('Mes en curso', await inDays(-20), await inDays(10));
      await period('Mes vencido', await inDays(-60), await inDays(-21));
      expect((await events.list(admin())).map((event) => event.reference)).toEqual(['Mes en curso']);
    });

    it('shows each person the obligations of what they may read, within their branches', async () => {
      await invoice('FAC-N', 10, { branch: north });
      await invoice('FAC-S', 10, { branch: south });
      await bill('B0100000002', 500, await inDays(4), north);

      expect((await events.list(seller())).map((event) => event.reference).sort()).toEqual(['FAC-N', 'FAC-S']);
      expect((await events.list(seller([north]))).map((event) => event.reference)).toEqual(['FAC-N']);
      expect((await events.list(who([PERMISSIONS.ACCOUNTS_PAYABLE_VIEW], [south])))).toEqual([]);
    });

    it('does not invent a fiscal calendar', async () => {
      expect(await events.list(admin())).toEqual([]);
    });
  });

  describe('figures', () => {
    const valueOf = async (id: string, viewer: Viewer) => (await figures.list(viewer)).find((figure) => figure.id === id);

    it('sends each figure to who may read the documents behind it', async () => {
      expect((await figures.list(admin())).map((figure) => figure.id)).toEqual(['SALES_TODAY', 'RECEIVABLES', 'LOW_STOCK', 'CUSTOMERS']);
      expect((await figures.list(seller())).map((figure) => figure.id)).toEqual(['SALES_TODAY', 'RECEIVABLES']);
      expect((await figures.list(who([PERMISSIONS.PRODUCTS_VIEW]))).map((figure) => figure.id)).toEqual(['LOW_STOCK']);
      // The company's indicators are not a way in to the documents: this opens another screen.
      expect(await figures.list(who([PERMISSIONS.DASHBOARD_VIEW]))).toEqual([]);
    });

    it('adds up the sales of the person’s branches, and of nobody else’s', async () => {
      await invoice('FAC-N', 100, { branch: north });
      await invoice('FAC-S', 30, { branch: south });
      expect((await valueOf('SALES_TODAY', admin()))?.value).toBe(130);
      expect((await valueOf('SALES_TODAY', seller([north])))?.value).toBe(100);
      expect(await valueOf('RECEIVABLES', seller([south]))).toMatchObject({ value: 30, detail: 1, currencyCode: 'DOP' });
    });

    it('leaves a sale credited in full the same day at zero, not at minus the sale', async () => {
      // The credited invoice is void, and still the sale its note corrects. Leaving it out while the
      // note subtracted took the sale away twice.
      await invoice('FAC-1', 1_000, { status: 'Void', cancellation: 'CREDIT_NOTE', balance: 0 });
      await invoice('NC-1', 1_000, { status: 'Credit Note', type: 'CREDIT_NOTE', balance: 0 });
      expect((await valueOf('SALES_TODAY', admin()))?.value).toBe(0);
    });

    it('leaves out an invoice that was annulled', async () => {
      await invoice('FAC-1', 1_000);
      await invoice('FAC-2', 400, { status: 'Void', cancellation: 'REPORTED', balance: 0 });
      expect((await valueOf('SALES_TODAY', admin()))?.value).toBe(1_000);
    });
  });
});
