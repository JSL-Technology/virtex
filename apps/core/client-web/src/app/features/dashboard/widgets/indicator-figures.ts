import type { DashboardSummary, FinancialKpiId, FinancialKpis } from '@virtex/shared/types';
import type { FigureId } from '../board/indicator-catalogue';

/** What a figure needs from the reader. */
export interface FigureReader {
  t(key: string, params?: Record<string, unknown>): string;
  money(amount: number): string;
  percent(fraction: number): string;
  number(value: number, digits?: string): string;
  day(date: string): string;
}

/** A figure ready for `vx-figure`. */
export interface FigureView {
  value: string | null;
  note?: string | null;
  change?: number | null;
  changeKey?: string;
  descriptionKey?: string;
  warningKey?: string | null;
  /** The screens that explain it, the most precise first. */
  sources?: readonly string[];
}

/** The four that come with the summary, and the screens they are counted from. */
export const SUMMARY_FIGURES = {
  'sales-today': (s, r) => ({ value: r.money(s.salesToday), change: s.salesTodayChange, changeKey: 'overview.figures.than_yesterday', sources: ['/invoices'] }),
  'pending-invoices': (s, r) => ({
    value: r.money(s.pendingInvoicesAmount),
    note: r.t('overview.figures.open_invoices', { count: s.pendingInvoices }),
    sources: ['/reports/aging/receivables', '/invoices'],
  }),
  'low-stock-items': (s, r) => ({
    value: r.number(s.lowStockProducts, '1.0-0'),
    note: s.outOfStockProducts ? r.t('overview.figures.out_of_stock', { count: s.outOfStockProducts }) : null,
    sources: ['/inventory/stock?level=low', '/inventory/products'],
  }),
  'active-customers': (s, r) => ({
    value: r.number(s.activeCustomers, '1.0-0'),
    change: s.activeCustomersChange,
    changeKey: 'overview.figures.than_month_start',
    sources: ['/contacts/customers'],
  }),
} satisfies Partial<Record<FigureId, (summary: DashboardSummary, reader: FigureReader) => FigureView>>;

interface FinancialFigure {
  kpi: FinancialKpiId;
  as: 'money' | 'percent' | 'ratio';
  /** Of the whole period, or as it stands on its last day. */
  covers: 'period' | 'day';
  descriptionKey: string;
  /** Below this it is a fact about the business, whatever the trade: it owes at once more than it has at hand. */
  floor?: { under: number; warningKey: string };
}

const SHORT_OF_CASH = { under: 1, warningKey: 'indicators.figure.short_of_cash' };

export const FINANCIAL_FIGURES = {
  ebitda: { kpi: 'ebitda', as: 'money', covers: 'period', descriptionKey: 'indicators.figure.ebitda.about' },
  'net-margin': { kpi: 'netMargin', as: 'percent', covers: 'period', descriptionKey: 'indicators.figure.net_margin.about' },
  'free-cash-flow': { kpi: 'freeCashFlow', as: 'money', covers: 'period', descriptionKey: 'indicators.figure.free_cash_flow.about' },
  'debt-to-equity': { kpi: 'debtToEquity', as: 'ratio', covers: 'day', descriptionKey: 'indicators.figure.debt_to_equity.about' },
  'return-on-equity': { kpi: 'returnOnEquity', as: 'percent', covers: 'period', descriptionKey: 'indicators.figure.return_on_equity.about' },
  'return-on-assets': { kpi: 'returnOnAssets', as: 'percent', covers: 'period', descriptionKey: 'indicators.figure.return_on_assets.about' },
  'current-ratio': { kpi: 'currentRatio', as: 'ratio', covers: 'day', descriptionKey: 'indicators.figure.current_ratio.about', floor: SHORT_OF_CASH },
  'quick-ratio': { kpi: 'quickRatio', as: 'ratio', covers: 'day', descriptionKey: 'indicators.figure.quick_ratio.about', floor: SHORT_OF_CASH },
  'working-capital': { kpi: 'workingCapital', as: 'money', covers: 'day', descriptionKey: 'indicators.figure.working_capital.about', floor: { ...SHORT_OF_CASH, under: 0 } },
} satisfies Partial<Record<FigureId, FinancialFigure>>;

export type FinancialFigureId = keyof typeof FINANCIAL_FIGURES;

/** The strip of ratios: the ones a lender asks for, side by side. */
export const RATIOS: readonly FinancialFigureId[] = ['return-on-equity', 'return-on-assets', 'current-ratio', 'quick-ratio', 'working-capital'];

/**
 * A financial indicator, with what it covers written under it.
 *
 * Under each said «vs presupuesto» or «vs año anterior» with nothing being compared; and the colours
 * were a scale — a current ratio is «good» from 1.5 — that a supermarket fails in its best year. The
 * figure is dated, and only what is a fact in any trade is pointed out.
 */
export function financialFigure(id: FinancialFigureId, kpis: FinancialKpis, reader: FigureReader): FigureView {
  const figure: FinancialFigure = FINANCIAL_FIGURES[id];
  const value = kpis[figure.kpi];
  const shown = value === null ? null : figure.as === 'money' ? reader.money(value) : figure.as === 'percent' ? reader.percent(value) : reader.number(value, '1.2-2');
  const { from, to } = kpis.period;
  return {
    value: shown,
    note:
      value === null
        ? reader.t('indicators.figure.not_enough')
        : figure.covers === 'period'
          ? reader.t('indicators.figure.period', { from: reader.day(from), to: reader.day(to) })
          : reader.t('indicators.figure.as_of', { date: reader.day(to) }),
    descriptionKey: figure.descriptionKey,
    warningKey: value !== null && figure.floor && value < figure.floor.under ? figure.floor.warningKey : null,
  };
}

export function isFinancial(id: FigureId): id is FinancialFigureId {
  return Object.hasOwn(FINANCIAL_FIGURES, id);
}
