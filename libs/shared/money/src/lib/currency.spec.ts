import { allocate, convertToCurrency, currencyDecimals, fromMinorUnits, roundToCurrency, sameAmount, sumInCurrency, toMinorUnits } from './currency';

describe('the decimals of a currency', () => {
  it('are two, except where ISO 4217 says otherwise', () => {
    expect(['DOP', 'USD', 'EUR', 'COP', 'UYU'].map(currencyDecimals)).toEqual([2, 2, 2, 2, 2]);
    expect(['CLP', 'PYG', 'JPY', 'KRW'].map(currencyDecimals)).toEqual([0, 0, 0, 0]);
    expect(['KWD', 'BHD', 'TND'].map(currencyDecimals)).toEqual([3, 3, 3]);
  });

  it('are read whatever the case of the code, and are two while nobody has said the currency', () => {
    expect(currencyDecimals('clp')).toBe(0);
    expect(currencyDecimals(null)).toBe(2);
    expect(currencyDecimals(undefined)).toBe(2);
    expect(currencyDecimals('')).toBe(2);
  });

  it('decide what an amount is rounded to and how many minor units it has', () => {
    expect(roundToCurrency(188.1, 'CLP')).toBe(188);
    expect(roundToCurrency(188.105, 'DOP')).toBe(188.11);
    expect(roundToCurrency(1.23456, 'KWD')).toBe(1.235);
    expect(toMinorUnits(1500, 'CLP')).toBe(1500);
    expect(toMinorUnits(15, 'DOP')).toBe(1500);
    expect(fromMinorUnits(1500, 'CLP')).toBe(1500);
    expect(sumInCurrency([0.1, 0.2], 'DOP')).toBe(0.3);
    expect(convertToCurrency(10, 947.35, 'CLP')).toBe(9474);
  });

  it('decide when two amounts are the same one', () => {
    expect(sameAmount(0.1 + 0.2, 0.3, 'DOP')).toBe(true);
    expect(sameAmount(10, 10.01, 'DOP')).toBe(false);
    // Half a peso is not a peso of difference where there are no cents.
    expect(sameAmount(1_178.1, 1_178, 'CLP')).toBe(true);
    expect(sameAmount(1_178, 1_179, 'CLP')).toBe(false);
  });
});

describe('spreading an amount', () => {
  it('gives shares that add up to it exactly', () => {
    expect(allocate(100, [1, 1, 1], 'DOP')).toEqual([33.34, 33.33, 33.33]);
    expect(allocate(100, [1, 1, 1], 'CLP')).toEqual([34, 33, 33]);
    expect(sumInCurrency(allocate(0.05, [3, 3, 3, 3, 3, 3, 3], 'DOP'), 'DOP')).toBe(0.05);
  });

  it('spreads what is given back the same way', () => {
    const shares = allocate(-100, [1, 1, 1], 'DOP');
    expect(sumInCurrency(shares, 'DOP')).toBe(-100);
    expect(shares.every((share) => share < 0)).toBe(true);
  });

  it('gives nothing where there is nothing to spread, or nothing to spread it over', () => {
    expect(allocate(0, [1, 2], 'DOP')).toEqual([0, 0]);
    expect(allocate(10, [0, 0], 'DOP')).toEqual([0, 0]);
    expect(allocate(10, [], 'DOP')).toEqual([]);
  });
});
