import { CartLine, priceLines } from './cart';
import { offlineSaleItems, saleItems } from './sale-items';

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

describe('a sale’s lines as the server takes them', () => {
  it('state the discount each carries —its own and its share of the ticket’s— and its serials, and nothing they do not have', () => {
    const priced = priceLines(
      [line({ discount: { kind: 'amount', value: 20 } }), line({ productId: 'p2', name: 'Teléfono', price: 50, quantity: 2, serials: ['IMEI-1', 'IMEI-2'] })],
      { kind: 'percent', value: 10 },
      'DOP',
    );
    expect(saleItems(priced)).toEqual([
      { productId: 'p1', productName: 'Café 454 g', price: 150, quantity: 2, discountAmount: 48 },
      {
        productId: 'p2', productName: 'Teléfono', price: 50, quantity: 2, discountAmount: 10,
        lots: [{ code: 'IMEI-1', quantity: 1 }, { code: 'IMEI-2', quantity: 1 }],
      },
    ]);
    expect(saleItems(priceLines([line({ serials: [] })], null, 'DOP'))).toEqual([{ productId: 'p1', productName: 'Café 454 g', price: 150, quantity: 2 }]);
  });

  it('rung without the server, state what was charged too: by then the catalogue may say otherwise', () => {
    const priced = priceLines([line({ discount: { kind: 'percent', value: 10 } }), line({ productId: 'p2', kind: 'SERVICE', taxRate: 0, serials: ['A'], quantity: 1 })], null, 'DOP');
    expect(offlineSaleItems(priced)).toEqual([
      { productId: 'p1', productName: 'Café 454 g', price: 150, quantity: 2, discountAmount: 30, taxRate: 0.18, isService: false },
      { productId: 'p2', productName: 'Café 454 g', price: 150, quantity: 1, lots: [{ code: 'A', quantity: 1 }], taxRate: 0, isService: true },
    ]);
  });
});
