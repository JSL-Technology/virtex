import { DataSource } from 'typeorm';
import { InvoiceStatus, InvoiceType } from '@virtex/shared/types';
import { createTestOrganization, describeWithDb, dropTestOrganization, newId, openTestDataSource, stateTestBooksCurrency } from './common/database/testing/integration-db';
import { addDaysIso } from './common/dates';
import { testOwed } from './owed.testing';
import { testSalesFigures } from './sales-figures.testing';
import { DashboardChartsService } from './dashboard/dashboard-charts.service';
import { HeadlineFiguresService } from './dashboard/headline-figures.service';
import { DatasheetVariablesService } from './datasheets/services/datasheet-variables.service';
import { InvoiceLineItem } from './invoices/entities/invoice-line-item.entity';
import { CancellationMode, Invoice } from './invoices/entities/invoice.entity';
import { organizationToday } from './organizations/contracts/fiscal-today.contract';
import { ProfitabilityService } from './reports/profitability.service';
import type { AuthenticatedUser } from './security/principal';

/**
 * One set of documents, and everybody who says how much was sold.
 *
 * The home page, the charts, the margin report and the spreadsheet each had a rule of their own:
 * 41 of 799 company-months disagreed, and none of them knew the till (audit 2026-12-27, FU-32 and
 * FU-33). Whoever reports on sales goes in the last test.
 */
describeWithDb('what was sold, by everybody who says it', () => {
  jest.setTimeout(60_000);

  const sold = testSalesFigures();
  let ds: DataSource;
  let org: string;
  let today: string;
  let yesterday: string;
  let coffee: string;
  let shop: string;
  let importer: string;
  let walkIn: string;
  let shift: string;
  let warehouse: string;
  let branch: string;

  const insert = async (sql: string, params: unknown[]): Promise<string> => (await ds.query(`${sql} RETURNING "id"`, params))[0].id;

  beforeAll(async () => {
    ds = await openTestDataSource();
    org = await createTestOrganization(ds, 'QA-SOLD');
    await stateTestBooksCurrency(ds, org, 'DOP');
    today = await organizationToday(ds.manager, org);
    yesterday = addDaysIso(today, -1);
    coffee = await insert(`INSERT INTO "products" ("organization_id", "name", "sku", "price", "cost") VALUES ($1, 'QA Café', 'CAF', 100, 60)`, [org]);
    const customer = (name: string, taxId: string) =>
      insert(`INSERT INTO "customers" ("organization_id", "companyName", "taxId") VALUES ($1, $2, $3)`, [org, name, taxId]);
    shop = await customer('QA Colmado', '101000001');
    importer = await customer('QA Importadora', '101000002');
    walkIn = await insert(`INSERT INTO "customers" ("organization_id", "companyName", "is_final_consumer") VALUES ($1, 'QA Consumidor final', true)`, [org]);
    branch = await insert(`INSERT INTO "branches" ("organization_id", "code", "name") VALUES ($1, 'QA1', 'QA Norte')`, [org]);
    warehouse = await insert(`INSERT INTO "warehouses" ("organization_id", "code", "name") VALUES ($1, 'QA1', 'QA Almacén')`, [org]);
    shift = await insert(`INSERT INTO "pos_shifts" ("organization_id", "terminalId", "userId", "openingBalance") VALUES ($1, 'QA-T1', gen_random_uuid(), 0)`, [org]);

    // ── Invoices ────────────────────────────────────────────────────────────
    // 10 × 100, less 100 off the document: 900, and 162 of ITBIS.
    await invoice({ base: 900, discount: 100, tax: 162, quantity: 10, unitCost: 60 });
    // 10 dollars at 60. What it cost is in pesos, as the stock ledger keeps it.
    await invoice({ base: 10, quantity: 2, unitCost: 200, customer: importer, currency: 'USD', rate: 60 });
    // Credited in full: the sale it was, and the note that takes it back.
    await invoice({ base: 500, quantity: 5, unitCost: 50, status: InvoiceStatus.VOID, mode: CancellationMode.CREDIT_NOTE });
    await invoice({ base: 500, quantity: 5, unitCost: 50, costOfSale: 250, type: InvoiceType.CREDIT_NOTE, status: InvoiceStatus.CREDIT_NOTE });
    // Credited without the goods coming back: they were still spent.
    await invoice({ base: 100, tax: 18, quantity: 1, unitCost: 60, costOfSale: 0, type: InvoiceType.CREDIT_NOTE, status: InvoiceStatus.CREDIT_NOTE });
    await invoice({ base: 50, quantity: 1, product: null, type: InvoiceType.DEBIT_NOTE });
    // None of these is a sale.
    await invoice({ base: 700, quantity: 7, unitCost: 60, status: InvoiceStatus.VOID });
    await invoice({ base: 300, quantity: 3, unitCost: 60, status: InvoiceStatus.DRAFT });
    await invoice({ base: 200, quantity: 2, unitCost: 60, gratuitous: true });

    // ── The till ────────────────────────────────────────────────────────────
    const ticketed = await ticket({ base: 200, quantity: 2, at: `${today} 10:00`, branch });
    await ds.query(
      `INSERT INTO "stock_movements" ("organization_id", "product_id", "warehouse_id", "type", "quantity", "cost", "reference", "source_type", "source_id")
       VALUES ($1, $2, $3, 'SALE_DISPATCH', -2, 55, 'POS', 'pos_sale', $4)`,
      [org, coffee, warehouse, ticketed],
    );
    await ds.query(
      `INSERT INTO "pos_sale_returns" ("organization_id", "pos_sale_id", "shift_id", "terminal_id", "items", "subtotal", "tax", "total", "refund_method", "full_return", "reason", "returned_by", "created_at")
       VALUES ($1, $2, $3, 'QA-T1', $4, 100, 18, 118, 'cash', false, 'QA defectuoso', gen_random_uuid(), $5::timestamp AT TIME ZONE 'America/Santo_Domingo')`,
      [org, ticketed, shift, JSON.stringify([{ lineIndex: 0, ...line(100, 1), unitCost: 55 }]), `${today} 11:00`],
    );
    // The buyer who gave their tax id is a customer of the company.
    await ticket({ base: 100, quantity: 1, at: `${today} 12:00`, buyer: '101000001' });
    await ticket({ base: 100, quantity: 1, at: `${today} 13:00`, status: 'CANCELLED' });
    // Half past ten last night here is already today in UTC.
    await ticket({ base: 50, quantity: 1, at: `${yesterday} 22:30` });
  });

  afterAll(() => dropTestOrganization(ds, org));

  async function invoice(document: {
    base: number;
    quantity: number;
    discount?: number;
    tax?: number;
    unitCost?: number;
    costOfSale?: number;
    customer?: string;
    product?: null;
    currency?: string;
    rate?: number;
    type?: InvoiceType;
    status?: InvoiceStatus;
    mode?: CancellationMode;
    gratuitous?: boolean;
  }): Promise<void> {
    const total = document.base + (document.tax ?? 0);
    const unitCost = document.unitCost ?? 0;
    await ds.transaction(async (manager) => {
      const saved = await manager.save(
        manager.create(Invoice, {
          organizationId: org,
          invoiceNumber: `QA-${await newId(ds)}`,
          customerId: document.customer ?? shop,
          customerName: document.customer ? 'QA Importadora' : 'QA Colmado',
          issueDate: today,
          dueDate: today,
          subtotal: document.base,
          tax: document.tax ?? 0,
          total,
          balance: 0,
          type: document.type ?? InvoiceType.INVOICE,
          status: document.status ?? InvoiceStatus.PENDING,
          cancellationMode: document.mode ?? null,
          currencyCode: document.currency ?? 'DOP',
          exchangeRate: document.rate ?? 1,
          totalInBaseCurrency: total * (document.rate ?? 1),
          costOfSale: document.costOfSale ?? unitCost * document.quantity,
          ...(document.gratuitous ? { consideration: 'GRATUITOUS' as const, gratuitousReason: 'QA muestra' } : {}),
        }),
      );
      await manager.save(
        manager.create(InvoiceLineItem, {
          invoice: saved,
          productId: document.product === null ? null : coffee,
          description: document.product === null ? 'QA Recargo' : 'QA Café',
          quantity: document.quantity,
          price: (document.base + (document.discount ?? 0)) / document.quantity,
          lineSubtotal: document.base + (document.discount ?? 0),
          documentDiscountAmount: document.discount ?? 0,
          taxableBase: document.base,
          unitCost,
        }),
      );
    });
  }

  const line = (base: number, quantity: number) => ({
    productId: coffee,
    productName: 'QA Café',
    price: base / quantity,
    quantity,
    taxRate: 0.18,
    lineSubtotal: base,
    lineTax: base * 0.18,
  });

  const ticket = (sale: { base: number; quantity: number; at: string; status?: string; buyer?: string; branch?: string }): Promise<string> =>
    insert(
      `INSERT INTO "pos_sales" ("organization_id", "terminalId", "items", "subtotal", "tax", "total", "status", "customer_tax_id", "customerName", "branch_id", "createdAt")
       VALUES ($1, 'QA-T1', $2, $3, $4, $5, $6, $7, $8, $9, $10::timestamp AT TIME ZONE 'America/Santo_Domingo')`,
      [org, JSON.stringify([line(sale.base, sale.quantity)]), sale.base, sale.base * 0.18, sale.base * 1.18, sale.status ?? 'PAID', sale.buyer ?? null, sale.buyer ? 'QA Colmado' : null, sale.branch ?? null, sale.at],
    );

  /** 1,062 + 600 + 500 − 500 − 118 + 50 invoiced; 236 − 118 + 118 at the till. */
  const TODAY = 1_830;
  /** 900 + 600 + 500 − 500 − 100 + 50 and 200 − 100 + 100: the same documents before tax. */
  const REVENUE = 1_650;
  const LAST_NIGHT = 59;

  it('adds invoices, notes, tickets and returns, each once and with its sign', async () => {
    expect(await sold.total(ds.manager, { organizationId: org, from: today, to: today })).toEqual({ amount: TODAY, sales: 5 });
    expect(await sold.revenue(ds.manager, { organizationId: org, from: today, to: today })).toBe(REVENUE);
    expect(await sold.total(ds.manager, { organizationId: org, to: yesterday })).toEqual({ amount: LAST_NIGHT, sales: 1 });
  });

  it('keeps to the branches of whoever reads', async () => {
    // The ticket of that branch. Its return came back to a till without one.
    expect(await sold.total(ds.manager, { organizationId: org, branches: [branch] })).toEqual({ amount: 236, sales: 1 });
  });

  it('knows what the goods cost, in the books’ currency, and says of which lines it does not', async () => {
    const products = await sold.byProduct(ds.manager, { organizationId: org, from: today, to: today });
    // 600 + 400 + 250 − 250 invoiced, nothing back for the note without goods; 110 − 55 at the till.
    expect(products).toEqual([
      { id: coffee, code: 'CAF', name: 'QA Café', units: 13, revenue: 1_600, cost: 1_055, linesWithoutCost: 1 },
      { id: 'QA Recargo', code: null, name: 'QA Recargo', units: 1, revenue: 50, cost: 0, linesWithoutCost: 1 },
    ]);
  });

  it('puts a ticket on the customer it names, and on the final consumer when it names none', async () => {
    const customers = await sold.byCustomer(ds.manager, { organizationId: org, from: today, to: today });
    expect(customers.map(({ id, code, name, revenue }) => ({ id, code, name, revenue }))).toEqual([
      { id: shop, code: '101000001', name: 'QA Colmado', revenue: 950 },
      { id: importer, code: null, name: 'QA Importadora', revenue: 600 },
      { id: walkIn, code: null, name: 'QA Consumidor final', revenue: 100 },
    ]);
  });

  it('is the same figure wherever it is read', async () => {
    const headline = new HeadlineFiguresService(ds, sold, testOwed());
    const charts = new DashboardChartsService(ds, headline, sold);
    const profitability = new ProfitabilityService(ds, sold);
    const nothing = undefined as never;
    const variables = new DatasheetVariablesService(
      { get: async () => undefined, set: async () => undefined } as never,
      nothing, nothing, nothing, nothing, nothing, nothing,
      { manager: ds.manager } as never,
      nothing, nothing, nothing,
      { today: async () => today } as never,
      sold,
      nothing,
    );
    const reader = { organizationId: org, permissions: ['*'] } as unknown as AuthenticatedUser;
    const cell = (name: string) => variables.resolveVariable(name, [], reader);

    expect((await headline.sales(org)).today).toBe(TODAY);
    expect(await cell('TODAY_SALES')).toBe(TODAY);

    const year = (await charts.salesTrend(org)).reduce((sum, month) => sum + month.amount, 0);
    expect(year).toBe(TODAY + LAST_NIGHT);
    expect(await cell('TOTAL_SALES')).toBe(TODAY + LAST_NIGHT);
    expect((await charts.salesTrend(org)).at(-1)?.amount).toBe(await cell('MONTH_SALES'));
    expect(await cell('AVERAGE_TICKET')).toBe(314.83);

    const range = { startDate: today, endDate: today };
    const [byProduct, byCustomer] = await Promise.all([profitability.byProduct(org, range), profitability.byCustomer(org, range)]);
    expect(byProduct.totals).toEqual({ unitsSold: 14, totalRevenue: REVENUE, totalCost: 1_055, grossProfit: 595, grossMargin: 36.06 });
    expect(byCustomer.totals).toEqual(byProduct.totals);
    expect(byProduct.linesWithoutCost).toBe(2);

    expect((await charts.topProducts(org))[0]).toEqual({ label: 'QA Café', amount: 1_650 });
    expect(await cell('TOP_SELLING_PRODUCT')).toBe('QA Café');
  });
});
