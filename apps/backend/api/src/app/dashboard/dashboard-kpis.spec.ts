import type { FinancialKpis } from '@virtex/shared/types';
import { DashboardService } from './dashboard.service';
import { AccountRole } from '../contracts/accounting/account-role.contract';

/**
 * IA-B01 / IA-B04 (audit 2026-11-07): the "EBITDA" tile showed the net income, and every income
 * statement KPI added up balances since the tenant was created. Operating EBITDA is the operating
 * result plus depreciation, over the fiscal year to date.
 */
describe('dashboard KPIs', () => {
  // The chart's enums are the accounting module's; their values are spelled out here instead.
  const account = (id: string, type: string, category: string, systemRole: AccountRole | null = null) => ({
    id,
    type,
    category,
    systemRole,
  });
  const accounts = [
    account('sales', 'REVENUE', 'OPERATING_REVENUE'),
    account('interest-income', 'REVENUE', 'NON_OPERATING_REVENUE'),
    account('cogs', 'EXPENSE', 'COST_OF_GOODS_SOLD'),
    account('salaries', 'EXPENSE', 'OPERATING_EXPENSE'),
    account('depreciation', 'EXPENSE', 'OPERATING_EXPENSE', AccountRole.DEPRECIATION_EXPENSE),
    account('interest', 'EXPENSE', 'NON_OPERATING_EXPENSE'),
    account('income-tax', 'EXPENSE', 'NON_OPERATING_EXPENSE'),
    account('bank', 'ASSET', 'CURRENT_ASSET'),
    account('payables', 'LIABILITY', 'CURRENT_LIABILITY'),
  ];
  // Fiscal-year-to-date movements (debit − credit): revenue negative, expenses positive.
  const ytd = new Map<string, number>([
    ['sales', -100_000],
    ['interest-income', -1_000],
    ['cogs', 40_000],
    ['salaries', 20_000],
    ['depreciation', 5_000],
    ['interest', 3_000],
    ['income-tax', 9_000],
  ]);
  // Balances since inception, which the income statement KPIs must NOT read.
  const lifetime = new Map<string, number>([...ytd].map(([id, v]) => [id, v * 7]));
  lifetime.set('bank', 50_000);
  lifetime.set('payables', -20_000);

  const movements = jest.fn(async () => [...ytd].map(([accountId, net]) => ({ accountId, debit: Math.max(net, 0), credit: Math.max(-net, 0) })));
  // The three statements the service asks for, told apart by what they read.
  const query = jest.fn(async (sql: string) => {
    if (sql.includes('fiscal_years')) return [{ start: '2026-01-01' }];
    if (sql.includes('"products"')) return [{ value: '10000' }];
    return [{ fcf: '12345.67' }];
  });
  const dataSource = {
    getRepository: () => ({ findOneBy: async () => ({ id: 'ledger-1', isDefault: true }) }),
    manager: { findOne: async () => ({ id: 'org-1', country: 'DO', timezone: 'America/Santo_Domingo' }) },
    query,
  };
  const chart = { findAllForOrg: jest.fn(async () => accounts) };
  const balancesAsOf = jest.fn(async () => lifetime);
  const stored = new Map<string, unknown>();
  const cache = { get: async (key: string) => stored.get(key), set: async (key: string, value: unknown) => void stored.set(key, value) };
  const service = new DashboardService(
    chart as never,
    cache as never,
    dataSource as never,
    {} as never,
    {} as never,
    { balancesAsOf, movements } as never,
  );

  let kpis: FinancialKpis;
  beforeEach(async () => {
    stored.clear();
    jest.clearAllMocks();
    kpis = await service.getFinancialKpis('org-1');
  });

  it('EBITDA is the operating result plus depreciation, not the net income', () => {
    // Operating: 100.000 − 40.000 − 20.000 − 5.000 = 35.000; + depreciation 5.000 = 40.000. The net
    // income (100.000 + 1.000 − 77.000 = 24.000) is something else entirely.
    expect(kpis.ebitda).toBe(40_000);
  });

  it('reads the income statement for the fiscal year to date, without the closing entries', () => {
    expect(kpis.period.from).toBe('2026-01-01');
    expect(movements).toHaveBeenCalledWith(expect.objectContaining({ from: '2026-01-01', excludeClosingEntries: true }));
  });

  it('the net margin uses the same period (24.000 / 101.000), as a fraction', () => {
    expect(kpis.netMargin).toBeCloseTo(0.2376, 4);
  });

  it('answers the nine from ONE reading of the ledger', async () => {
    // Nine endpoints read the chart, its balances and its movements nine times to open one screen.
    expect(chart.findAllForOrg).toHaveBeenCalledTimes(1);
    expect(balancesAsOf).toHaveBeenCalledTimes(1);
    expect(movements).toHaveBeenCalledTimes(1);

    await service.getFinancialKpis('org-1');
    expect(chart.findAllForOrg).toHaveBeenCalledTimes(1);
  });

  it('measures the free cash flow over the same period as the figures beside it', () => {
    expect(kpis.freeCashFlow).toBe(12_345.67);
    const [, params] = query.mock.calls.find(([sql]) => sql.includes('financing')) as unknown as [string, unknown[]];
    expect(params.slice(2)).toEqual([kpis.period.from, kpis.period.to]);
  });

  it('takes the stock out of the quick ratio and leaves it in the current one', () => {
    expect(kpis.currentRatio).toBe(2.5); // 50.000 / 20.000
    expect(kpis.quickRatio).toBe(2); // (50.000 − 10.000) / 20.000
  });

  it('a ratio with nothing to divide by is null, not a liquidity of zero', async () => {
    stored.clear();
    lifetime.set('payables', 0);
    const debtless = await service.getFinancialKpis('org-1');
    lifetime.set('payables', -20_000);
    expect(debtless.currentRatio).toBeNull();
    expect(debtless.quickRatio).toBeNull();
  });
});
