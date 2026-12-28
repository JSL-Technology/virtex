import { sumInCurrency } from './currency';
import {
  chargedLines,
  discountOff,
  documentAmounts,
  exceedsDiscountLimit,
  grantedDiscount,
  lineAmount,
  lineAmounts,
  NOTHING_RETURNED,
  priceBreakAt,
  refundOf,
  returnedAltogether,
  returnedPart,
  shareOf,
  soldLine,
  typedDocumentAmounts,
  typedLineAmounts,
  type ReturnedPart,
  type SoldLine,
} from './lines';

describe('what a line comes to', () => {
  it('is its quantity at its price, less its discount, plus its tax', () => {
    expect(lineAmounts({ quantity: 3, unitPrice: 33.33, taxRate: 0.18, discount: 10 }, 'DOP')).toEqual({
      gross: 99.99,
      discount: 10,
      subtotal: 89.99,
      tax: 16.2,
      total: 106.19,
    });
  });

  it('has no cents in a currency without them', () => {
    // 990 × 19 % = 188.1: a sale in Chile that came to 1,178.10 pesos is one nobody can pay.
    expect(lineAmounts({ quantity: 1, unitPrice: 990, taxRate: 0.19 }, 'CLP')).toMatchObject({ subtotal: 990, tax: 188, total: 1178 });
    expect(lineAmount(0.355, 4990, 'CLP')).toBe(1771);
    expect(lineAmount(0.355, 4990, 'DOP')).toBe(1771.45);
  });

  it('rounds half away from zero the decimal it means, not the double it is stored as', () => {
    expect(shareOf(1.25, 0.18, 'DOP')).toBe(0.23);
    expect(lineAmount(1.005, 100, 'DOP')).toBe(100.5);
    expect(lineAmount(3, 0.115, 'DOP')).toBe(0.35);
  });

  it('is not changed by a price with six decimals or a quantity in millionths', () => {
    expect(lineAmount(999_999.999999, 123_456.789012, 'DOP')).toBe(123_456_789_011.88);
  });

  it('adds up to what the document comes to, each line already rounded', () => {
    const lines = [0.335, 0.335, 0.335].map((unitPrice) => lineAmounts({ quantity: 1, unitPrice, taxRate: 0.18 }, 'DOP'));
    expect(documentAmounts(lines, 'DOP')).toEqual({ gross: 1.02, discount: 0, subtotal: 1.02, tax: 0.18, total: 1.2 });
    expect(documentAmounts([], 'DOP').total).toBe(0);
  });
});

describe('what a form shows while it is typed', () => {
  it('is what the document will come to, and what is not a number yet counts as nothing', () => {
    expect(typedLineAmounts({ quantity: '2', unitPrice: '10.5', taxRate: 0.18 }, 'DOP')).toEqual({ gross: 21, discount: 0, subtotal: 21, tax: 3.78, total: 24.78 });
    for (const half of [{}, { quantity: null, unitPrice: 5 }, { quantity: 3, unitPrice: '' }, { quantity: 'x', unitPrice: 5 }, { quantity: 1, unitPrice: Infinity }]) {
      expect(typedLineAmounts(half, 'DOP').total).toBe(0);
    }
    expect(typedDocumentAmounts([{ quantity: 1, unitPrice: 990, taxRate: 0.19 }, { quantity: null }], 'CLP')).toMatchObject({ subtotal: 990, tax: 188, total: 1_178 });
    expect(typedDocumentAmounts([], null)).toEqual({ gross: 0, discount: 0, subtotal: 0, tax: 0, total: 0 });
  });

  it('is no amount at all where the document could not hold it, and does not break the page', () => {
    const beyond = { quantity: 999_999_999, unitPrice: 999_999_999 };
    expect(() => lineAmounts(beyond, 'DOP')).toThrow();
    expect(typedLineAmounts(beyond, 'DOP')).toEqual({ gross: 0, discount: 0, subtotal: 0, tax: 0, total: 0 });
  });
});

describe('a discount', () => {
  it('is a share of at most the whole, or an amount; anything else is none', () => {
    expect(grantedDiscount({ kind: 'percent', value: 250 }, 'DOP')).toEqual({ kind: 'percent', value: 100 });
    expect(grantedDiscount({ kind: 'percent', value: 12.345 }, 'DOP')).toEqual({ kind: 'percent', value: 12.35 });
    expect(grantedDiscount({ kind: 'amount', value: 99.6 }, 'CLP')).toEqual({ kind: 'amount', value: 100 });
    for (const nothing of [null, undefined, { kind: 'amount', value: 0 }, { kind: 'percent', value: -5 }, { kind: 'amount', value: NaN }, { kind: 'amount', value: 0.001 }] as const) {
      expect(grantedDiscount(nothing, 'DOP')).toBeNull();
    }
    expect(grantedDiscount({ kind: 'gift' as 'amount', value: 5 }, 'DOP')).toBeNull();
  });

  it('never takes more than there is', () => {
    expect(discountOff({ kind: 'amount', value: 500 }, 120.5, 'DOP')).toBe(120.5);
    expect(discountOff({ kind: 'percent', value: 10 }, 99.95, 'DOP')).toBe(10);
    expect(discountOff({ kind: 'percent', value: 10 }, 994, 'CLP')).toBe(99);
    expect(discountOff({ kind: 'percent', value: 10 }, 0, 'DOP')).toBe(0);
  });

  it('on the whole document is spread over its lines and adds up to it exactly', () => {
    const lines = [
      { quantity: 1, unitPrice: 100, taxRate: 0.18 },
      { quantity: 1, unitPrice: 100, taxRate: 0.18 },
      { quantity: 1, unitPrice: 100, taxRate: 0, discount: { kind: 'percent', value: 50 } as const },
    ];
    const charged = chargedLines(lines, { kind: 'amount', value: 10 }, 'DOP');
    expect(charged.map((line) => line.discount)).toEqual([4, 4, 52]);
    expect(sumInCurrency(charged.map((line) => line.discount), 'DOP')).toBe(60);
    expect(documentAmounts(charged, 'DOP')).toEqual({ gross: 300, discount: 60, subtotal: 240, tax: 34.56, total: 274.56 });
  });

  it('on the whole document, in a currency without cents, leaves no line with them', () => {
    const lines = [990, 1490, 2990].map((unitPrice) => ({ quantity: 1, unitPrice, taxRate: 0.19 }));
    const charged = chargedLines(lines, { kind: 'amount', value: 1000 }, 'CLP');
    expect(sumInCurrency(charged.map((line) => line.discount), 'CLP')).toBe(1000);
    for (const line of charged) for (const figure of Object.values(line)) expect(Number.isInteger(figure)).toBe(true);
  });

  it('as a share of the document comes off each line, after its own', () => {
    const [line] = chargedLines([{ quantity: 2, unitPrice: 50, discount: { kind: 'amount', value: 20 } }], { kind: 'percent', value: 10 }, 'DOP');
    expect(line).toMatchObject({ gross: 100, discount: 28, subtotal: 72 });
  });

  it('is within a cashier’s limit up to the cent its share was rounded by', () => {
    // 10 % of the ticket, spread: one of the lines carries the odd cent.
    expect(exceedsDiscountLimit({ gross: 33.33, discount: 3.34 }, 1000, 'DOP')).toBe(false);
    expect(exceedsDiscountLimit({ gross: 33.33, discount: 3.35 }, 1000, 'DOP')).toBe(true);
    expect(exceedsDiscountLimit({ gross: 990, discount: 99 }, 1000, 'CLP')).toBe(false);
    expect(exceedsDiscountLimit({ gross: 990, discount: 100 }, 1000, 'CLP')).toBe(true);
    expect(exceedsDiscountLimit({ gross: 10, discount: 0.01 }, 0, 'DOP')).toBe(true);
    expect(exceedsDiscountLimit({ gross: 10, discount: 0 }, 0, 'DOP')).toBe(false);
    expect(exceedsDiscountLimit({ gross: 10, discount: 10 }, 10_000, 'DOP')).toBe(false);
    // 10 % of 0.15 is 0.015: two cents are its share, rounded.
    expect(exceedsDiscountLimit({ gross: 0.15, discount: 0.02 }, 1000, 'DOP')).toBe(false);
    expect(exceedsDiscountLimit({ gross: 20, discount: 2.01 }, 1000, 'DOP')).toBe(true);
  });
});

describe('a kept line of the till', () => {
  // As the driver of the database answers its numeric columns when nobody transforms them.
  const kept = { price: '100.000000', quantity: '3.000000', taxRate: '0.180000', discountAmount: null, lineSubtotal: '300.00', lineTax: '54.00' } as unknown as Parameters<typeof soldLine>[0];

  it('is read as numbers, and as no discount where none was kept', () => {
    expect(soldLine(kept)).toEqual({ quantity: 3, unitPrice: 100, taxRate: 0.18, discount: 0, subtotal: 300, tax: 54 });
    expect(returnedPart(kept)).toEqual({ quantity: 3, discount: 0, subtotal: 300, tax: 54 });
  });
});

describe('what a return gives back', () => {
  const sold: SoldLine = { quantity: 3, unitPrice: 33.33, taxRate: 0.18, discount: 10, subtotal: 89.99, tax: 16.2 };

  it('is what was paid for the units, with their share of the discount', () => {
    expect(refundOf(sold, NOTHING_RETURNED, 1, true, 'DOP')).toEqual({ quantity: 1, discount: 3.33, subtotal: 30, tax: 5.4 });
  });

  it('adds up, unit by unit, to exactly what the line took', () => {
    const parts: ReturnedPart[] = [];
    for (let unit = 0; unit < 3; unit += 1) {
      const part = refundOf(sold, returnedAltogether(parts, 'DOP'), 1, true, 'DOP');
      if (part) parts.push(part);
    }
    expect(returnedAltogether(parts, 'DOP')).toEqual({ quantity: 3, discount: 10, subtotal: 89.99, tax: 16.2 });
  });

  it('is nothing more once everything was given back', () => {
    const all: ReturnedPart = { quantity: 3, discount: 10, subtotal: 89.99, tax: 16.2 };
    expect(refundOf(sold, all, 0.000001, true, 'DOP')).toBeNull();
    expect(refundOf(sold, NOTHING_RETURNED, 3.000001, true, 'DOP')).toBeNull();
  });

  it('leaves the tax out once its time has passed', () => {
    expect(refundOf(sold, NOTHING_RETURNED, 3, false, 'DOP')).toEqual({ quantity: 3, discount: 10, subtotal: 89.99, tax: 0 });
  });

  it('has no cents in a currency without them', () => {
    const inPesos: SoldLine = { quantity: 3, unitPrice: 990, taxRate: 0.19, discount: 100, subtotal: 2870, tax: 545 };
    expect(refundOf(inPesos, NOTHING_RETURNED, 1, true, 'CLP')).toEqual({ quantity: 1, discount: 33, subtotal: 957, tax: 182 });
  });
});

describe('a price by quantity', () => {
  const breaks = [
    { minQuantity: 12, price: 9 },
    { minQuantity: 1.5, price: 10 },
    { minQuantity: 144, price: 7 },
  ];

  it('is the one with the largest minimum the quantity reaches', () => {
    expect(priceBreakAt(breaks, 12)?.price).toBe(9);
    expect(priceBreakAt(breaks, 11.999999)?.price).toBe(10);
    expect(priceBreakAt(breaks, 0.1 + 1.4)?.price).toBe(10);
    expect(priceBreakAt(breaks, 1000)?.price).toBe(7);
  });

  it('is none below the smallest minimum, nor in a list without any', () => {
    expect(priceBreakAt(breaks, 1)).toBeNull();
    expect(priceBreakAt([], 5)).toBeNull();
    expect(priceBreakAt(undefined, 5)).toBeNull();
  });
});
