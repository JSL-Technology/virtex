import {
  exceedsQuantity,
  isWholeQuantity,
  LARGEST_QUANTITY,
  quantityField,
  quantityLeft,
  quantityProblem,
  roundQuantity,
  roundUnitPrice,
  sameQuantity,
  sameUnitPrice,
  sumQuantities,
  typedQuantity,
  unitPriceField,
  unitPriceProblem,
} from './quantity';

describe('quantities, the same for the server and its clients', () => {
  it('keeps six decimals, half away from zero, and a return the size of its sale', () => {
    expect(roundQuantity(0.1 + 0.2)).toBe(0.3);
    expect(roundQuantity(1.0000005)).toBe(1.000001);
    expect(roundQuantity(-1.0000005)).toBe(-1.000001);
    expect(sumQuantities(Array.from({ length: 10 }, () => 0.1))).toBe(1);
    expect(sumQuantities([])).toBe(0);
    expect(() => roundQuantity(Number.NaN)).toThrow();
    expect(() => roundQuantity(Infinity)).toThrow();
  });

  it('takes a price too large for six decimals as it is, instead of failing', () => {
    expect(roundUnitPrice(15_000_000_000)).toBe(15_000_000_000);
    expect(roundUnitPrice(10 / 3)).toBe(3.333333);
  });

  it('has a millionth left for whoever asks, and not for one of them only', () => {
    expect(quantityLeft(1, 0.999999)).toBe(0.000001);
    expect(exceedsQuantity(1, 0.999999)).toBe(true);
    expect(sameQuantity(1, 0.999999)).toBe(false);
  });

  it('does not mistake the noise of a subtraction for a quantity', () => {
    expect(0.3 - 0.1 - 0.2).not.toBe(0);
    expect(sameQuantity(0.3 - 0.1, 0.2)).toBe(true);
    expect(exceedsQuantity(0.1 + 0.2, 0.3)).toBe(false);
    expect(quantityLeft(0.3, 0.1 + 0.2)).toBe(0);
    expect(quantityLeft(2, 3)).toBe(0);
    expect(isWholeQuantity(0.1 * 30)).toBe(true);
    expect(isWholeQuantity(1.5)).toBe(false);
  });

  it('counts as none what is not a number yet', () => {
    for (const typed of ['', null, undefined, '1,5', 'x']) expect(typedQuantity(typed)).toBe(0);
    expect(typedQuantity('1.5')).toBe(1.5);
  });

  it.each([
    [0.000001, null, null, null],
    [1.234567, null, null, null],
    [LARGEST_QUANTITY, null, null, null],
    [0, 'notPositive', null, null],
    [-2, 'notPositive', 'negative', null],
    [1.2345678, 'tooFine', 'tooFine', 'tooFine'],
    [0.0000001, 'tooFine', 'tooFine', 'tooFine'],
    [LARGEST_QUANTITY + 1, 'tooLarge', 'tooLarge', 'tooLarge'],
    [Number.NaN, 'notNumber', 'notNumber', 'notNumber'],
    ['1', 'notNumber', 'notNumber', 'notNumber'],
    [null, 'notNumber', 'notNumber', 'notNumber'],
  ])('%p: as some %p, from none %p, as a change %p', (value, some, fromNone, change) => {
    expect([quantityProblem(value), quantityProblem(value, 'from-none'), quantityProblem(value, 'change')]).toEqual([some, fromNone, change]);
  });

  it('takes a price of nothing, and one in guaraníes', () => {
    expect(unitPriceProblem(0)).toBeNull();
    expect(unitPriceProblem(0, 'some')).toBe('notPositive');
    expect(unitPriceProblem(15_000_000_000)).toBeNull();
    expect(unitPriceProblem(1_000_000_000_000)).toBe('tooLarge');
    expect(sameUnitPrice(10 / 3, 3.333333)).toBe(true);
    expect(sameUnitPrice(3.333334, 3.333333)).toBe(false);
  });

  it('gives a form field the rule of the server, and says what is wrong', () => {
    expect(quantityField()({ value: 0 })).toEqual({ notPositive: true });
    expect(quantityField()({ value: '2.5' })).toBeNull();
    expect(quantityField()({ value: null })).toBeNull();
    expect(quantityField()({ value: '' })).toBeNull();
    expect(quantityField()({ value: 1e9 })).toEqual({ max: { max: LARGEST_QUANTITY } });
    expect(quantityField('from-none')({ value: -1 })).toEqual({ min: { min: 0 } });
    expect(quantityField('change')({ value: 0.0000001 })).toEqual({ tooFine: true });
    expect(unitPriceField()({ value: 0 })).toBeNull();
  });
});
