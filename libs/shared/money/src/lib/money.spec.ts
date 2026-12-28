import { AmountOutOfRangeError, isAmongRates, multiplyAmount, requireFiniteAmount, roundAmount, roundExchangeRate, roundTyped, sameFraction, sumAmounts, toCents, toFraction, toPercent } from './money';

describe('money arithmetic shared by the server and its clients', () => {
  it('rounds a tax that ends in half a cent the way the authority does, at every price', () => {
    // The exact figure, worked out in integers: cents × 18 / 100, half up.
    const wrong: number[] = [];
    for (let cents = 1; cents <= 100_000; cents++) {
      const exact = Math.floor((cents * 18 + 50) / 100);
      if (toCents((cents / 100) * 0.18) !== exact) wrong.push(cents);
    }
    expect(wrong).toEqual([]);
  });

  it('adds a column without binary drift, and rounds a refund to the size of its sale', () => {
    expect(sumAmounts([0.1, 0.2])).toBe(0.3);
    expect(roundAmount(-1.005)).toBe(-roundAmount(1.005));
  });

  it('reads a figure still being typed without breaking the form', () => {
    expect(roundTyped('')).toBe(0);
    expect(roundTyped(undefined)).toBe(0);
    expect(roundTyped('12,5')).toBe(0);
    expect(roundTyped('1.005')).toBe(1.01);
    expect(roundTyped(0.1234567, 6)).toBe(0.123457);
    expect(roundTyped(1e20)).toBe(1e20);
  });

  it('turns a percentage into the fraction it is written as, and back', () => {
    const wrong: number[] = [];
    // Every percentage with two decimals: 2,760 of them come out of `/ 100` as another number.
    for (let hundredths = 1; hundredths <= 10_000; hundredths++) {
      const percent = Number((hundredths / 100).toFixed(2));
      if (toFraction(percent) !== Number((hundredths / 10_000).toFixed(4)) || toPercent(toFraction(percent)) !== percent) wrong.push(percent);
    }
    expect(wrong).toEqual([]);
    expect(toFraction(0.35)).toBe(0.0035);
    expect(toPercent(0.07)).toBe(7);
    expect(toFraction(8.8755)).toBe(0.088755);
  });

  it('knows a rate that went through arithmetic for the same one', () => {
    expect(1.18 - 1).not.toBe(0.18);
    expect(sameFraction(1.18 - 1, 0.18)).toBe(true);
    expect(sameFraction(0.18, 0.1801)).toBe(false);
    expect(roundExchangeRate(1 / 58.35)).toBe(0.017138);
    expect(isAmongRates([0.18, 0.16, 0], 1.18 - 1)).toBe(true);
    expect(isAmongRates([0.18, 0.16, 0], 0.17)).toBe(false);
    expect(isAmongRates([], 0)).toBe(false);
  });

  it('refuses what it could no longer count to the cent, and says that is why', () => {
    expect(() => multiplyAmount(999_999_999, 999_999_999_999, 2)).toThrow(AmountOutOfRangeError);
    expect(() => requireFiniteAmount(1e15, 'total')).toThrow(AmountOutOfRangeError);
    expect(multiplyAmount(999_999, 9_999_999, 2)).toBe(9_999_989_000_001);
  });
});
