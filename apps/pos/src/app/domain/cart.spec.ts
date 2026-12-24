import type { CatalogueItem } from '../core/pos-api.service';
import {
  CartLine,
  addToCart,
  cartTotals,
  discountOff,
  exceedsDiscountLimit,
  filterCatalogue,
  findByCode,
  firstPastDiscountLimit,
  isOutOfStock,
  lineDiscount,
  lineSubtotal,
  lineTax,
  lineTotal,
  needsSerial,
  normaliseSerial,
  normalizeDiscount,
  priceLines,
  repriceCart,
  setQuantity,
  unitPriceAt,
} from './cart';

const item = (over: Partial<CatalogueItem> = {}): CatalogueItem => ({
  id: 'p1',
  name: 'Café 454 g',
  sku: 'CAF-454',
  barcode: '7460321000017',
  price: 385,
  taxRate: 0.18,
  kind: 'GOOD',
  stock: 3,
  unitOfMeasure: 'UND',
  imageUrl: null,
  categoryId: 'c1',
  categoryName: 'Despensa',
  ...over,
});

describe('cart', () => {
  it('prices each line as the server does: per line, rounded to the cent, then summed', () => {
    const lines = addToCart([], item({ price: 0.335, taxRate: 0.18 }), 3).lines;
    // The unit price to the cent first, 0.34; 3 × 0.34 = 1.02; tax 0.18 × 1.02 = 0.1836 → 0.18
    expect(cartTotals(lines)).toMatchObject({
      subtotal: 1.02,
      tax: 0.18,
      total: 1.2,
      units: 3,
      rate: 0.18,
    });
  });

  it('reports the single rate on the ticket, or null when lines carry different ones', () => {
    let lines = addToCart([], item()).lines;
    lines = addToCart(lines, item({ id: 'p2', taxRate: 0 })).lines;
    expect(cartTotals(lines).rate).toBeNull();
    expect(cartTotals([], 0.16).rate).toBe(0.16);
  });

  it('refuses to sell a good beyond what is on hand, and never limits a service', () => {
    let change = addToCart([], item({ stock: 1 }));
    change = addToCart(change.lines, item({ stock: 1 }));
    expect(change.refused).toEqual({
      reason: 'not_enough_stock',
      available: 1,
    });
    expect(change.lines[0].quantity).toBe(1);

    const service = item({ id: 's', kind: 'SERVICE', stock: 0 });
    expect(isOutOfStock(service)).toBe(false);
    expect(addToCart([], service, 50).refused).toBeUndefined();
  });

  it('setting a quantity of zero removes the line; above stock is refused', () => {
    const lines = addToCart([], item()).lines;
    expect(setQuantity(lines, 'p1', 0).lines).toEqual([]);
    expect(setQuantity(lines, 'p1', 9).refused).toEqual({ reason: 'not_enough_stock', available: 3 });
    expect(setQuantity(lines, 'p1', 2).lines[0].quantity).toBe(2);
  });

  it('re-prices open lines from the catalogue and drops products no longer sold', () => {
    let lines = addToCart([], item()).lines;
    lines = addToCart(lines, item({ id: 'gone', name: 'Retirado' })).lines;
    const repriced = repriceCart(lines, [item({ price: 400, taxRate: 0.16 })]);
    expect(repriced).toHaveLength(1);
    expect(repriced[0]).toMatchObject({ price: 400, taxRate: 0.16 });
  });

  it('a scan finds the exact barcode or SKU, case-insensitively', () => {
    const catalogue = [
      item(),
      item({ id: 'p2', sku: 'AGU-600', barcode: null }),
    ];
    expect(findByCode(catalogue, ' 7460321000017 ')?.id).toBe('p1');
    expect(findByCode(catalogue, 'agu-600')?.id).toBe('p2');
    expect(findByCode(catalogue, '746')).toBeUndefined();
  });

  it('filters by name, SKU or barcode within a category', () => {
    const catalogue = [
      item(),
      item({
        id: 'p2',
        name: 'Agua',
        sku: 'AGU',
        barcode: '1',
        categoryId: 'c2',
      }),
    ];
    expect(filterCatalogue(catalogue, 'caf').map((i) => i.id)).toEqual(['p1']);
    expect(filterCatalogue(catalogue, '', 'c2').map((i) => i.id)).toEqual([
      'p2',
    ]);
    expect(filterCatalogue(catalogue, 'caf', 'c2')).toEqual([]);
  });

  describe('price list breaks (FAC-PL-01)', () => {
    const listed = item({
      price: 100,
      cataloguePrice: 120,
      stock: 500,
      priceBreaks: [
        { minQuantity: 1, price: 100 },
        { minQuantity: 12, price: 90 },
      ],
    });

    it('a line takes the break its quantity reaches, as the server charges it', () => {
      let lines = addToCart([], listed, 1).lines;
      expect(lines[0].price).toBe(100);
      lines = setQuantity(lines, 'p1', 12).lines;
      expect(lines[0].price).toBe(90);
      lines = setQuantity(lines, 'p1', 11).lines;
      expect(lines[0].price).toBe(100);
      expect(cartTotals(setQuantity(lines, 'p1', 24).lines).subtotal).toBe(2160);
    });

    it('below the smallest break, the catalogue price', () => {
      expect(unitPriceAt({ price: 90, cataloguePrice: 120, priceBreaks: [{ minQuantity: 12, price: 90 }] }, 3)).toBe(120);
    });

    it('an item an older server sent without breaks keeps its single price', () => {
      expect(addToCart([], item({ price: 385 }), 2).lines[0].price).toBe(385);
    });
  });
  describe('discounts (audit 2026-11-07, INV-04)', () => {
    const line = (over: Partial<CartLine> = {}): CartLine => ({
      productId: 'p1',
      name: 'Café 454 g',
      sku: 'CAF-454',
      price: 150,
      quantity: 2,
      taxRate: 0.18,
      kind: 'GOOD',
      stock: 10,
      ...over,
    });

    it('a line’s discount comes off its amount before tax, and the tax is on what is left', () => {
      const discounted = line({ discount: { kind: 'percent', value: 10 } });
      expect(lineDiscount(discounted)).toBe(30);
      expect(lineSubtotal(discounted)).toBe(270);
      expect(lineTax(discounted)).toBe(48.6);
      expect(lineTotal(discounted)).toBe(318.6);
      // An amount off is never more than the line: a free line, not a negative one.
      expect(lineSubtotal(line({ discount: { kind: 'amount', value: 500 } }))).toBe(0);
    });

    it('keeps only what is a discount: positive, a percentage of at most 100, to the cent', () => {
      expect(normalizeDiscount(null)).toBeNull();
      expect(normalizeDiscount({ kind: 'percent', value: 0 })).toBeNull();
      expect(normalizeDiscount({ kind: 'amount', value: -5 })).toBeNull();
      expect(normalizeDiscount({ kind: 'amount', value: Number.NaN })).toBeNull();
      expect(normalizeDiscount({ kind: 'amount', value: 0.004 })).toBeNull();
      expect(normalizeDiscount({ kind: 'bogus', value: 5 } as never)).toBeNull();
      expect(normalizeDiscount({ kind: 'percent', value: 150 })).toEqual({ kind: 'percent', value: 100 });
      expect(normalizeDiscount({ kind: 'percent', value: 12.345 })).toEqual({ kind: 'percent', value: 12.35 });
      expect(normalizeDiscount({ kind: 'amount', value: 10.006 })).toEqual({ kind: 'amount', value: 10.01 });
      expect(discountOff({ kind: 'percent', value: 10 }, 0)).toBe(0);
    });

    it('a ticket’s percentage comes off every line after its own discount', () => {
      const priced = priceLines(
        [line({ discount: { kind: 'amount', value: 20 } }), line({ productId: 'p2', price: 50, quantity: 1 })],
        { kind: 'percent', value: 10 },
      );
      // 300 − 20 = 280, then 10 %: 28 more. 50, then 10 %: 5.
      expect(priced.map((p) => [p.gross, p.discount, p.subtotal, p.tax])).toEqual([
        [300, 48, 252, 45.36],
        [50, 5, 45, 8.1],
      ]);
    });

    it('a ticket’s amount is spread by largest remainder: the shares add up to it, to the cent', () => {
      const lines = [line({ price: 100, quantity: 1 }), line({ productId: 'p2', price: 100, quantity: 1 }), line({ productId: 'p3', price: 100, quantity: 1 })];
      const priced = priceLines(lines, { kind: 'amount', value: 10 });
      expect(priced.map((p) => p.discount)).toEqual([3.34, 3.33, 3.33]);
      expect(cartTotals(lines, 0.18, { kind: 'amount', value: 10 })).toMatchObject({
        gross: 300,
        discount: 10,
        subtotal: 290,
        tax: 52.2,
        total: 342.2,
      });
      // More than the ticket comes to: the whole ticket, never more.
      expect(priceLines(lines, { kind: 'amount', value: 1000 }).map((p) => p.subtotal)).toEqual([0, 0, 0]);
    });

    it('the totals add up: before the discounts, less them, plus tax', () => {
      const totals = cartTotals(
        [line({ discount: { kind: 'percent', value: 15 } }), line({ productId: 'p2', price: 0.335, quantity: 3 })],
        0.18,
        { kind: 'amount', value: 7.77 },
      );
      expect(Math.round((totals.gross - totals.discount) * 100) / 100).toBe(totals.subtotal);
      expect(Math.round((totals.subtotal + totals.tax) * 100) / 100).toBe(totals.total);
    });

    it('a discount is kept as granted when the quantity or the price changes', () => {
      const lines = addToCart([], item(), 1).lines.map((l) => ({ ...l, discount: { kind: 'percent' as const, value: 10 } }));
      const more = setQuantity(lines, 'p1', 2).lines;
      expect(more[0].discount).toEqual({ kind: 'percent', value: 10 });
      expect(lineDiscount(more[0])).toBe(77);
      expect(repriceCart(more, [item({ price: 400 })])[0].discount).toEqual({ kind: 'percent', value: 10 });
    });

    it('the cashier’s limit: the server’s rule, the allowance rounded up to the cent', () => {
      // 10 % of 20.00 is 2.00.
      expect(exceedsDiscountLimit(2, 20, 1000)).toBe(false);
      expect(exceedsDiscountLimit(2.01, 20, 1000)).toBe(true);
      // 10 % of 0.15 is 1.5 cents: two cents are within it.
      expect(exceedsDiscountLimit(0.02, 0.15, 1000)).toBe(false);
      // No limit granted: any discount is past it; no discount never is.
      expect(exceedsDiscountLimit(0.01, 100, 0)).toBe(true);
      expect(exceedsDiscountLimit(0, 100, 0)).toBe(false);
      // The whole line, at 100 %.
      expect(exceedsDiscountLimit(100, 100, 10_000)).toBe(false);
    });

    it('a ticket discount within the limit never takes a line past it, however it is spread', () => {
      const lines = [
        line({ price: 0.15, quantity: 1 }),
        line({ productId: 'p2', price: 99.85, quantity: 1 }),
        line({ productId: 'p3', price: 33.33, quantity: 3 }),
      ];
      for (const value of [10, 9.99, 0.01, 19.99]) {
        expect(firstPastDiscountLimit(lines, { kind: 'amount', value }, 1000)).toBeNull();
      }
      expect(firstPastDiscountLimit(lines, { kind: 'percent', value: 10 }, 1000)).toBeNull();
      // 10.01 % rounds to within the limit on the first two lines (0.02 of 0.15; 9.99 of 99.85), and
      // past it on the third (10.01 of 99.99, where 10 % allows 10.00): that line is named.
      expect(firstPastDiscountLimit(lines, { kind: 'percent', value: 10.01 }, 1000)?.line.productId).toBe('p3');
    });
  });
  describe('serial numbers (V4)', () => {
    const phone = (over: Partial<CatalogueItem> = {}) =>
      item({ id: 'ph', name: 'Teléfono X', trackingMethod: 'SERIAL_NUMBER', stock: 3, ...over });

    it('only a product tracked by serial number asks for one', () => {
      expect(needsSerial(phone())).toBe(true);
      expect(needsSerial(item({ trackingMethod: 'LOT' }))).toBe(false);
      expect(needsSerial(item())).toBe(false);
      expect(normaliseSerial('  imei-001 ')).toBe('IMEI-001');
    });

    it('a unit goes on the ticket only with its serial, one unit per serial', () => {
      expect(addToCart([], phone()).refused).toEqual({ reason: 'serial_required' });
      expect(addToCart([], phone(), 1, '   ').refused).toEqual({ reason: 'serial_required' });
      let lines = addToCart([], phone(), 5, ' imei-001').lines;
      // However many were asked, a serial is one unit.
      expect(lines[0]).toMatchObject({ quantity: 1, serials: ['IMEI-001'] });
      lines = addToCart(lines, phone(), 1, 'IMEI-002').lines;
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({ quantity: 2, serials: ['IMEI-001', 'IMEI-002'] });
    });

    it('the same serial cannot be sold twice on one ticket', () => {
      const lines = addToCart([], phone(), 1, 'IMEI-001').lines;
      const again = addToCart(lines, phone(), 1, 'imei-001 ');
      expect(again.refused).toEqual({ reason: 'serial_repeated', serial: 'IMEI-001' });
      expect(again.lines).toEqual(lines);
    });

    it('stock still caps a serial line', () => {
      let lines = addToCart([], phone({ stock: 1 }), 1, 'A').lines;
      const over = addToCart(lines, phone({ stock: 1 }), 1, 'B');
      expect(over.refused?.reason).toBe('not_enough_stock');
      lines = over.lines;
      expect(lines[0].serials).toEqual(['A']);
    });

    it('a serial line grows only by scanning, and shrinking lets go of the last serials', () => {
      let lines = addToCart([], phone(), 1, 'A').lines;
      lines = addToCart(lines, phone(), 1, 'B').lines;
      expect(setQuantity(lines, 'ph', 3).refused).toEqual({ reason: 'serial_required' });
      const less = setQuantity(lines, 'ph', 1);
      expect(less.lines[0]).toMatchObject({ quantity: 1, serials: ['A'] });
      expect(setQuantity(lines, 'ph', 0).lines).toEqual([]);
    });
  });

  it('charges a catalogue price of more than two decimals as the server does: rounded, then multiplied', () => {
    // RD$10.3333 for a hundred: the till said 1,033.33, the server 1,033.00, and refused the sale.
    const [line] = addToCart([], item({ price: 10.33, cataloguePrice: 10.3333, stock: 500 }), 100).lines;
    expect(line.price).toBe(10.33);
    expect(lineSubtotal(line)).toBe(1033);
    expect(unitPriceAt({ price: 10.33, cataloguePrice: 10.3333, priceBreaks: [{ minQuantity: 12, price: 9.8765 }] }, 12)).toBe(9.88);
  });

  it('charges the tax the server charges on a price whose tax ends in half a cent', () => {
    // RD$13.25 at 18 % is 2.385: the till said 2.38, the server 2.39, and the sale was refused.
    const line = { price: 13.25, quantity: 1, taxRate: 0.18 };
    expect(lineTax(line)).toBe(2.39);
    expect(lineTotal(line)).toBe(15.64);
  });
});

/** V6: products sold by weight carry the fraction the scale read, to the server's six decimals. */
describe('weighed lines', () => {
  const cheese = item({ id: 'w1', name: 'QA-Queso', unitOfMeasure: 'KG', price: 400, taxRate: 0, stock: 10, weighed: true, scalePlu: '123' });

  it('adds the weight as the quantity, marks the line weighed in its unit, and adds a second weighing', () => {
    const first = addToCart([], cheese, 1.2345678);
    expect(first.lines[0]).toMatchObject({ quantity: 1.234568, weighed: true, unit: 'KG' });
    const second = addToCart(first.lines, cheese, 0.5);
    expect(second.lines).toHaveLength(1);
    expect(second.lines[0].quantity).toBe(1.734568);
    expect(lineSubtotal(second.lines[0])).toBeCloseTo(693.83, 2);
  });

  it('keeps a weighed line\'s fraction when its quantity is set, while other lines count units', () => {
    const lines = [...addToCart([], cheese, 1).lines, ...addToCart([], item()).lines];
    expect(setQuantity(lines, 'w1', 0.755).lines[0].quantity).toBe(0.755);
    expect(setQuantity(lines, 'p1', 2.7).lines[1].quantity).toBe(2);
    expect(setQuantity(lines, 'w1', 0).lines.map((l) => l.productId)).toEqual(['p1']);
  });

  it('refuses a weight beyond the stock held', () => {
    expect(addToCart([], cheese, 10.001).refused).toEqual({ reason: 'not_enough_stock', available: 10 });
  });
});

