import { revaluationShares } from './revaluation-shares';
import { chargesDue, serviceMonthsBefore } from './depreciation-schedule';
import { DepreciationMethod } from './entities/fixed-asset.entity';

/**
 * Each month's share of a revalued asset's surplus and deficit (IAS 16.41; FINB-16): what its charge
 * consumed of what was left to depreciate — on a straight line, the difference between the
 * depreciation on the revalued amount and on cost —, all of it by the end of the life.
 */
describe('revaluationShares', () => {
  const revalued = {
    cost: 135_000,
    residualValue: 0,
    usefulLifeMonths: 120,
    depreciationMethod: DepreciationMethod.STRAIGHT_LINE,
    inServiceDate: '2025-01-01',
    accumulatedDepreciation: 0,
    depreciatedThrough: '2025-12-31',
    revaluationSurplus: 27_000,
    revaluationDeficit: 0,
  };

  it('realizes the surplus over the life that remains, to the cent, and nothing is left at its end', () => {
    const months = chargesDue(revalued, '2034-12-31');
    expect(months).toHaveLength(108);
    const shares = revaluationShares(revalued, months, true);
    // 27 000 over 108 months: 250 a month, the difference IAS 16.41 names.
    expect(shares.transfers.slice(0, 3)).toEqual([250, 250, 250]);
    expect(shares.transfers.reduce((sum, value) => sum + Math.round(value * 100), 0) / 100).toBe(27_000);
    expect(shares.surplusAfter).toBe(0);
  });

  it('keeps the surplus where the class transfers it only on disposal, and gives the deficit back either way', () => {
    const withDeficit = { ...revalued, cost: 100_000, revaluationSurplus: 0, revaluationDeficit: 5_000, depreciatedThrough: '2026-03-31' };
    const months = chargesDue(withDeficit, '2026-06-30');
    const shares = revaluationShares(withDeficit, months, false);
    expect(months.map((month) => month.amount)).toEqual([952.38, 952.38, 952.38]);
    expect(shares.transfers).toEqual([0, 0, 0]);
    expect(shares.released).toEqual([47.62, 47.62, 47.62]);
    // 5 000 × 102 / 105.
    expect(shares.deficitAfter).toBe(4_857.14);
  });

  it('takes what is left of both in the month that takes what is left to depreciate', () => {
    const last = { ...revalued, cost: 1_000, residualValue: 100, accumulatedDepreciation: 800, revaluationSurplus: 33.33 };
    const shares = revaluationShares(last, [{ amount: 100, accumulatedAfter: 900 }], true);
    expect(shares).toEqual({ transfers: [33.33], released: [0], surplusAfter: 0, deficitAfter: 0 });
  });

  it('moves nothing for an asset with neither', () => {
    const plain = { ...revalued, revaluationSurplus: 0 };
    expect(revaluationShares(plain, chargesDue(plain, '2026-02-28'), true)).toEqual({ transfers: [0, 0], released: [0, 0], surplusAfter: 0, deficitAfter: 0 });
  });
});

describe('serviceMonthsBefore', () => {
  it('counts the months of service before a month begins, on the convention of the asset', () => {
    expect(serviceMonthsBefore({ inServiceDate: '2025-01-01', depreciationConvention: 'FULL_MONTH' }, '2026-01-15')).toBe(12);
    expect(serviceMonthsBefore({ inServiceDate: '2025-01-20', depreciationConvention: 'MID_MONTH' }, '2026-01-15')).toBe(11.5);
    expect(serviceMonthsBefore({ inServiceDate: '2025-01-20', depreciationConvention: 'NEXT_MONTH' }, '2026-01-15')).toBe(11);
    // Before it entered service: none.
    expect(serviceMonthsBefore({ inServiceDate: '2026-03-01', depreciationConvention: 'FULL_MONTH' }, '2026-01-15')).toBe(0);
  });
});
