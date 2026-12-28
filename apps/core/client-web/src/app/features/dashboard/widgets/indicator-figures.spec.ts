import type { DashboardSummary, FinancialKpis } from '@virtex/shared/types';
import { resolveRoute } from '../../../core/modules/module-registry';
import { INDICATORS, INDICATOR_IDS, type FigureId } from '../board/indicator-catalogue';
import { ALERT_VIEW } from './alerts-panel.component';
import { FINANCIAL_FIGURES, RATIOS, SUMMARY_FIGURES, financialFigure, type FigureReader } from './indicator-figures';

const reader: FigureReader = {
  t: (key, params) => (params ? `${key} ${JSON.stringify(params)}` : key),
  money: (amount) => `$${amount}`,
  percent: (fraction) => `${(fraction * 100).toFixed(2)}%`,
  number: (value) => String(value),
  day: (date) => date,
};

const kpis: FinancialKpis = {
  period: { from: '2026-01-01', to: '2026-10-11' },
  ebitda: 120_000, netMargin: 0.0441, freeCashFlow: -5_000, returnOnEquity: 0.12, returnOnAssets: 0.05,
  currentRatio: 1.05, quickRatio: 0.8, workingCapital: 9_000, debtToEquity: null,
};

describe('the figures of the board', () => {
  it('knows how to say every figure the catalogue offers', () => {
    const known = [...Object.keys(FINANCIAL_FIGURES), ...Object.keys(SUMMARY_FIGURES)].sort();
    expect(known).toEqual(INDICATOR_IDS.filter((id) => INDICATORS[id].kind === 'figure').sort());
    expect(RATIOS.every((id) => id in FINANCIAL_FIGURES)).toBe(true);
  });

  it('writes a fraction as a percentage, once', () => {
    // The server used to send some already multiplied by a hundred, and the card did it again.
    expect(financialFigure('net-margin', kpis, reader).value).toBe('4.41%');
  });

  it('dates each one instead of comparing it with nothing', () => {
    expect(financialFigure('ebitda', kpis, reader).note).toContain('"from":"2026-01-01","to":"2026-10-11"');
    expect(financialFigure('working-capital', kpis, reader).note).toContain('"date":"2026-10-11"');
    expect(financialFigure('ebitda', kpis, reader).change).toBeUndefined();
  });

  it('has no figure, and says why, when there is nothing to divide by', () => {
    const view = financialFigure('debt-to-equity', kpis, reader);
    expect(view.value).toBeNull();
    expect(view.note).toBe('indicators.figure.not_enough');
  });

  it('points out only what is a fact in any trade', () => {
    expect(financialFigure('quick-ratio', kpis, reader).warningKey).toBe('indicators.figure.short_of_cash');
    // A supermarket lives at 1.05; the old scale painted it red.
    expect(financialFigure('current-ratio', kpis, reader).warningKey).toBeNull();
    expect(financialFigure('working-capital', { ...kpis, workingCapital: -1 }, reader).warningKey).toBe('indicators.figure.short_of_cash');
    expect(financialFigure('quick-ratio', { ...kpis, quickRatio: null }, reader).warningKey).toBeNull();
  });

  it('leads to screens that exist, for the figures and for the alerts (V-34)', () => {
    const summary: DashboardSummary = {
      salesToday: 1, salesTodayChange: null, pendingInvoices: 2, pendingInvoicesAmount: 3, lowStockProducts: 4, outOfStockProducts: 1, activeCustomers: 5, activeCustomersChange: 0.1,
    };
    const routes = [
      ...(Object.keys(SUMMARY_FIGURES) as (keyof typeof SUMMARY_FIGURES & FigureId)[]).flatMap((id) => [...(SUMMARY_FIGURES[id](summary, reader).sources ?? [])]),
      ...Object.values(ALERT_VIEW).flatMap((view) => view.sources),
    ];
    expect(routes.length).toBeGreaterThan(8);
    expect(routes.filter((route) => resolveRoute(route) === null)).toEqual([]);
  });
});
