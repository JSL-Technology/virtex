import { readRate } from './posting/line-currency';

/**
 * XF-09 (audit 2026-11-07): the stated rate of a foreign-currency entry went through the cents
 * rounding of an amount, so 58.4567 reached the tolerance check as 58.46 and 0.0042 (COP→USD) as 0,
 * refused as non-positive.
 */
describe('a stated exchange rate on a journal entry', () => {
  it('keeps the six decimals of the column', () => {
    expect(readRate(58.456789)).toBe(58.456789);
    expect(readRate('0.0042')).toBe(0.0042);
    expect(readRate(1.23456789)).toBe(1.234568);
  });

  it('still refuses what is not a number', () => {
    expect(() => readRate('abc')).toThrow();
  });
});
