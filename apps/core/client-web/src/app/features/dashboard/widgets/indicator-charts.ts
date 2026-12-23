import type * as Highcharts from 'highcharts';
import type {
  BreakdownSlice, BudgetVsActualPoint, CashFlowWaterfall, InvoiceStatusSlice, ReceivablesAgeingRung, TrendPoint,
} from '@virtex/shared/types';
import { invoiceStatusKey } from '../../../core/services/invoice-status';
import { baseChartOptions, categoricalPalette, semanticColors, severityScale, tokenAlpha } from '../../../core/utils/chart-theme';
import type { ChartContent } from '../../../shared/components/chart';
import type { ChartId, ChartType } from '../board/indicator-catalogue';

/** What the server sends for each chart. */
export interface ChartData {
  'budget-vs-actual': BudgetVsActualPoint[];
  'cash-flow': CashFlowWaterfall;
  'sales-trend': TrendPoint[];
  expenses: BreakdownSlice[];
  'receivables-ageing': ReceivablesAgeingRung[];
  'invoice-status': InvoiceStatusSlice[];
  'top-products': BreakdownSlice[];
}

/** What a chart needs from the reader: their language, their currency, how they chose to see it. */
export interface ChartReader {
  type: ChartType;
  t(key: string, params?: Record<string, unknown>): string;
  /** In the books' currency, whole. */
  money(amount: number): string;
  /** Short, for an axis or on top of a bar: «1.2 M». */
  short(amount: number): string;
  month(date: string): string;
  /** The month where twelve of them share an axis: «ene 26». */
  monthTick(date: string): string;
}

interface Column {
  name: string;
  color: string;
  values: number[];
  /** One colour per point, where the point is what the colour tells: the state, the age of the debt. */
  colors?: string[];
}

/**
 * Categories against amounts, which is what every chart of the board is.
 *
 * Colour follows a rule: one series is drawn in one hue, since the bars are told apart by their
 * names on the axis; a colour per bar is kept for when it says something — paid or overdue.
 */
function amounts(reader: ChartReader, categoryLabel: string, categories: string[], columns: Column[], ticks = categories): ChartContent {
  const base = baseChartOptions();
  const { type } = reader;
  const sided = type === 'bar';
  // With one amount per bar and few bars, the amount is written on it and nobody has to hover.
  const labelled = columns.length === 1 && categories.length <= 8 && (type === 'bar' || type === 'column');
  return {
    table: { categoryLabel, columns: columns.map((column) => column.name), rows: categories.map((label, at) => ({ label, values: columns.map((column) => column.values[at]) })) },
    options: {
      ...base,
      chart: { ...base.chart, type },
      legend: { ...base.legend, enabled: columns.length > 1 },
      xAxis: {
        ...(base.xAxis as Highcharts.XAxisOptions),
        categories: ticks,
        crosshair: !sided,
        // Two lines rather than a slope: names set at an angle are read with the head tilted.
        labels: {
          ...(base.xAxis as Highcharts.XAxisOptions).labels,
          autoRotation: undefined,
          // The year of every month under it, and not only of those that did not fit in one line.
          ...(ticks === categories ? {} : { formatter: ({ value }) => String(value).replace(/\s(?=\S+$)/, '<br>') }),
        },
      },
      yAxis: {
        ...(base.yAxis as Highcharts.YAxisOptions),
        title: { text: undefined },
        labels: { ...(base.yAxis as Highcharts.YAxisOptions).labels, formatter: ({ value }) => reader.short(Number(value)) },
      },
      tooltip: { ...base.tooltip, ...amountTooltip(reader), shared: columns.length > 1 },
      plotOptions: {
        ...base.plotOptions,
        column: { borderWidth: 0, borderRadius: 4, maxPointWidth: 40, groupPadding: 0.15, pointPadding: 0.05 },
        bar: { borderWidth: 0, borderRadius: 4, maxPointWidth: 28, groupPadding: 0.1, pointPadding: 0.05 },
        area: { lineWidth: 2, marker: { enabled: false } },
        line: { lineWidth: 2, marker: { enabled: categories.length <= 12, radius: 4 } },
      },
      series: columns.map((column) => ({
        type: type as 'column',
        name: column.name,
        color: column.color,
        ...(type === 'area' ? { fillColor: tokenAlpha('--viz-1-rgb', 0.12) } : {}),
        dataLabels: { ...amountLabel(reader), enabled: labelled },
        data: column.colors ? column.values.map((y, at) => ({ y, color: column.colors?.[at] })) : column.values,
      })),
    },
  };
}

function amountTooltip(reader: ChartReader): Highcharts.TooltipOptions {
  return {
    pointFormatter(this: Highcharts.Point) {
      return `<span style="color:${this.color}">●</span> ${this.series.name}: <b>${reader.money(this.y ?? 0)}</b><br/>`;
    },
  };
}

function amountLabel(reader: ChartReader): Highcharts.DataLabelsOptions {
  return {
    formatter(this: Highcharts.Point) {
      return reader.short(this.y ?? 0);
    },
    style: { color: semanticText(), fontSize: '11px', fontWeight: '500', textOutline: 'none' },
  };
}

const semanticText = (): string => (baseChartOptions().legend?.itemHoverStyle?.color as string | undefined) ?? '';
const firstHue = (): string => categoricalPalette()[0] ?? '';
const nothing = (values: number[]): boolean => values.every((value) => value === 0);

/**
 * How each chart is drawn from what the server sent. Null when there is nothing to draw: a company
 * without a budget is told so instead of being shown twelve pairs of empty columns.
 */
export const CHARTS: { readonly [K in ChartId]: { emptyKey: string; captionKey: string; draw(data: ChartData[K], reader: ChartReader): ChartContent | null } } = {
  'budget-vs-actual': {
    captionKey: 'indicators.chart.last_12_months',
    emptyKey: 'indicators.chart.budget_vs_actual.empty',
    draw: (points, reader) =>
      nothing(points.map((point) => point.budgeted))
        ? null
        : amounts(reader, reader.t('indicators.chart.month'), points.map((point) => reader.month(point.month)), [
            { name: reader.t('indicators.chart.budget_vs_actual.budgeted'), color: semanticColors().neutral, values: points.map((point) => point.budgeted) },
            { name: reader.t('indicators.chart.budget_vs_actual.actual'), color: firstHue(), values: points.map((point) => point.actual) },
          ], points.map((point) => reader.monthTick(point.month))),
  },

  'sales-trend': {
    captionKey: 'indicators.chart.last_12_months',
    emptyKey: 'indicators.chart.sales_trend.empty',
    draw: (points, reader) =>
      nothing(points.map((point) => point.amount))
        ? null
        : amounts(reader, reader.t('indicators.chart.month'), points.map((point) => reader.month(point.month)), [
            { name: reader.t('indicators.chart.sales_trend.name'), color: firstHue(), values: points.map((point) => point.amount) },
          ], points.map((point) => reader.monthTick(point.month))),
  },

  expenses: {
    captionKey: 'indicators.chart.expenses.caption',
    emptyKey: 'indicators.chart.expenses.empty',
    draw: (slices, reader) =>
      slices.length === 0
        ? null
        : amounts(reader, reader.t('indicators.chart.expenses.account'), slices.map((slice) => slice.label), [
            { name: reader.t('indicators.chart.expenses.name'), color: firstHue(), values: slices.map((slice) => slice.amount) },
          ]),
  },

  'top-products': {
    captionKey: 'indicators.chart.top_products.caption',
    emptyKey: 'indicators.chart.top_products.empty',
    draw: (slices, reader) =>
      slices.length === 0
        ? null
        : amounts(reader, reader.t('indicators.chart.top_products.product'), slices.map((slice) => slice.label), [
            // What was billed: the axis said «units sold» over amounts of money.
            { name: reader.t('indicators.chart.top_products.billed'), color: firstHue(), values: slices.map((slice) => slice.amount) },
          ]),
  },

  'invoice-status': {
    captionKey: 'indicators.chart.invoice_status.caption',
    emptyKey: 'indicators.chart.invoice_status.empty',
    draw: (slices, reader) =>
      slices.length === 0
        ? null
        : amounts(reader, reader.t('indicators.chart.invoice_status.status'), slices.map((slice) => reader.t(invoiceStatusKey(slice.status))), [
            {
              name: reader.t('indicators.chart.amount'),
              color: firstHue(),
              values: slices.map((slice) => slice.amount),
              colors: slices.map((slice) => statusColor(slice.status)),
            },
          ]),
  },

  'receivables-ageing': {
    captionKey: 'indicators.chart.receivables_ageing.caption',
    emptyKey: 'indicators.chart.receivables_ageing.empty',
    draw: (rungs, reader) =>
      nothing(rungs.map((rung) => rung.amount))
        ? null
        : amounts(reader, reader.t('indicators.chart.receivables_ageing.age'), rungs.map((rung) => rungName(rung, reader)), [
            { name: reader.t('indicators.chart.receivables_ageing.owed'), color: firstHue(), values: rungs.map((rung) => rung.amount), colors: severityScale() },
          ]),
  },

  'cash-flow': {
    captionKey: 'indicators.chart.cash_flow.caption',
    emptyKey: 'indicators.chart.cash_flow.empty',
    draw: (flow, reader) => {
      const steps = [
        { name: reader.t('charts.cashflow.x.opening_balance'), y: flow.openingBalance, total: true },
        { name: reader.t('indicators.chart.cash_flow.operating'), y: flow.operating },
        { name: reader.t('indicators.chart.cash_flow.investing'), y: flow.investing },
        { name: reader.t('indicators.chart.cash_flow.financing'), y: flow.financing },
        { name: reader.t('charts.cashflow.x.ending_balance'), y: flow.endingBalance, total: true },
      ];
      if (nothing(steps.map((step) => step.y))) return null;
      const drawn = amounts(reader, reader.t('indicators.chart.cash_flow.step'), steps.map((step) => step.name), [
        { name: reader.t('indicators.chart.amount'), color: firstHue(), values: steps.map((step) => step.y) },
      ]);
      const { positive, negative } = semanticColors();
      return {
        ...drawn,
        options: {
          ...drawn.options,
          series: [
            {
              type: 'waterfall',
              name: reader.t('indicators.chart.amount'),
              upColor: positive,
              color: negative,
              borderWidth: 0,
              // Beside the bar: on it, black over violet could not be read.
              dataLabels: { ...amountLabel(reader), enabled: true, inside: false },
              // The first bar is the balance the period opened with, not an entry of money; the last
              // is where the three of the middle leave it.
              data: steps.map((step, at) => ({ name: step.name, y: step.y, ...(step.total ? { color: firstHue(), isSum: at === steps.length - 1 } : {}) })),
            },
          ],
        },
      };
    },
  },
};

function rungName(rung: ReceivablesAgeingRung, reader: ChartReader): string {
  if (rung.from === null) return reader.t('indicators.chart.receivables_ageing.not_due');
  if (rung.to === null) return reader.t('indicators.chart.receivables_ageing.over', { days: rung.from - 1 });
  return reader.t('indicators.chart.receivables_ageing.between', { from: rung.from, to: rung.to });
}

/** The colour the lists give each state. */
function statusColor(status: string): string {
  const colors = semanticColors();
  switch (status) {
    case 'Paid': return colors.positive;
    case 'Pending':
    case 'Partially Paid': return colors.warning;
    case 'Void':
    case 'Credit Note': return colors.negative;
    default: return colors.neutral;
  }
}
