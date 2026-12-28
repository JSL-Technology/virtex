import { settlementOf } from './return-dataset';

/** How a sales document was settled, as the returns declare it. */
describe('settlementOf', () => {
  const NONE = { cash: 0, transfer: 0, card: 0, credit: 0, giftCard: 0, swap: 0, other: 0 };

  it('puts a sale under the method it was paid with', () => {
    expect(settlementOf({ total: 1180, consideration: 'ONEROUS', paymentMethod: 'CASH' })).toEqual({ ...NONE, cash: 1180 });
    expect(settlementOf({ total: 1180, consideration: 'ONEROUS', paymentMethod: 'CREDIT' })).toEqual({ ...NONE, credit: 1180 });
  });

  it('puts a delivery free of charge under «otras formas de venta», whatever method the row carries (F-07)', () => {
    for (const paymentMethod of ['CASH', 'CREDIT', 'OTHER'] as const) {
      expect(settlementOf({ total: 1180, consideration: 'GRATUITOUS', paymentMethod })).toEqual({ ...NONE, other: 1180 });
    }
  });
});
