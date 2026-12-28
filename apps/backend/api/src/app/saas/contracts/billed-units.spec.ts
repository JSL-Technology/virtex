import { fromBilledUnits, unitsPerOne } from './billed-units';

describe('the units the payment provider writes amounts in', () => {
  it('are whole pesos where the currency has no cents, and cents elsewhere', () => {
    expect(['CLP', 'PYG', 'JPY', 'RWF'].map(unitsPerOne)).toEqual([1, 1, 1, 1]);
    expect(['USD', 'COP', 'DOP', 'mxn'].map(unitsPerOne)).toEqual([100, 100, 100, 100]);
  });

  it('are the provider\'s own where it does not follow the standard', () => {
    expect(['ISK', 'UGX', 'MGA'].map(unitsPerOne)).toEqual([100, 100, 1]);
  });

  it('turn into an amount without losing or inventing any', () => {
    expect(fromBilledUnits(4900, 'usd')).toBe(49);
    expect(fromBilledUnits(4999, 'USD')).toBe(49.99);
    expect(fromBilledUnits(45000, 'CLP')).toBe(45000);
    expect(fromBilledUnits(5000, 'RWF')).toBe(5000);
  });
});
