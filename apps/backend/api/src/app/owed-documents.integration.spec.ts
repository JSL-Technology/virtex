// The invoice renderer pulls in Puppeteer, which ships ESM that this Jest config does not transform.
jest.mock('puppeteer', () => ({}));
import { DataSource } from 'typeorm';
import { InvoiceStatus, InvoiceType, VendorBillStatus } from '@virtex/shared/types';
import { VendorBill } from './accounts-payable/entities/vendor-bill.entity';
import { AccountsPayableService } from './accounts-payable/accounts-payable.service';
import { PayablesInboxProvider } from './accounts-payable/inbox/payables-inbox.provider';
import { CollectionsService } from './collections/collections.service';
import { OverdueInvoicesNotifier } from './collections/overdue-invoices.notifier';
import { CollectionActivity } from './collections/entities/collection-activity.entity';
import { createTestOrganization, describeWithDb, dropTestOrganization, newId, openTestDataSource, stateTestBooksCurrency } from './common/database/testing/integration-db';
import { addDaysIso } from './common/dates';
import { CustomerPaymentsService } from './customers/customer-payments.service';
import { DashboardChartsService } from './dashboard/dashboard-charts.service';
import { HeadlineFiguresService } from './dashboard/headline-figures.service';
import { DatasheetVariablesService } from './datasheets/services/datasheet-variables.service';
import { BadRequestError } from './i18n/localized.exception';
import { Invoice } from './invoices/entities/invoice.entity';
import { SalesInboxProvider } from './invoices/inbox/sales-inbox.provider';
import type { MemberNotice } from './notifications/contracts/member-notices.contract';
import { organizationToday } from './organizations/contracts/fiscal-today.contract';
import { UpcomingEventsService } from './overview/upcoming-events.service';
import type { AuthenticatedUser } from './security/principal';
import type { Viewer } from './shared/viewer';
import { testOwed } from './owed.testing';

/**
 * One set of documents, and everybody who says what is owed or overdue.
 *
 * Twelve places had a rule of their own. The daily notice left debit notes out, the cash projection
 * paid bills nobody had approved, and the home page converted at one rate what the spreadsheet
 * converted at another (audit 2026-12-27, FU-07). Whoever reports on it goes in these tests.
 */
describeWithDb('what is owed, by everybody who says it', () => {
  jest.setTimeout(60_000);

  const nothing = undefined as never;
  /** No rate for the day: the ageing reports then value a document at the one it was booked at. */
  const noRates = { rateFor: async () => Promise.reject(new BadRequestError('currencies.from_quote_from_quoted_age_days')) } as never;
  let ds: DataSource;
  let org: string;
  let today: string;
  let shop: string;
  let supplier: string;
  let bank: string;
  let north: string;
  let viewer: Viewer;

  const insert = async (sql: string, params: unknown[]): Promise<string> => (await ds.query(`${sql} RETURNING "id"`, params))[0].id;

  beforeAll(async () => {
    ds = await openTestDataSource();
    org = await createTestOrganization(ds, 'QA-OWED');
    await stateTestBooksCurrency(ds, org, 'DOP');
    await ds.query(`UPDATE "organizations" SET "country" = 'DO' WHERE "id" = $1`, [org]);
    today = await organizationToday(ds.manager, org);
    shop = await insert(`INSERT INTO "customers" ("organization_id", "companyName") VALUES ($1, 'QA Colmado')`, [org]);
    supplier = await insert(`INSERT INTO "suppliers" ("organization_id", "name") VALUES ($1, 'QA Suplidora')`, [org]);
    north = await insert(`INSERT INTO "branches" ("organization_id", "code", "name") VALUES ($1, 'QA1', 'QA Norte')`, [org]);
    viewer = { organizationId: org, userId: await newId(ds), permissions: ['*'], branches: null };
    const ledgerAccount = await insert(
      `INSERT INTO "accounts" ("organization_id", "code", "name", "type", "category", "nature", "isPostable", "isActive", "version")
       VALUES ($1, '1102', '{"es":"QA Banco"}', 'ASSET', 'CURRENT_ASSET', 'DEBIT', true, true, 1)`,
      [org],
    );
    bank = await insert(`INSERT INTO "bank_accounts" ("organization_id", "name", "currency_code", "gl_account_id") VALUES ($1, 'QA Banco', 'DOP', $2)`, [org, ledgerAccount]);

    // ── What customers owe: 1,994.25 on five documents, 1,094.25 of it overdue on three ──────
    await invoice({ balance: 700, due: -1, status: InvoiceStatus.PARTIALLY_PAID, branch: north });
    await invoice({ balance: 200, due: -40, type: InvoiceType.DEBIT_NOTE });
    // 3.33 at 58.333333 is 194.249998…: each document is rounded, as the ledger did.
    await invoice({ balance: 3.33, due: -100, currency: 'USD', rate: 58.333333 });
    // What falls due today is not late yet.
    await invoice({ balance: 10, due: 0, currency: 'USD', rate: 60 });
    await invoice({ balance: 300, due: 10, branch: north });
    // Nobody owes these.
    await invoice({ balance: 0, due: -5, status: InvoiceStatus.PAID });
    await invoice({ balance: 0, due: -5, status: InvoiceStatus.VOID });
    await invoice({ balance: 500, due: -5, status: InvoiceStatus.DRAFT });
    await invoice({ balance: 0, due: -5, status: InvoiceStatus.CREDIT_NOTE, type: InvoiceType.CREDIT_NOTE });

    // ── What the company owes: 700 on two bills, 400 of it overdue ───────────────────────────
    await bill({ balance: 400, due: -1 });
    await bill({ balance: 5, due: 5, status: VendorBillStatus.PARTIALLY_PAID, currency: 'USD', rate: 60 });
    // Not owed until somebody approves them, releases them or finishes them.
    await bill({ balance: 900, due: -5, status: VendorBillStatus.PENDING_APPROVAL });
    await bill({ balance: 800, due: -5, status: VendorBillStatus.ON_HOLD });
    await bill({ balance: 1_000, due: -5, status: VendorBillStatus.DRAFT });
    await bill({ balance: 0, due: -5, status: VendorBillStatus.PAID });
  });

  afterAll(() => dropTestOrganization(ds, org));

  interface Owed<Status> {
    balance: number;
    /** Days from today to the due date; negative when it has passed. */
    due: number;
    status?: Status;
    branch?: string;
    currency?: string;
    rate?: number;
  }

  /** What every document had already been paid: a figure worked out from the totals would show it. */
  const PAID = 1_000;

  const amounts = ({ balance, due, branch, currency = 'DOP', rate = 1 }: Owed<unknown>) => ({
    organizationId: org,
    dueDate: addDaysIso(today, due),
    balance,
    total: balance + PAID,
    totalInBaseCurrency: Math.round((balance + PAID) * rate * 100) / 100,
    currencyCode: currency,
    exchangeRate: rate,
    branchId: branch ?? null,
  });

  async function invoice(document: Owed<InvoiceStatus> & { type?: InvoiceType }): Promise<void> {
    const issued = await ds.manager.save(
      ds.manager.create(Invoice, {
        ...amounts(document),
        invoiceNumber: `QA-${await newId(ds)}`,
        customerId: shop,
        customerName: 'QA Colmado',
        issueDate: addDaysIso(today, -120),
        subtotal: document.balance + PAID,
        tax: 0,
        netReceivable: document.balance + PAID,
        type: document.type ?? InvoiceType.INVOICE,
        status: document.status ?? InvoiceStatus.PENDING,
      }),
    );
    if (![InvoiceStatus.PENDING, InvoiceStatus.PARTIALLY_PAID, InvoiceStatus.PAID].includes(issued.status)) return;
    const receipt = await insert(
      `INSERT INTO "customer_payments" ("organization_id", "customer_id", "payment_date", "bank_account_id", "total_amount", "currency_code") VALUES ($1, $2, $3, $4, $5, $6)`,
      [org, shop, addDaysIso(today, -110), bank, PAID, issued.currencyCode],
    );
    await insert(`INSERT INTO "customer_payment_lines" ("payment_id", "invoice_id", "amount") VALUES ($1, $2, $3)`, [receipt, issued.id, PAID]);
  }

  async function bill(document: Owed<VendorBillStatus>): Promise<void> {
    const posted = await ds.manager.save(
      ds.manager.create(VendorBill, { ...amounts(document), vendorId: supplier, date: addDaysIso(today, -120), status: document.status ?? VendorBillStatus.OPEN }),
    );
    if (![VendorBillStatus.OPEN, VendorBillStatus.PARTIALLY_PAID, VendorBillStatus.PAID].includes(posted.status)) return;
    const paid = addDaysIso(today, -110);
    const batch = await insert(
      `INSERT INTO "payment_batches" ("organization_id", "payment_date", "bank_account_id", "number", "status") VALUES ($1, $2, $3, $4, 'PAID')`,
      [org, paid, bank, `QA-${await newId(ds)}`],
    );
    await insert(`INSERT INTO "vendor_payment" ("payment_batch_id", "vendor_bill_id", "date", "amount") VALUES ($1, $2, $3, $4)`, [batch, posted.id, paid, PAID]);
  }

  const RECEIVABLE = 1_994.25;
  const RECEIVABLE_OVERDUE = 1_094.25;
  const PAYABLE = 700;

  const variables = () =>
    new DatasheetVariablesService(
      { get: async () => undefined, set: async () => undefined } as never,
      nothing, nothing, nothing, nothing, nothing, nothing,
      { manager: ds.manager } as never,
      nothing,
      { cashPosition: async () => ({ total: 0 }) } as never,
      nothing,
      { today: async () => today } as never,
      nothing,
      testOwed(),
    );
  const cell = (name: string, params: unknown[] = []) =>
    variables().resolveVariable(name, params as never, { organizationId: org, permissions: ['*'] } as unknown as AuthenticatedUser);
  const inbox = async (provider: { queues: readonly { id: string; pending: (viewer: Viewer) => Promise<{ count: number }> }[] }, id: string, who = viewer) =>
    (await provider.queues.find((queue) => queue.id === id)?.pending(who))?.count;

  it('from customers', async () => {
    const headline = new HeadlineFiguresService(ds, nothing, testOwed());
    expect(await headline.receivables(org)).toEqual({ count: 5, amount: RECEIVABLE });
    expect(await cell('ACCOUNTS_RECEIVABLE')).toBe(RECEIVABLE);
    expect(await cell('CUSTOMER_DEBT', [shop])).toBe(RECEIVABLE);
    expect(await cell('PROJECTED_CASH_FLOW', [30])).toBe(1_294.25);

    const worklist = await collections().worklist(org, null);
    expect(worklist.totals).toMatchObject({ invoices: 5, balanceBase: RECEIVABLE, overdueBase: RECEIVABLE_OVERDUE });

    const aging = await receipts().aging(org);
    expect(aging.totals.total).toBe(RECEIVABLE);
    const [projection] = await ds.query(`SELECT COUNT(*)::int AS count, SUM(ROUND("balance_in_base_currency", 2))::float AS amount FROM "ai_src_issued_invoices" WHERE "organization_id" = $1 AND "owed"`, [org]);
    expect(projection).toEqual({ count: 5, amount: RECEIVABLE });
  });

  it('from customers, and late', async () => {
    const headline = new HeadlineFiguresService(ds, nothing, testOwed());
    const charts = new DashboardChartsService(ds, headline, nothing);
    expect(await headline.overdue(org)).toEqual({ count: 3, amount: RECEIVABLE_OVERDUE });
    expect(await cell('OVERDUE_AR')).toBe(RECEIVABLE_OVERDUE);
    expect(await inbox(new SalesInboxProvider(ds.getRepository(Invoice), nothing), 'ventas.overdue')).toBe(3);

    const ladder = [900, 700, 200, 0, 194.25];
    expect((await charts.receivablesAgeing(org)).map(({ amount }) => amount)).toEqual(ladder);
    const aging = await receipts().aging(org);
    expect([aging.totals.current, ...aging.totals.buckets.map(({ amount }) => amount)]).toEqual(ladder);

    const upcoming = await new UpcomingEventsService(ds, testOwed()).list(viewer);
    expect(upcoming.filter(({ kind }) => kind === 'RECEIVABLE_DUE').map(({ date }) => date)).toEqual([today, addDaysIso(today, 10)]);
  });

  it('to suppliers', async () => {
    expect(await cell('ACCOUNTS_PAYABLE')).toBe(PAYABLE);
    expect(await inbox(new PayablesInboxProvider(ds.getRepository(VendorBill), nothing), 'compras.overdue')).toBe(1);
    const payables = Object.assign(Object.create(AccountsPayableService.prototype), {
      dataSource: ds,
      vendorBillRepository: ds.getRepository(VendorBill),
      orgSettings: { requireForOrg: async () => ({ baseCurrency: 'DOP', defaultAccountsPayableId: null }) },
      exchangeRates: noRates,
      logger: { warn: () => undefined },
    }) as AccountsPayableService;
    expect((await payables.aging(org)).totals).toMatchObject({ total: PAYABLE, current: 300 });
    const upcoming = await new UpcomingEventsService(ds, testOwed()).list(viewer);
    expect(upcoming.filter(({ kind }) => kind === 'PAYABLE_DUE')).toHaveLength(1);
    // The cash projection used to pay the bills still waiting for approval, and the held ones.
    const [projection] = await ds.query(`SELECT COUNT(*)::int AS count, SUM(ROUND("balance_in_base_currency", 2))::float AS amount FROM "ai_src_posted_bills" WHERE "organization_id" = $1 AND "owed"`, [org]);
    expect(projection).toEqual({ count: 2, amount: PAYABLE });
  });

  it('keeps to the branches of whoever reads', async () => {
    const headline = new HeadlineFiguresService(ds, nothing, testOwed());
    expect(await headline.receivables(org, [north])).toEqual({ count: 2, amount: 1_000 });
    expect(await inbox(new SalesInboxProvider(ds.getRepository(Invoice), nothing), 'ventas.overdue', { ...viewer, branches: [north] })).toBe(1);
  });

  describe('the notice of the morning', () => {
    let everywhere: string;
    let inNorth: string;
    let atTheTill: string;
    const people: string[] = [];

    const member = async (name: string, permission: string, branch?: string): Promise<string> => {
      const id = await insert(
        `INSERT INTO "users" ("email", "firstName", "lastName", "status", "organization_id") VALUES ($1, 'QA', $2, 'ACTIVE', $3)`,
        [`qa-${await newId(ds)}@example.test`, name, org],
      );
      people.push(id);
      await ds.query(`INSERT INTO "user_organizations" ("user_id", "organization_id") VALUES ($1, $2)`, [id, org]);
      const role = await insert(`INSERT INTO "roles" ("organization_id", "name", "permissions") VALUES ($1, $2, $3)`, [org, `QA ${name}`, permission]);
      await ds.query(`INSERT INTO "user_roles" ("user_id", "role_id") VALUES ($1, $2)`, [id, role]);
      if (branch) await ds.query(`INSERT INTO "user_branch_access" ("organization_id", "user_id", "branch_id") VALUES ($1, $2, $3)`, [org, id, branch]);
      return id;
    };

    beforeAll(async () => {
      everywhere = await member('Todas', 'accounts_receivable:view');
      inNorth = await member('Norte', 'accounts_receivable:view', north);
      atTheTill = await member('Caja', 'pos:sell');
    });

    afterAll(() => ds.query(`DELETE FROM "users" WHERE "id" = ANY($1::uuid[])`, [people]));

    const notices = (lastSentAt: Date | null) => {
      const sent = new Map<string, MemberNotice>();
      const notifier = new OverdueInvoicesNotifier(
        ds,
        {
          lastSentAt: async () => lastSentAt,
          createLocalizedNotification: async (userId, _language, notice) => void sent.set(userId, notice),
        },
        nothing,
      );
      return { notifier, sent };
    };

    it('tells each person what their own list says', async () => {
      const { notifier, sent } = notices(null);
      expect(await notifier.notify(org, today)).toBe(2);
      expect(sent.get(everywhere)).toMatchObject({
        titleKey: 'notifications.overdue_invoices.title',
        destination: { type: 'collections' },
        organizationId: org,
        params: { count: 1, amount: 'RD$700.00', totalCount: 3, totalAmount: 'RD$1,094.25' },
      });
      expect(sent.get(inNorth)?.params).toMatchObject({ count: 1, totalCount: 1, totalAmount: 'RD$700.00' });
      expect(sent.has(atTheTill)).toBe(false);
    });

    it('says nothing when nothing has fallen due since the last one', async () => {
      const { notifier, sent } = notices(new Date());
      expect(await notifier.notify(org, today)).toBe(0);
      expect(sent.size).toBe(0);
    });
  });

  const collections = () =>
    new CollectionsService(
      ds,
      ds.getRepository(CollectionActivity),
      nothing, nothing, nothing,
      { forInvoices: async () => ({ byInvoice: new Map(), computedAt: null }) } as never,
      nothing, nothing,
    );
  const receipts = () => new CustomerPaymentsService(nothing, nothing, nothing, noRates, ds, { ledgerBalance: async () => 0 } as never, nothing, nothing);
});
