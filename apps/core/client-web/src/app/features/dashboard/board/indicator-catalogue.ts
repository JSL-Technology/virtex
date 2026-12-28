/** How a chart may be drawn. The first of an indicator's `types` is how it is drawn until somebody chooses. */
export type ChartType = 'column' | 'bar' | 'line' | 'area' | 'waterfall';

export type FigureId =
  | 'sales-today' | 'pending-invoices' | 'low-stock-items' | 'active-customers'
  | 'ebitda' | 'net-margin' | 'free-cash-flow' | 'debt-to-equity'
  | 'return-on-equity' | 'return-on-assets' | 'current-ratio' | 'quick-ratio' | 'working-capital';

export type ChartId =
  | 'budget-vs-actual' | 'cash-flow' | 'expenses' | 'receivables-ageing' | 'sales-trend' | 'invoice-status' | 'top-products';

export type IndicatorId = FigureId | ChartId | 'financial-ratios' | 'alerts' | 'low-stock';

interface IndicatorShape {
  /** What it is called, in the list of cards that can be added and in its own heading. */
  nameKey: string;
  /** Its size when it is added, in columns and in rows of 50 px. */
  cols: number;
  rows: number;
}

export type Indicator = IndicatorShape &
  ({ kind: 'figure' | 'ratios' | 'alerts' | 'low-stock' } | { kind: 'chart'; types: readonly [ChartType, ...ChartType[]] });

const FIGURE = { kind: 'figure', cols: 1, rows: 3 } as const;

/**
 * Everything the board can show, once each.
 *
 * Four of these were in the list twice — «KPI: EBITDA» and «KPI: EBITDA (API)» — because one copy
 * had shown a made-up figure and the other the real one. A saved board names these ids: renaming
 * one drops it from every board that has it.
 */
export const INDICATORS: Readonly<Record<IndicatorId, Indicator>> = {
  'sales-today': { ...FIGURE, nameKey: 'indicators.figure.sales_today.name' },
  'pending-invoices': { ...FIGURE, nameKey: 'indicators.figure.pending_invoices.name' },
  'low-stock-items': { ...FIGURE, nameKey: 'indicators.figure.low_stock_items.name' },
  'active-customers': { ...FIGURE, nameKey: 'indicators.figure.active_customers.name' },
  ebitda: { ...FIGURE, nameKey: 'indicators.figure.ebitda.name' },
  'net-margin': { ...FIGURE, nameKey: 'indicators.figure.net_margin.name' },
  'free-cash-flow': { ...FIGURE, nameKey: 'indicators.figure.free_cash_flow.name' },
  'debt-to-equity': { ...FIGURE, nameKey: 'indicators.figure.debt_to_equity.name' },
  'return-on-equity': { ...FIGURE, nameKey: 'indicators.figure.return_on_equity.name' },
  'return-on-assets': { ...FIGURE, nameKey: 'indicators.figure.return_on_assets.name' },
  'current-ratio': { ...FIGURE, nameKey: 'indicators.figure.current_ratio.name' },
  'quick-ratio': { ...FIGURE, nameKey: 'indicators.figure.quick_ratio.name' },
  'working-capital': { ...FIGURE, nameKey: 'indicators.figure.working_capital.name' },
  'financial-ratios': { kind: 'ratios', nameKey: 'indicators.ratios.name', cols: 4, rows: 4 },

  'budget-vs-actual': { kind: 'chart', nameKey: 'indicators.chart.budget_vs_actual.name', cols: 2, rows: 8, types: ['column', 'line'] },
  'cash-flow': { kind: 'chart', nameKey: 'indicators.chart.cash_flow.name', cols: 2, rows: 8, types: ['waterfall'] },
  'sales-trend': { kind: 'chart', nameKey: 'indicators.chart.sales_trend.name', cols: 3, rows: 8, types: ['area', 'line', 'column'] },
  expenses: { kind: 'chart', nameKey: 'indicators.chart.expenses.name', cols: 2, rows: 8, types: ['bar', 'column'] },
  'receivables-ageing': { kind: 'chart', nameKey: 'indicators.chart.receivables_ageing.name', cols: 2, rows: 8, types: ['column', 'bar'] },
  'invoice-status': { kind: 'chart', nameKey: 'indicators.chart.invoice_status.name', cols: 2, rows: 8, types: ['bar', 'column'] },
  'top-products': { kind: 'chart', nameKey: 'indicators.chart.top_products.name', cols: 2, rows: 8, types: ['bar', 'column'] },

  alerts: { kind: 'alerts', nameKey: 'indicators.alerts.name', cols: 2, rows: 7 },
  'low-stock': { kind: 'low-stock', nameKey: 'indicators.low_stock.name', cols: 2, rows: 7 },
};

export const INDICATOR_IDS = Object.keys(INDICATORS) as IndicatorId[];

/** The columns of the board. A card is never wider, whatever a saved board says. */
export const BOARD_COLUMNS = 4;

/** A card on the board. */
export interface PlacedIndicator {
  id: IndicatorId;
  x: number;
  y: number;
  cols: number;
  rows: number;
  /** Only when the person chose a way of drawing other than the usual one. */
  chartType?: ChartType;
}

const at = (id: IndicatorId, x: number, y: number, size?: { cols: number; rows: number }): PlacedIndicator => ({
  id, x, y, cols: size?.cols ?? INDICATORS[id].cols, rows: size?.rows ?? INDICATORS[id].rows,
});

/** What the screen shows until the person arranges it, and again after «Restaurar». */
export const DEFAULT_BOARD: readonly PlacedIndicator[] = [
  at('ebitda', 0, 0), at('net-margin', 1, 0), at('free-cash-flow', 2, 0), at('debt-to-equity', 3, 0),
  at('budget-vs-actual', 0, 3), at('cash-flow', 2, 3),
  at('financial-ratios', 0, 11),
  at('alerts', 0, 15), at('receivables-ageing', 2, 15, { cols: 2, rows: 7 }),
];
