import type * as Highcharts from 'highcharts';

/** The figures of a chart, for its table and its file: what the plot draws, unrounded and by name. */
export interface ChartTable {
  /** What the first column is: the month, the account, the status. */
  categoryLabel: string;
  /** One column per series. */
  columns: readonly string[];
  rows: readonly { label: string; values: readonly (number | null)[] }[];
}

export interface ChartContent {
  options: Highcharts.Options;
  table: ChartTable;
}
