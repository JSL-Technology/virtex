import { DataSource } from 'typeorm';
import { InvoiceStatus, InvoiceType, ProductKind, ProductStatus } from '@virtex/shared/types';
import { Organization } from '../organizations/entities/organization.entity';
import { Customer } from '../customers/entities/customer.entity';
import { CancellationMode, Invoice } from '../invoices/entities/invoice.entity';
import { Product } from '../inventory/entities/product.entity';
import {
  AccountingPeriod,
  PeriodStatus,
} from '../accounting/entities/accounting-period.entity';
import { runWithLanguage } from '../i18n/request-locale';
import { addDaysIso } from '../common/dates';
import { organizationToday } from '../organizations/contracts/fiscal-today.contract';
import { testOwed } from '../owed.testing';
import { testSalesFigures } from '../sales-figures.testing';
import { DashboardChartsService } from './dashboard-charts.service';
import { HeadlineFiguresService } from './headline-figures.service';

/**
 * The dashboard's charts.
 *
 * Every series on this page was a literal in the browser bundle: the same seven months of sales,
 * the same five expense categories and the same six low-stock products for every customer of the
 * product. These tests are about the property that replaced it — the numbers come from the
 * tenant's own tables, and a tenant that has not traded sees nothing rather than somebody else's
 * trade.
 */
const DB_AVAILABLE = Boolean(process.env['DB_HOST'] && process.env['DB_NAME']);
const describeWithDb = DB_AVAILABLE ? describe : describe.skip;

describeWithDb('dashboard charts', () => {
  jest.setTimeout(120_000);

  let dataSource: DataSource;
  let charts: DashboardChartsService;

  let organizationId: string;
  let customerId: string;

  beforeAll(async () => {
    dataSource = new DataSource({
      type: 'postgres',
      host: process.env['DB_HOST'],
      port: Number(process.env['DB_PORT'] ?? 5432),
      username: process.env['DB_USERNAME'],
      password: process.env['DB_PASSWORD'] || undefined,
      database: process.env['DB_NAME'],
      synchronize: false,
      logging: false,
      entities: [`${__dirname}/../**/*.entity.{js,ts}`],
    });
    await dataSource.initialize();
    const sold = testSalesFigures();
    charts = new DashboardChartsService(dataSource, new HeadlineFiguresService(dataSource, sold, testOwed()), sold);
  });

  afterAll(async () => {
    await dataSource?.destroy();
  });

  beforeEach(async () => {
    const org = await dataSource.getRepository(Organization).save(
      dataSource.getRepository(Organization).create({
        legalName: `DC ${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        timezone: 'America/Santo_Domingo',
      }),
    );
    organizationId = org.id;

    const customer = await dataSource.getRepository(Customer).save(
      dataSource.getRepository(Customer).create({
        organizationId,
        companyName: 'Distribuidora Nacional',
        email: `cliente-${Math.random().toString(36).slice(2, 8)}@ejemplo.do`,
      }),
    );
    customerId = customer.id;
  });

  const isoMonthsAgo = (months: number): string => {
    const date = new Date();
    date.setDate(15);
    date.setMonth(date.getMonth() - months);
    return date.toISOString().slice(0, 10);
  };

  const invoice = (
    total: number,
    issueDate: string,
    status: InvoiceStatus = InvoiceStatus.PENDING,
    dueDate = issueDate,
    cancellationMode: CancellationMode | null = null,
  ) =>
    dataSource.getRepository(Invoice).save(
      dataSource.getRepository(Invoice).create({
        organizationId,
        customerId,
        customerName: 'Distribuidora Nacional',
        invoiceNumber: `F-${Math.random().toString(36).slice(2, 8)}`,
        issueDate,
        dueDate,
        status,
        // As the product issues it: the status of a note says it stands, its type says what it is.
        type: status === InvoiceStatus.CREDIT_NOTE ? InvoiceType.CREDIT_NOTE : InvoiceType.INVOICE,
        cancellationMode,
        currencyCode: 'DOP',
        exchangeRate: 1,
        subtotal: total,
        tax: 0,
        total,
        netReceivable: total,
        balance: status === InvoiceStatus.PAID ? 0 : total,
        totalInBaseCurrency: total,
      } as never) as unknown as Invoice,
    );

  const product = (name: string, stock: number, reorderLevel: number | null) =>
    dataSource.getRepository(Product).save(
      dataSource.getRepository(Product).create({
        organizationId,
        name,
        price: 100,
        cost: 50,
        stock,
        reorderLevel,
        kind: ProductKind.GOOD,
        status: ProductStatus.ACTIVE,
      }),
    );

  describe('sales trend', () => {
    it('reports the tenant’s own revenue, month by month', async () => {
      await invoice(10_000, isoMonthsAgo(1));
      await invoice(5_000, isoMonthsAgo(1));
      await invoice(3_000, isoMonthsAgo(0));

      const trend = await charts.salesTrend(organizationId, 12);
      expect(trend).toHaveLength(12);
      expect(trend.at(-2)?.amount).toBe(15_000);
      expect(trend.at(-1)?.amount).toBe(3_000);
    });

    it('gives a month with no trade a zero, not a gap', async () => {
      await invoice(1_000, isoMonthsAgo(2));

      // Highcharts draws a straight line across missing months, which reads as a gentle decline
      // where the truth is two months of nothing.
      const trend = await charts.salesTrend(organizationId, 12);
      expect(trend.at(-2)?.amount).toBe(0);
      expect(trend.at(-1)?.amount).toBe(0);
    });

    it('leaves drafts out and lets a credit note subtract', async () => {
      await invoice(9_000, isoMonthsAgo(0), InvoiceStatus.DRAFT);
      await invoice(4_000, isoMonthsAgo(0));
      await invoice(1_000, isoMonthsAgo(0), InvoiceStatus.CREDIT_NOTE);

      const trend = await charts.salesTrend(organizationId, 12);
      expect(trend.at(-1)?.amount).toBe(3_000);
    });

    it('takes an annulled invoice out, and a credited one away only once', async () => {
      const day = isoMonthsAgo(0);
      await invoice(7_000, day);
      // Annulled: it left the sales. The series used to add it up.
      await invoice(2_000, day, InvoiceStatus.VOID, day, CancellationMode.REPORTED);
      // Credited in full: still the sale it was, and its note takes it away.
      await invoice(1_000, day, InvoiceStatus.VOID, day, CancellationMode.CREDIT_NOTE);
      await invoice(1_000, day, InvoiceStatus.CREDIT_NOTE);

      const trend = await charts.salesTrend(organizationId, 12);
      expect(trend.at(-1)?.amount).toBe(7_000);
    });

    it('shows a new tenant nothing rather than somebody else’s seven months', async () => {
      const trend = await charts.salesTrend(organizationId, 12);
      expect(trend.every((point) => point.amount === 0)).toBe(true);
    });
  });

  describe('the window', () => {
    afterEach(() => jest.useRealTimers());

    // One in the morning of 1 December in UTC is nine at night of 30 November in Santo Domingo.
    it('ends on the company’s own month, not on the server’s', async () => {
      jest.useFakeTimers({ now: new Date('2026-12-01T01:00:00Z'), doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'clearImmediate', 'queueMicrotask', 'performance', 'hrtime'] });
      await invoice(800, '2026-11-30');

      const trend = await charts.salesTrend(organizationId, 3);
      expect(trend).toEqual([
        { month: '2026-09-01', amount: 0 },
        { month: '2026-10-01', amount: 0 },
        { month: '2026-11-01', amount: 800 },
      ]);
      expect((await charts.summary(organizationId)).salesToday).toBe(800);
      // Due that very day: the company still has the evening to be paid.
      expect(await charts.alerts(organizationId)).toEqual([]);
    });
  });

  describe('receivables ageing', () => {
    const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

    it('puts each open invoice in the rung its age falls in, and adds up to the receivables figure', async () => {
      await invoice(1_000, daysAgo(5), InvoiceStatus.PENDING, daysAgo(-20));
      await invoice(200, daysAgo(40), InvoiceStatus.PENDING, daysAgo(10));
      await invoice(30, daysAgo(200), InvoiceStatus.PARTIALLY_PAID, daysAgo(45));
      await invoice(4, daysAgo(400), InvoiceStatus.PENDING, daysAgo(300));
      await invoice(9_999, daysAgo(400), InvoiceStatus.PAID, daysAgo(300));

      const ageing = await charts.receivablesAgeing(organizationId);
      expect(ageing).toEqual([
        { from: null, to: null, amount: 1_000 },
        { from: 1, to: 30, amount: 200 },
        { from: 31, to: 60, amount: 30 },
        { from: 61, to: 90, amount: 0 },
        { from: 91, to: null, amount: 4 },
      ]);
      const total = ageing.reduce((sum, rung) => sum + rung.amount, 0);
      expect(total).toBe((await charts.summary(organizationId)).pendingInvoicesAmount);
    });

    it('is all zeros for a company nobody owes, not a made-up share of anything', async () => {
      expect((await charts.receivablesAgeing(organizationId)).every((rung) => rung.amount === 0)).toBe(true);
    });
  });

  describe('expenses and budget, from the ledger', () => {
    let accountId: string;
    let cashId: string;
    let ledgerId: string;
    const month = isoMonthsAgo(0).slice(0, 7);

    beforeEach(async () => {
      const [account]: { id: string }[] = await dataSource.query(
        `INSERT INTO accounts (organization_id, code, name, type, category, nature, version)
         VALUES ($1, '6101', '{"es": "Publicidad", "en": "Advertising"}', 'EXPENSE', 'OPERATING_EXPENSE', 'DEBIT', 1) RETURNING id`,
        [organizationId],
      );
      accountId = account.id;
      const [cash]: { id: string }[] = await dataSource.query(
        `INSERT INTO accounts (organization_id, code, name, type, category, nature, version)
         VALUES ($1, '1101', '{"es": "Caja"}', 'ASSET', 'CURRENT_ASSET', 'DEBIT', 1) RETURNING id`,
        [organizationId],
      );
      cashId = cash.id;
      const [ledger]: { id: string }[] = await dataSource.query(
        `INSERT INTO ledgers (organization_id, name, currency, is_default) VALUES ($1, 'General', 'DOP', true) RETURNING id`,
        [organizationId],
      );
      ledgerId = ledger.id;
    });

    const post = async (debit: number, credit: number) => {
      const [journal]: { id: string }[] = await dataSource.query(
        `INSERT INTO journals (organization_id, code, name, type) VALUES ($1, $2, 'General', 'GENERAL')
         RETURNING id`,
        [organizationId, Math.random().toString(36).slice(2, 8)],
      );
      // The schema defers «every line is valued in a ledger» and «the entry balances» to commit.
      await dataSource.transaction(async (manager) => {
        const [entry]: { id: string }[] = await manager.query(
          `INSERT INTO journal_entries (organization_id, journal_id, ledger_id, date, description, status)
           VALUES ($1, $2, $3, $4, 'QA', 'Posted') RETURNING id`,
          [organizationId, journal.id, ledgerId, isoMonthsAgo(0)],
        );
        for (const [account, d, c] of [[accountId, debit, credit], [cashId, credit, debit]] as const) {
          const [line]: { id: string }[] = await manager.query(
            `INSERT INTO journal_entry_lines (journal_entry_id, account_id, debit, credit) VALUES ($1, $2, $3, $4) RETURNING id`,
            [entry.id, account, d, c],
          );
          await manager.query(
            `INSERT INTO journal_entry_line_valuations (journal_entry_line_id, ledger_id, debit, credit) VALUES ($1, $2, $3, $4)`,
            [line.id, ledgerId, d, c],
          );
        }
      });
    };

    it('names each account in the reader’s language', async () => {
      await post(500, 0);
      expect(await runWithLanguage('en', () => charts.expenseBreakdown(organizationId))).toEqual([{ label: 'Advertising', amount: 500 }]);
      expect(await runWithLanguage('es', () => charts.expenseBreakdown(organizationId))).toEqual([{ label: 'Publicidad', amount: 500 }]);
    });

    it('an entry and its reversal are nothing spent, not twice as much', async () => {
      const [budget]: { id: string }[] = await dataSource.query(
        `INSERT INTO budgets (organization_id, name, period, version) VALUES ($1, 'QA', $2, 1) RETURNING id`,
        [organizationId, month],
      );
      await dataSource.query(`INSERT INTO budget_lines (budget_id, account_id, amount, dimensions) VALUES ($1, $2, 1000, '{}')`, [budget.id, accountId]);
      await post(500, 0);
      await post(0, 500);
      await post(120, 0);

      expect((await charts.budgetVsActual(organizationId, 1))[0]).toEqual({ month: `${month}-01`, budgeted: 1_000, actual: 120 });
    });
  });

  describe('invoice status mix', () => {
    it('splits by value, because ten settled invoices and one unpaid million is not health', async () => {
      await invoice(100, isoMonthsAgo(0), InvoiceStatus.PAID);
      await invoice(1_000_000, isoMonthsAgo(0), InvoiceStatus.PENDING);

      const mix = await charts.invoiceStatusMix(organizationId);
      expect(mix[0]).toMatchObject({ status: InvoiceStatus.PENDING, amount: 1_000_000, count: 1 });
      expect(mix[1]).toMatchObject({ status: InvoiceStatus.PAID, amount: 100, count: 1 });
    });
  });

  describe('low stock', () => {
    it('measures against the reorder level the tenant set, not an invented threshold', async () => {
      await product('Tornillos', 4, 10);
      await product('Tuercas', 40, 10);

      const low = await charts.lowStock(organizationId);
      expect(low.map((item) => item.name)).toEqual(['Tornillos']);
    });

    it('reports an item with no reorder level only once it has actually run out', async () => {
      await product('Arandelas', 2, null);
      await product('Clavos', 0, null);

      const low = await charts.lowStock(organizationId);
      expect(low.map((item) => item.name)).toEqual(['Clavos']);
    });
  });

  describe('alerts', () => {
    it('says nothing is wrong when nothing is', async () => {
      expect(await charts.alerts(organizationId)).toEqual([]);
    });

    it('reports money that should already have arrived', async () => {
      // Yesterday for the company: at 01:00 UTC its own day has not turned yet, and what is due on it is not late.
      const yesterday = addDaysIso(await organizationToday(dataSource.manager, organizationId), -1);
      await invoice(7_500, isoMonthsAgo(1), InvoiceStatus.PENDING, yesterday);

      const [alert] = await charts.alerts(organizationId);
      expect(alert).toMatchObject({
        id: 'receivables-overdue',
        severity: 'critical',
        params: { count: 1, amount: 7_500 },
      });
    });

    it('reports a period that ended and was never closed', async () => {
      // A period the company owes: it was keeping its books here before the period began.
      await dataSource.query(`UPDATE organizations SET created_at = now() - interval '1 year' WHERE id = $1`, [organizationId]);
      const ended = new Date();
      ended.setMonth(ended.getMonth() - 1);
      await dataSource.getRepository(AccountingPeriod).save({
        organizationId,
        name: 'Mes pasado',
        startDate: isoMonthsAgo(2) as unknown as Date,
        endDate: ended.toISOString().slice(0, 10) as unknown as Date,
        status: PeriodStatus.OPEN,
      });

      const alerts = await charts.alerts(organizationId);
      expect(alerts.some((alert) => alert.id === 'period-unclosed')).toBe(true);
    });

    // QA U24: a company created this month was told every earlier month of the year was overdue.
    it('does not report the months before the company started keeping its books here', async () => {
      await dataSource.query(`UPDATE organizations SET created_at = now() WHERE id = $1`, [organizationId]);
      const ended = new Date();
      ended.setMonth(ended.getMonth() - 1);
      await dataSource.getRepository(AccountingPeriod).save({
        organizationId,
        name: 'Antes del alta',
        startDate: isoMonthsAgo(2) as unknown as Date,
        endDate: ended.toISOString().slice(0, 10) as unknown as Date,
        status: PeriodStatus.OPEN,
      });

      const alerts = await charts.alerts(organizationId);
      expect(alerts.some((alert) => alert.id === 'period-unclosed')).toBe(false);
    });
  });
});
