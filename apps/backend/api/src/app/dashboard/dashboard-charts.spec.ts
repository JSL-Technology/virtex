import { Customer } from '../customers/entities/customer.entity';
import { Invoice, InvoiceStatus } from '../invoices/entities/invoice.entity';
import { Product, ProductKind, ProductStatus } from '../inventory/entities/product.entity';
import {
  AccountingPeriod,
  PeriodStatus,
} from '../accounting/entities/accounting-period.entity';
import { DashboardChartsService } from './dashboard-charts.service';
import { organizationToday } from '../organizations/contracts/fiscal-today.contract';
import { addMonthsIso, previousDay } from '../common/dates';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';

/**
 * The dashboard's charts.
 *
 * Every series on this page was a literal in the browser bundle: the same seven months of sales,
 * the same five expense categories and the same six low-stock products for every customer of the
 * product. These tests are about the property that replaced it — the numbers come from the
 * tenant's own tables, and a tenant that has not traded sees nothing rather than somebody else's
 * trade.
 */
describeWithDb('dashboard charts', () => {
  jest.setTimeout(120_000);

  let db: AppRoleHarness;
  let charts: DashboardChartsService;

  let organizationId: string;

  /** Today on the company's calendar, as the alerts judge it (F-45). */

  let today: string;
  let customerId: string;

  beforeAll(async () => {
    db = await openAppRoleHarness();
    charts = new DashboardChartsService(db.uow);
  });

  afterAll(async () => {
    await db?.close();
  });

  // One company per test, deleted after it: none was ever deleted, and every run left them behind (F-31).
  afterEach(() => deleteTestOrganizations(db?.admin, organizationId));

  beforeEach(async () => {
    organizationId = await createTestOrganization(db.admin, 'DC');
    today = await organizationToday(db.admin.manager, organizationId);

    const customer = await db.admin.getRepository(Customer).save(
      db.uow.getRepository(Customer).create({
        organizationId,
        companyName: 'Distribuidora Nacional',
        email: `cliente-${Math.random().toString(36).slice(2, 8)}@ejemplo.do`,
      }),
    );
    customerId = customer.id;
  });

  /** The 15th of the month `months` before the company's current one. */
  const isoMonthsAgo = (months: number): string => `${addMonthsIso(today, -months).slice(0, 7)}-15`;

  const invoice = (
    total: number,
    issueDate: string,
    status: InvoiceStatus = InvoiceStatus.PENDING,
    dueDate = issueDate,
  ) =>
    db.admin.getRepository(Invoice).save(
      db.uow.getRepository(Invoice).create({
        organizationId,
        customerId,
        customerName: 'Distribuidora Nacional',
        invoiceNumber: `F-${Math.random().toString(36).slice(2, 8)}`,
        issueDate,
        dueDate,
        status,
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
    db.admin.getRepository(Product).save(
      db.uow.getRepository(Product).create({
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
    it('reports the tenant’s own revenue, month by month', () =>
      db.asTenant(organizationId, async () => {
        await invoice(10_000, isoMonthsAgo(1));
        await invoice(5_000, isoMonthsAgo(1));
        await invoice(3_000, isoMonthsAgo(0));

        const trend = await charts.salesTrend(organizationId, 12);
        expect(trend).toHaveLength(12);
        expect(trend.at(-2)?.amount).toBe(15_000);
        expect(trend.at(-1)?.amount).toBe(3_000);
      }));

    it('gives a month with no trade a zero, not a gap', () =>
      db.asTenant(organizationId, async () => {
        await invoice(1_000, isoMonthsAgo(2));

        // Highcharts draws a straight line across missing months, which reads as a gentle decline
        // where the truth is two months of nothing.
        const trend = await charts.salesTrend(organizationId, 12);
        expect(trend.at(-2)?.amount).toBe(0);
        expect(trend.at(-1)?.amount).toBe(0);
      }));

    it('leaves drafts out and lets a credit note subtract', () =>
      db.asTenant(organizationId, async () => {
        await invoice(9_000, isoMonthsAgo(0), InvoiceStatus.DRAFT);
        await invoice(4_000, isoMonthsAgo(0));
        await invoice(1_000, isoMonthsAgo(0), InvoiceStatus.CREDIT_NOTE);

        const trend = await charts.salesTrend(organizationId, 12);
        expect(trend.at(-1)?.amount).toBe(3_000);
      }));

    it('shows a new tenant nothing rather than somebody else’s seven months', () =>
      db.asTenant(organizationId, async () => {
        const trend = await charts.salesTrend(organizationId, 12);
        expect(trend.every((point) => point.amount === 0)).toBe(true);
      }));
  });

  describe('invoice status mix', () => {
    it('splits by value, because ten settled invoices and one unpaid million is not health', () =>
      db.asTenant(organizationId, async () => {
        await invoice(100, isoMonthsAgo(0), InvoiceStatus.PAID);
        await invoice(1_000_000, isoMonthsAgo(0), InvoiceStatus.PENDING);

        const mix = await charts.invoiceStatusMix(organizationId);
        expect(mix[0]).toMatchObject({ status: InvoiceStatus.PENDING, amount: 1_000_000, count: 1 });
        expect(mix[1]).toMatchObject({ status: InvoiceStatus.PAID, amount: 100, count: 1 });
      }));
  });

  describe('low stock', () => {
    it('measures against the reorder level the tenant set, not an invented threshold', () =>
      db.asTenant(organizationId, async () => {
        await product('Tornillos', 4, 10);
        await product('Tuercas', 40, 10);

        const low = await charts.lowStock(organizationId);
        expect(low.map((item) => item.name)).toEqual(['Tornillos']);
      }));

    it('reports an item with no reorder level only once it has actually run out', () =>
      db.asTenant(organizationId, async () => {
        await product('Arandelas', 2, null);
        await product('Clavos', 0, null);

        const low = await charts.lowStock(organizationId);
        expect(low.map((item) => item.name)).toEqual(['Clavos']);
      }));
  });

  describe('alerts', () => {
    it('says nothing is wrong when nothing is', () =>
      db.asTenant(organizationId, async () => {
        expect(await charts.alerts(organizationId)).toEqual([]);
      }));

    it('reports money that should already have arrived', () =>
      db.asTenant(organizationId, async () => {
        await invoice(7_500, isoMonthsAgo(1), InvoiceStatus.PENDING, previousDay(today));

        const [alert] = await charts.alerts(organizationId);
        expect(alert).toMatchObject({
          id: 'receivables-overdue',
          severity: 'critical',
          messageKey: 'dashboard.alerts.receivables_overdue',
        });
        expect(alert.params['amount']).toBe(7_500);
      }));

    it('reports a period that ended and was never closed', () =>
      db.asTenant(organizationId, async () => {
        // A period the company owes: it was keeping its books here before the period began.
        await db.admin.query(`UPDATE organizations SET books_opened_on = books_opened_on - 365 WHERE id = $1`, [organizationId]);
        const ended = addMonthsIso(today, -1);
        await db.admin.getRepository(AccountingPeriod).save({
          organizationId,
          name: 'Mes pasado',
          startDate: isoMonthsAgo(2) as unknown as Date,
          endDate: ended as unknown as Date,
          status: PeriodStatus.OPEN,
        });

        const alerts = await charts.alerts(organizationId);
        expect(alerts.some((alert) => alert.id === 'period-unclosed')).toBe(true);
      }));

    // QA U24: a company created this month was told every earlier month of the year was overdue.
    it('does not report the months before the company started keeping its books here', () =>
      db.asTenant(organizationId, async () => {
        // The books opened today, on the company's calendar: the months before are not its to close.
        await db.admin.query(`UPDATE organizations SET books_opened_on = (now() AT TIME ZONE timezone)::date WHERE id = $1`, [organizationId]);
        const ended = addMonthsIso(today, -1);
        await db.admin.getRepository(AccountingPeriod).save({
          organizationId,
          name: 'Antes del alta',
          startDate: isoMonthsAgo(2) as unknown as Date,
          endDate: ended as unknown as Date,
          status: PeriodStatus.OPEN,
        });

        const alerts = await charts.alerts(organizationId);
        expect(alerts.some((alert) => alert.id === 'period-unclosed')).toBe(false);
      }));

    // L-9c: the first day was `created_at::date`, the server's. A company created at 21:00 in Santo
    // Domingo on 30 September 2025 was created on 1 October there, and September was not its to close.
    it('reports the month in whose last day the company opened its books, on its own calendar', () =>
      db.asTenant(organizationId, async () => {
        await db.admin.query(
          `UPDATE organizations SET books_opened_on = ('2025-10-01 01:00:00+00'::timestamptz AT TIME ZONE timezone)::date WHERE id = $1`,
          [organizationId],
        );
        await db.admin.getRepository(AccountingPeriod).save({
          organizationId,
          name: 'Septiembre 2025',
          startDate: '2025-09-01' as unknown as Date,
          endDate: '2025-09-30' as unknown as Date,
          status: PeriodStatus.OPEN,
        });

        const alerts = await charts.alerts(organizationId);
        expect(alerts.some((alert) => alert.id === 'period-unclosed')).toBe(true);
      }));
  });

  describe('summary', () => {
    // «Today» is the company's day by the one rule that answers it. The query read
    // `organizations.timezone` itself, which held `'UTC'` for a company that never chose a zone, and
    // took the UTC day. Only the application's clock is moved (to 22:00 of 14 June 2020 in Santo
    // Domingo, already the 15th in UTC); the server's stays today's, which the query also used to read.
    it("counts today's sales on the company's own day, not the server's", async () => {
      await db.asTenant(organizationId, () => invoice(2_500, '2020-06-14'));
      jest.useFakeTimers({
        now: new Date('2020-06-15T02:00:00Z'),
        doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'hrtime', 'performance'],
      });
      try {
        const summary = await db.asTenant(organizationId, () => charts.summary(organizationId));
        expect(summary.salesToday).toBe(2_500);
      } finally {
        jest.useRealTimers();
      }
    });
  });
});
