import { tallyCashCount } from './cash-count';

describe('the count of a drawer (V5)', () => {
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
