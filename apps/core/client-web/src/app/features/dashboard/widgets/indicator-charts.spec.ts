import { INDICATORS, INDICATOR_IDS, type ChartType } from '../board/indicator-catalogue';
import { CHARTS, type ChartReader } from './indicator-charts';

const reader = (type: ChartType = 'column'): ChartReader => ({
  type,
  t: (key, params) => (params ? `${key} ${JSON.stringify(params)}` : key),
  money: (amount) => `$${amount}`,
  short: (amount) => `~${amount}`,
  month: (date) => date.slice(0, 7),
  monthTick: (date) => date.slice(2, 7),
});

const points = (series: unknown) =>
  ((series as { data: (number | { y: number })[] }).data ?? []).map((point) => (typeof point === 'number' ? point : point.y));

describe('the charts of the board', () => {
  it('knows how to draw every chart the catalogue offers', () => {
    expect(Object.keys(CHARTS).sort()).toEqual(INDICATOR_IDS.filter((id) => INDICATORS[id].kind === 'chart').sort());
  });

  it('draws the balance, the three activities and where they leave it', () => {
    // The widget read `operatingIncome` and `costOfGoodsSold`, which nobody sent: five empty bars.
    const drawn = CHARTS['cash-flow'].draw({ openingBalance: 100, operating: 50, investing: -30, financing: 10, endingBalance: 130 }, reader('waterfall'));
    expect(drawn?.table.rows.map((row) => row.values[0])).toEqual([100, 50, -30, 10, 130]);
    const [series] = drawn?.options.series ?? [];
    expect(points(series)).toEqual([100, 50, -30, 10, 130]);
    // An amount written on a violet bar in the ink of the page could not be read.
    expect(series).toMatchObject({ dataLabels: { enabled: true, inside: false } });
    expect((series as { data: { isSum?: boolean }[] }).data.map((point) => !!point.isSum)).toEqual([false, false, false, false, true]);
  });

  it('puts the budget beside what happened, without a sum of the two', () => {
    const drawn = CHARTS['budget-vs-actual'].draw([{ month: '2026-09-01', budgeted: 100, actual: 80 }, { month: '2026-10-01', budgeted: 0, actual: 5 }], reader());
    expect(drawn?.table).toEqual({
      categoryLabel: 'indicators.chart.month',
      columns: ['indicators.chart.budget_vs_actual.budgeted', 'indicators.chart.budget_vs_actual.actual'],
      rows: [{ label: '2026-09', values: [100, 80] }, { label: '2026-10', values: [0, 5] }],
    });
    expect(drawn?.options.legend?.enabled).toBe(true);
    // Twelve months share the axis: short there, whole in the table.
    expect((drawn?.options.xAxis as { categories: string[] }).categories).toEqual(['26-09', '26-10']);
  });

  it('says there is nothing to draw instead of drawing zeros', () => {
    expect(CHARTS['budget-vs-actual'].draw([{ month: '2026-10-01', budgeted: 0, actual: 5 }], reader())).toBeNull();
    expect(CHARTS['sales-trend'].draw([{ month: '2026-10-01', amount: 0 }], reader())).toBeNull();
    expect(CHARTS.expenses.draw([], reader())).toBeNull();
    expect(CHARTS['receivables-ageing'].draw([{ from: null, to: null, amount: 0 }], reader())).toBeNull();
    expect(CHARTS['cash-flow'].draw({ openingBalance: 0, operating: 0, investing: 0, financing: 0, endingBalance: 0 }, reader())).toBeNull();
  });

  it('names each rung of the debt from the limits the server sends, and invents no percentages', () => {
    const drawn = CHARTS['receivables-ageing'].draw(
      [{ from: null, to: null, amount: 10 }, { from: 1, to: 30, amount: 20 }, { from: 91, to: null, amount: 5 }], reader());
    expect(drawn?.table.rows.map((row) => row.label)).toEqual([
      'indicators.chart.receivables_ageing.not_due',
      'indicators.chart.receivables_ageing.between {"from":1,"to":30}',
      'indicators.chart.receivables_ageing.over {"days":90}',
    ]);
    expect(points(drawn?.options.series?.[0])).toEqual([10, 20, 5]);
  });

  it('calls what was billed for a product an amount, not units', () => {
    const drawn = CHARTS['top-products'].draw([{ label: 'Cemento', amount: 900 }], reader('bar'));
    expect(drawn?.table.columns).toEqual(['indicators.chart.top_products.billed']);
    expect(JSON.stringify(drawn?.options)).not.toContain('units');
  });

  it('gives each state its own colour whatever its place in the list', () => {
    const colors = (statuses: string[]) => {
      const drawn = CHARTS['invoice-status'].draw(statuses.map((status) => ({ status, count: 1, amount: 1 })), reader('bar'));
      const data = (drawn?.options.series?.[0] as unknown as { data: { color: string }[] }).data;
      return Object.fromEntries(statuses.map((status, at) => [status, data[at].color]));
    };
    expect(colors(['Paid', 'Pending', 'Void'])).toEqual(expect.objectContaining(colors(['Void', 'Pending', 'Paid'])));
  });

  it('is drawn the way the person chose', () => {
    const drawn = CHARTS['sales-trend'].draw([{ month: '2026-10-01', amount: 7 }], reader('line'));
    expect(drawn?.options.chart?.type).toBe('line');
    expect(drawn?.options.series?.[0]).toMatchObject({ type: 'line' });
  });
});
