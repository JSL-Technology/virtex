import { cashDenominationsOf } from './cash-denominations.contract';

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
});
