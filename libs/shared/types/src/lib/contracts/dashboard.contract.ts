/**
 * The business indicators, as the server computes them and the client draws them.
 *
 * The client kept its own copy of these shapes and they drifted: the cash waterfall was renamed on
 * the server and the chart went on reading `operatingIncome` and `investments`, which no longer
 * existed, so it drew zero cash from operations and an ending balance that did not add up.
 */

/** The four headline figures of the whole company. */
export interface DashboardSummary {
  salesToday: number;
  /** Change against yesterday, as a fraction, or null when yesterday was zero. */
  salesTodayChange: number | null;
  pendingInvoices: number;
  pendingInvoicesAmount: number;
  lowStockProducts: number;
  outOfStockProducts: number;
  activeCustomers: number;
  /** Change against the start of the month, as a fraction. */
  activeCustomersChange: number | null;
}

/**
 * The financial indicators, all of them from one reading of the ledger.
 *
 * There were nine endpoints, and each one read the whole chart, its balances and its movements
 * again. Ratios are fractions (`0.0441` is 4.41 %) and null when there is nothing to divide by: a
 * company with no short-term debt does not have a current ratio of zero.
 */
export interface FinancialKpis {
  /** What the period's figures cover: the fiscal year to date. */
  period: { from: string; to: string };
  ebitda: number;
  netMargin: number | null;
  freeCashFlow: number;
  returnOnEquity: number | null;
  returnOnAssets: number | null;
  /** As of `period.to`. */
  currentRatio: number | null;
  quickRatio: number | null;
  workingCapital: number;
  debtToEquity: number | null;
}
export type FinancialKpiId = Exclude<keyof FinancialKpis, 'period'>;

/** One month of a trend, keyed by its first day: `2026-09-01`. */
export interface TrendPoint {
  month: string;
  amount: number;
}

export interface BreakdownSlice {
  /** The account's or product's own name: data, not a translated label. */
  label: string;
  amount: number;
}

export interface BudgetVsActualPoint {
  month: string;
  budgeted: number;
  actual: number;
}

export interface InvoiceStatusSlice {
  status: string;
  count: number;
  amount: number;
}

export interface LowStockItem {
  id: string;
  name: string;
  sku: string | null;
  stock: number;
  reorderLevel: number | null;
}

export const DASHBOARD_ALERTS = ['receivables-overdue', 'stock-depleted', 'stock-low', 'period-unclosed'] as const;
export type DashboardAlertId = (typeof DASHBOARD_ALERTS)[number];

/**
 * What happened, by its kind. The sentence and the screen that solves it are the client's: it is
 * the one that knows the reader's language and its own addresses.
 */
export interface DashboardAlert {
  id: DashboardAlertId;
  severity: 'critical' | 'warning';
  params: { count?: number; amount?: number; periodEnd?: string };
}

/** One rung of what customers owe, by days overdue: `from: null` is not yet due, `to: null` the open end. */
export interface ReceivablesAgeingRung {
  from: number | null;
  to: number | null;
  amount: number;
}

/**
 * Where the cash started, what moved it and where it ended: the three activities of a cash flow
 * statement, so `openingBalance + operating + investing + financing = endingBalance` exactly.
 */
export interface CashFlowWaterfall {
  openingBalance: number;
  operating: number;
  investing: number;
  financing: number;
  endingBalance: number;
}
