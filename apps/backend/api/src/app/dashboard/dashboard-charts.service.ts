import { LEDGER_STATUSES_SQL } from '../contracts/accounting/ledger-statuses.contract';
import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { localizedNameIn } from '@virtex/shared/types';
import { AccountType } from '../chart-of-accounts/enums/account-enums';
import { InvoiceStatus } from '../invoices/entities/invoice.entity';
import { roundAmount } from '../common/money';
import { periodCloseDueSql } from '../shared/database/period-close-due';
import { countsAsSaleSql, saleSignSql } from '../shared/database/sales-documents';
import type {
  BreakdownSlice,
  BudgetVsActualPoint,
  DashboardAlert,
  DashboardSummary,
  InvoiceStatusSlice,
  LowStockItem,
  ReceivablesAgeingRung,
  TrendPoint,
} from '@virtex/shared/types';
import { currentLanguage } from '../i18n/request-locale';
import { organizationToday } from '../organizations/contracts/fiscal-today.contract';
import { AGING_BUCKETS } from '../shared/statements/aging-report';
import { HeadlineFiguresService } from './headline-figures.service';
import { LOW_STOCK_SQL } from '../shared/database/stock-level';

/**
 * The dashboard's charts, from the tenant's own ledger and documents.
 *
 * ## What these replace
 *
 * Every series on the dashboard was a literal in the browser bundle. Sales were
 * `[5200, 7500, 6800, 9100, 8800, 12500, 11300]` over `Ene…Jul`; operating expenses were
 * "Nómina y Salarios 45 %, Marketing 25 %…"; the low-stock panel listed a webcam and a mechanical
 * keyboard nobody sells; the alerts panel warned that the margin on "Laptop Pro" had fallen and
 * that "Ejemplo Corp" was in arrears. None of it moved when the tenant traded, and all of it was
 * in Spanish regardless of the reader. A dashboard that shows the same numbers to every customer
 * is not a dashboard; it is a screenshot.
 *
 * The KPI tiles on the same page were already computed from the ledger. These are the rest.
 *
 * Every window ends on the company's own today. They were cut on the database's date, which in
 * Santo Domingo is tomorrow from eight in the evening: on the last night of a month the whole chart
 * had already moved to the next one.
 */
@Injectable()
export class DashboardChartsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly headline: HeadlineFiguresService,
  ) {}

  /**
   * Revenue per month, from issued documents, net of credit notes.
   *
   * Drafts are excluded — they are not revenue — and a credit note subtracts, because a month in
   * which everything was credited back did not earn what it billed. A delivery free of charge, and
   * a note on one, is excluded from every sales figure on this page: nothing was sold (F-07). The
   * whole rule is `countsAsSaleSql`: this series used to add up annulled invoices too.
   */
  async salesTrend(organizationId: string, months = 12): Promise<TrendPoint[]> {
    const today = await this.today(organizationId);
    const rows: { month: string; amount: string }[] = await this.dataSource.query(
      `SELECT to_char(date_trunc('month', i."issueDate"), 'YYYY-MM-DD') AS month,
              COALESCE(SUM(${saleSignSql('i')} * i."total_in_base_currency"), 0) AS amount
         FROM "invoices" i
        WHERE i."organization_id" = $1
          AND ${countsAsSaleSql('i')}
          AND i."issueDate" >= ${WINDOW_START_SQL('$3', '$2')}
        GROUP BY 1
        ORDER BY 1`,
      [organizationId, months - 1, today],
    );

    return fillMonths(rows, months, today);
  }

  /**
   * Where the money went, by expense account, over the same window.
   *
   * By account and not by an invented five-category taxonomy: the chart of accounts is the
   * taxonomy the tenant chose, and it is the one their accountant will reconcile against.
   */
  async expenseBreakdown(organizationId: string, months = 12, limit = 8): Promise<BreakdownSlice[]> {
    const today = await this.today(organizationId);
    const rows: { label: Record<string, string> | string; amount: string }[] = await this.dataSource.query(
      `SELECT a."name" AS label,
              COALESCE(SUM(l."debit" - l."credit"), 0) AS amount
         FROM "journal_entry_lines" l
         JOIN "journal_entries" e ON e."id" = l."journal_entry_id"
         JOIN "accounts" a ON a."id" = l."account_id"
        WHERE e."organization_id" = $1
          AND e."status" IN ${LEDGER_STATUSES_SQL}
          AND a."type" = $3
          AND e."date" >= ${WINDOW_START_SQL('$5', '$2')}
        GROUP BY a."id", a."name"
       HAVING COALESCE(SUM(l."debit" - l."credit"), 0) > 0
        ORDER BY 2 DESC
        LIMIT $4`,
      [organizationId, months - 1, AccountType.EXPENSE, limit, today],
    );

    return rows.map((row) => ({
      // Stored once per language; it was always read in Spanish.
      label: localizedNameIn(row.label, currentLanguage()),
      amount: roundAmount(Number(row.amount)),
    }));
  }

  /** How the receivable book splits by document status — issued, part-paid, settled, annulled. */
  async invoiceStatusMix(organizationId: string): Promise<InvoiceStatusSlice[]> {
    const rows: { status: string; count: string; amount: string }[] = await this.dataSource.query(
      `SELECT i."status" AS status,
              COUNT(*) AS count,
              COALESCE(SUM(i."total_in_base_currency"), 0) AS amount
         FROM "invoices" i
        WHERE i."organization_id" = $1
          AND i."consideration" = 'ONEROUS'
        GROUP BY i."status"
        ORDER BY 3 DESC`,
      [organizationId],
    );

    return rows.map((row) => ({
      status: row.status,
      count: Number(row.count),
      amount: roundAmount(Number(row.amount)),
    }));
  }

  /**
   * How old what customers owe is: not yet due, and the rungs of the ageing report.
   *
   * The chart of this name multiplied one figure by fixed percentages — 45 % current, 25 % up to
   * thirty days… — so every company had the same collection problem. The documents and the rate are
   * those of the receivables figure on the same page, so the rungs add up to it.
   */
  async receivablesAgeing(organizationId: string): Promise<ReceivablesAgeingRung[]> {
    const today = await this.today(organizationId);
    const rows: { rung: string; amount: string }[] = await this.dataSource.query(
      `SELECT ${RUNG_SQL(`($2::date - i."dueDate"::date)`)} AS rung,
              SUM(i."balance" * i."exchange_rate") AS amount
         FROM "invoices" i
        WHERE i."organization_id" = $1
          AND i."status" IN ($3, $4)
        GROUP BY 1`,
      [organizationId, today, InvoiceStatus.PENDING, InvoiceStatus.PARTIALLY_PAID],
    );
    const amounts = new Map(rows.map((row) => [Number(row.rung), roundAmount(Number(row.amount))]));
    return [
      { from: null, to: null, amount: amounts.get(0) ?? 0 },
      ...AGING_BUCKETS.map(({ from, to }, index) => ({ from, to, amount: amounts.get(index + 1) ?? 0 })),
    ];
  }

  /** What sold most, by billed value net of what was credited back, over the window. */
  async topProducts(organizationId: string, months = 12, limit = 5): Promise<BreakdownSlice[]> {
    const today = await this.today(organizationId);
    const rows: { label: string; amount: string }[] = await this.dataSource.query(
      `SELECT COALESCE(p."name", li."description") AS label,
              COALESCE(SUM(${saleSignSql('i')} * li."line_subtotal" * i."exchange_rate"), 0) AS amount
         FROM "invoice_line_item" li
         JOIN "invoices" i ON i."id" = li."invoiceId"
         LEFT JOIN "products" p ON p."id" = li."productId"
        WHERE i."organization_id" = $1
          AND ${countsAsSaleSql('i')}
          AND i."issueDate" >= ${WINDOW_START_SQL('$4', '$2')}
        GROUP BY 1
       HAVING SUM(${saleSignSql('i')} * li."line_subtotal" * i."exchange_rate") > 0
        ORDER BY 2 DESC
        LIMIT $3`,
      [organizationId, months - 1, limit, today],
    );

    return rows.map((row) => ({ label: row.label, amount: roundAmount(Number(row.amount)) }));
  }

  /**
   * The four headline figures, each with the change against the comparable previous period.
   *
   * These were `Ventas de Hoy $1,250.00 +15%`, `Facturas Pendientes 12 −5%`, `Productos Bajos 8`
   * and `Clientes Activos 312 +1.2%` — literals in the bundle, identical for every tenant, with
   * changes measured against nothing.
   */
  async summary(organizationId: string): Promise<DashboardSummary> {
    const [sales, receivables, stock, customers] = await Promise.all([
      this.headline.sales(organizationId),
      this.headline.receivables(organizationId),
      this.headline.stock(organizationId),
      this.headline.customers(organizationId),
    ]);
    return {
      salesToday: sales.today,
      salesTodayChange: sales.change,
      pendingInvoices: receivables.count,
      pendingInvoicesAmount: receivables.amount,
      lowStockProducts: stock.low,
      outOfStockProducts: stock.out,
      activeCustomers: customers.active,
      activeCustomersChange: customers.change,
    };
  }

  /**
   * Budget against actuals, month by month, over the same window.
   *
   * The chart above this was `Presupuesto [100, 110, 105, …]` versus `Real [95, 105, 108, …]` —
   * two invented series for every tenant of the product, including those that keep no budget at
   * all. A tenant with no budget for a month gets a zero there and the widget says so; it does not
   * get somebody else's plan.
   */
  async budgetVsActual(
    organizationId: string,
    months = 12,
  ): Promise<BudgetVsActualPoint[]> {
    const today = await this.today(organizationId);
    const budgeted: { month: string; amount: string }[] = await this.dataSource.query(
      `SELECT b."period" || '-01' AS month, COALESCE(SUM(bl."amount"), 0) AS amount
         FROM "budgets" b
         JOIN "budget_lines" bl ON bl."budget_id" = b."id"
        WHERE b."organization_id" = $1
          AND (b."period" || '-01')::date >= ${WINDOW_START_SQL('$3', '$2')}
        GROUP BY 1
        ORDER BY 1`,
      [organizationId, months - 1, today],
    );

    // Actuals on the very accounts the budget names, so the two sides measure the same thing. A
    // budget for marketing compared against total spend is a comparison of nothing. Each line counts
    // on its account's own side: added up without their sign, an entry and its reversal were twice
    // the amount instead of none.
    const actual: { month: string; amount: string }[] = await this.dataSource.query(
      `SELECT to_char(date_trunc('month', e."date"), 'YYYY-MM-DD') AS month,
              COALESCE(SUM(CASE WHEN a."type" IN ($4, $5) THEN l."debit" - l."credit" ELSE l."credit" - l."debit" END), 0) AS amount
         FROM "journal_entry_lines" l
         JOIN "journal_entries" e ON e."id" = l."journal_entry_id"
         JOIN "accounts" a ON a."id" = l."account_id"
        WHERE e."organization_id" = $1
          AND e."status" IN ${LEDGER_STATUSES_SQL}
          AND e."date" >= ${WINDOW_START_SQL('$3', '$2')}
          AND l."account_id" IN (
            SELECT DISTINCT bl."account_id"
              FROM "budget_lines" bl
              JOIN "budgets" b ON b."id" = bl."budget_id"
             WHERE b."organization_id" = $1
          )
        GROUP BY 1
        ORDER BY 1`,
      [organizationId, months - 1, today, AccountType.EXPENSE, AccountType.ASSET],
    );

    const budgetByMonth = new Map(budgeted.map((row) => [row.month, roundAmount(Number(row.amount))]));
    const actualByMonth = new Map(actual.map((row) => [row.month, roundAmount(Number(row.amount))]));

    return fillMonths([], months, today).map((point) => ({
      month: point.month,
      budgeted: budgetByMonth.get(point.month) ?? 0,
      actual: actualByMonth.get(point.month) ?? 0,
    }));
  }

  /**
   * What is running out, against the reorder level the tenant set.
   *
   * A product with no reorder level is only reported when it has actually run out: guessing a
   * threshold would fill the panel with items nobody is worried about.
   */
  async lowStock(organizationId: string, limit = 10): Promise<LowStockItem[]> {
    const rows: {
      id: string;
      name: string;
      sku: string | null;
      stock: string;
      reorder_level: string | null;
    }[] = await this.dataSource.query(
      `SELECT p."id", p."name", p."sku", p."stock", p."reorder_level"
         FROM "products" p
        WHERE p."organization_id" = $1 AND ${LOW_STOCK_SQL('p')}
        ORDER BY p."stock" ASC, p."name" ASC
        LIMIT $2`,
      [organizationId, limit],
    );

    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      sku: row.sku,
      stock: Number(row.stock),
      reorderLevel: row.reorder_level === null ? null : Number(row.reorder_level),
    }));
  }

  /**
   * What needs attention, derived rather than authored.
   *
   * Three facts the tenant's own data can state: money that should already have arrived, stock
   * that has run out, and a period that is still open after it ended. The panel this replaces
   * announced that the margin on "Laptop Pro" had fallen 15 % — to every customer, for ever.
   */
  async alerts(organizationId: string): Promise<DashboardAlert[]> {
    const alerts: DashboardAlert[] = [];
    const today = await this.today(organizationId);

    const [overdue]: { count: string; amount: string }[] = await this.dataSource.query(
      `SELECT COUNT(*) AS count, COALESCE(SUM(i."balance" * i."exchange_rate"), 0) AS amount
         FROM "invoices" i
        WHERE i."organization_id" = $1
          AND i."status" IN ($2, $3)
          AND i."dueDate" < $4::date`,
      [organizationId, InvoiceStatus.PENDING, InvoiceStatus.PARTIALLY_PAID, today],
    );
    if (Number(overdue?.count ?? 0) > 0) {
      alerts.push({
        id: 'receivables-overdue',
        severity: 'critical',
        params: { count: Number(overdue.count), amount: roundAmount(Number(overdue.amount)) },
      });
    }

    const stock = await this.headline.stock(organizationId);
    if (stock.out > 0) {
      alerts.push({
        id: 'stock-depleted',
        severity: 'critical',
        params: { count: stock.out },
      });
    } else if (stock.low > 0) {
      alerts.push({
        id: 'stock-low',
        severity: 'warning',
        params: { count: stock.low },
      });
    }

    const [stalePeriod]: { ends: string }[] = await this.dataSource.query(
      `SELECT to_char(p."end_date", 'YYYY-MM-DD') AS ends
         FROM "accounting_periods" p
        WHERE p."organization_id" = $1
          AND p."status" = 'OPEN'
          AND p."end_date" < $2::date
          AND ${periodCloseDueSql('p', '$1')}
        ORDER BY p."end_date" ASC
        LIMIT 1`,
      [organizationId, today],
    );
    if (stalePeriod) {
      alerts.push({
        id: 'period-unclosed',
        severity: 'warning',
        params: { periodEnd: stalePeriod.ends },
      });
    }

    return alerts;
  }

  private today(organizationId: string): Promise<string> {
    return organizationToday(this.dataSource.manager, organizationId);
  }
}

/** The first day of a window of whole months that ends on the month of `today`. */
const WINDOW_START_SQL = (today: string, monthsBack: string): string =>
  `date_trunc('month', ${today}::date) - (${monthsBack} || ' months')::interval`;

/** Which rung of the ageing ladder a number of days overdue falls in; 0 while it is not yet due. */
const RUNG_SQL = (days: string): string =>
  `CASE ${AGING_BUCKETS.map((bucket, index) => `WHEN ${days} >= ${bucket.from}${bucket.to === null ? '' : ` AND ${days} <= ${bucket.to}`} THEN ${index + 1}`).join(' ')} ELSE 0 END`;

/**
 * A month with no trade is a zero, not a gap.
 *
 * Highcharts draws a line straight from May to August if June and July are missing, which reads
 * as a gentle decline where the truth is two months of nothing.
 */
function fillMonths(rows: { month: string; amount: string }[], months: number, today: string): TrendPoint[] {
  const byMonth = new Map(rows.map((row) => [row.month, roundAmount(Number(row.amount))]));
  const [year, month] = today.split('-').map(Number);
  return Array.from({ length: months }, (_, index) => {
    const key = new Date(Date.UTC(year, month - months + index, 1)).toISOString().slice(0, 10);
    return { month: key, amount: byMonth.get(key) ?? 0 };
  });
}
