import type { CatalogueItem } from '../core/pos-api.service';
import {
  addToCart,
  cartTotals,
  filterCatalogue,
  findByCode,
  isOutOfStock,
  lineSubtotal,
  lineTax,
  lineTotal,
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
    expect(cartTotals(lines, 'DOP')).toMatchObject({
      subtotal: 1.02,
      tax: 0.18,
      total: 1.2,
      units: 3,
      rate: 0.18,
    });
  });

  it("rounds in the tenant's currency, as the server's tax engine does (ARQ-05)", () => {
    const lines = addToCart([], item({ price: 1003, taxRate: 0.18 }), 1).lines;
    // 1003 × 18 % = 180.54: a peso chileno has no cents, so 181 — what the server charges. The
    // till used to show 180.54 and the sale was refused with pos.totals_changed.
    expect(cartTotals(lines, 'CLP')).toMatchObject({ subtotal: 1003, tax: 181, total: 1184 });
    expect(cartTotals(lines, 'DOP')).toMatchObject({ subtotal: 1003, tax: 180.54, total: 1183.54 });
  });

  it('reports the single rate on the ticket, or null when lines carry different ones', () => {
    let lines = addToCart([], item()).lines;
    lines = addToCart(lines, item({ id: 'p2', taxRate: 0 })).lines;
    expect(cartTotals(lines, 'DOP').rate).toBeNull();
    expect(cartTotals([], 'DOP', 0.16).rate).toBe(0.16);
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
    expect(setQuantity(lines, 'p1', 9).refused?.available).toBe(3);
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
      expect(cartTotals(setQuantity(lines, 'p1', 24).lines, 'DOP').subtotal).toBe(2160);
    });

    it('below the smallest break, the catalogue price', () => {
      expect(unitPriceAt({ price: 90, cataloguePrice: 120, priceBreaks: [{ minQuantity: 12, price: 90 }] }, 3)).toBe(120);
    });

    it('an item an older server sent without breaks keeps its single price', () => {
      expect(addToCart([], item({ price: 385 }), 2).lines[0].price).toBe(385);
    });
  });

  it('charges a catalogue price of more than two decimals as the server does: rounded, then multiplied', () => {
    // RD$10.3333 for a hundred: the till said 1,033.33, the server 1,033.00, and refused the sale.
    const [line] = addToCart([], item({ price: 10.33, cataloguePrice: 10.3333, stock: 500 }), 100).lines;
    expect(line.price).toBe(10.33);
    expect(lineSubtotal(line)).toBe(1033);
    expect(unitPriceAt({ price: 10.33, cataloguePrice: 10.3333, priceBreaks: [{ minQuantity: 12, price: 9.8765 }] }, 12)).toBe(9.88);
    // In the tenant's currency, as the server rounds it (ARQ-05): a peso chileno has no cents.
    expect(unitPriceAt({ price: 10.6, cataloguePrice: 10.6, priceBreaks: [] }, 1, 'CLP')).toBe(11);
    expect(addToCart([], item({ price: 10.6, cataloguePrice: 10.6, stock: 5 }), 2, 'CLP').lines[0].price).toBe(11);
  });

  it('charges the tax the server charges on a price whose tax ends in half a cent', () => {
    // RD$13.25 at 18 % is 2.385: the till said 2.38, the server 2.39, and the sale was refused.
    const line = { price: 13.25, quantity: 1, taxRate: 0.18 };
    expect(lineTax(line)).toBe(2.39);
    expect(lineTotal(line)).toBe(15.64);
  });
});
