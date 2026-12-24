import { cashDenominationsOf, tallyCashCount } from './cash-denominations.contract';

describe('cash denominations (V5)', () => {
  it('lists a currency largest first, notes before coins', () => {
    const dop = cashDenominationsOf('DOP');
    expect(dop[0]).toEqual({ value: 2000, form: 'NOTE' });
    expect(dop.at(-1)).toEqual({ value: 1, form: 'COIN' });
    const notes = dop.filter((d) => d.form === 'NOTE').map((d) => d.value);
    expect(notes).toEqual([...notes].sort((a, b) => b - a));
  });

  it('every listed currency has distinct values per form, all positive', () => {
    for (const code of ['DOP', 'USD', 'PAB', 'MXN', 'COP', 'PEN', 'ARS', 'BRL', 'CLP', 'BOB', 'CRC', 'GTQ', 'HNL', 'NIO', 'PYG', 'UYU', 'EUR']) {
      const list = cashDenominationsOf(code);
      expect(list.length).toBeGreaterThan(3);
      const keys = list.map((d) => `${d.form}:${d.value}`);
      expect(new Set(keys).size).toBe(keys.length);
      expect(list.every((d) => d.value > 0)).toBe(true);
    }
  });

  it('a currency without a list is counted by total only', () => {
    expect(cashDenominationsOf('VES')).toEqual([]);
    expect(cashDenominationsOf(null)).toEqual([]);
    expect(cashDenominationsOf('dop').length).toBeGreaterThan(0);
  });

  it('adds a count exactly, in minor units, and drops lines of zero', () => {
    const result = tallyCashCount('USD', [
      { value: 0.1, form: 'COIN', quantity: 3 },
      { value: 20, form: 'NOTE', quantity: 2 },
      { value: 5, form: 'NOTE', quantity: 0 },
    ]);
    expect(result).toEqual({
      lines: [
        { value: 20, form: 'NOTE', quantity: 2 },
        { value: 0.1, form: 'COIN', quantity: 3 },
      ],
      total: 40.3,
    });
  });

  it('tells a note from a coin of the same value', () => {
    const result = tallyCashCount('GTQ', [
      { value: 1, form: 'NOTE', quantity: 2 },
      { value: 1, form: 'COIN', quantity: 3 },
    ]);
    expect('total' in result && result.total).toBe(5);
  });

  it('refuses what is not a count', () => {
    expect(tallyCashCount('DOP', [{ value: 3, form: 'NOTE', quantity: 1 }])).toEqual({ problem: { reason: 'unknown_denomination', value: 3, form: 'NOTE' } });
    expect(tallyCashCount('DOP', [{ value: 25, form: 'NOTE', quantity: 1 }])).toEqual({ problem: { reason: 'unknown_denomination', value: 25, form: 'NOTE' } });
    expect(
      tallyCashCount('DOP', [
        { value: 100, form: 'NOTE', quantity: 1 },
        { value: 100, form: 'NOTE', quantity: 2 },
      ]),
    ).toEqual({ problem: { reason: 'repeated_denomination', value: 100, form: 'NOTE' } });
    expect(tallyCashCount('DOP', [{ value: 100, form: 'NOTE', quantity: 1.5 }])).toEqual({ problem: { reason: 'invalid_quantity', value: 100, form: 'NOTE' } });
    expect(tallyCashCount('DOP', [{ value: 100, form: 'NOTE', quantity: -1 }])).toEqual({ problem: { reason: 'invalid_quantity', value: 100, form: 'NOTE' } });
    expect(tallyCashCount('VES', [{ value: 100, form: 'NOTE', quantity: 1 }])).toEqual({ problem: { reason: 'unknown_denomination', value: 100, form: 'NOTE' } });
  });
});
