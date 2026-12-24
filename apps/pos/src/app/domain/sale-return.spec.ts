import type { PosSale, PosSaleReturn } from '../core/pos-api.service';
import { calendarDaysBetween, isLateReturn, previewRefund, returnableLines } from './sale-return';

const sale = (over: Partial<PosSale> = {}): PosSale => ({
  id: 'sale-1',
  terminalId: 'CAJA-1',
  shiftId: 's1',
  cashierId: 'u1',
  items: [
    { productId: 'a', productName: 'Arroz', price: 33.33, quantity: 3, taxRate: 0.18, lineSubtotal: 99.99, lineTax: 18 },
    { productId: 'b', productName: 'Queso', price: 250, quantity: 0.75, taxRate: 0.18, lineSubtotal: 187.5, lineTax: 33.75 },
  ],
  subtotal: 287.49,
  tax: 51.75,
  total: 339.24,
  paymentMethod: 'cash',
  customerName: null,
  payments: [{ method: 'cash', amount: 339.24 }],
  amountTendered: 339.24,
  changeDue: 0,
  status: 'PAID',
  createdAt: '2026-10-01T14:00:00Z',
  ...over,
});

const earlier = (items: PosSaleReturn['items']): PosSaleReturn => ({
  id: 'r0',
  posSaleId: 'sale-1',
  shiftId: 's1',
  terminalId: 'CAJA-1',
  items,
  subtotal: 0,
  tax: 0,
  total: 0,
  refundMethod: 'cash',
  fullReturn: false,
  late: false,
  reason: 'x',
  fiscalNumber: null,
  fiscalDocumentType: null,
  createdAt: '2026-10-02T14:00:00Z',
});

describe('sale return preview (audit 2026-12-10, #18)', () => {
  it('a line returned in part refunds its price at the sale’s rate', () => {
    const lines = returnableLines(sale(), []);
    expect(previewRefund(lines, new Map([[0, 1]]), false)).toEqual({ subtotal: 33.33, tax: 6, total: 39.33 });
  });

  it('the rest of a line refunds exactly what is left of it, so two returns never pass the sale', () => {
    const previous = [earlier([{ lineIndex: 0, productId: 'a', productName: 'Arroz', price: 33.33, quantity: 2, taxRate: 0.18, lineSubtotal: 66.66, lineTax: 12 }])];
    const lines = returnableLines(sale(), previous);
    expect(lines[0]).toMatchObject({ returned: 2, remaining: 1 });
    // 99.99 − 66.66 and 18 − 12: the cents the sale took, no more.
    expect(previewRefund(lines, new Map([[0, 1]]), false)).toEqual({ subtotal: 33.33, tax: 6, total: 39.33 });
  });

  it('weighed goods: fractional quantities, and nothing beyond what is left', () => {
    const lines = returnableLines(sale(), []);
    expect(previewRefund(lines, new Map([[1, 0.25]]), false)).toEqual({ subtotal: 62.5, tax: 11.25, total: 73.75 });
    expect(previewRefund(lines, new Map([[1, 1]]), false)).toEqual({ subtotal: 0, tax: 0, total: 0 });
  });

  it('past 30 days only the price goes back, without ITBIS', () => {
    const lines = returnableLines(sale(), []);
    expect(previewRefund(lines, new Map([[0, 3], [1, 0.75]]), true)).toEqual({ subtotal: 287.49, tax: 0, total: 287.49 });
    expect(isLateReturn(sale(), 30, new Date(2026, 9, 31, 12))).toBe(false);
    expect(isLateReturn(sale(), 30, new Date(2026, 10, 1, 12))).toBe(true);
    // A market that always refunds the tax.
    expect(isLateReturn(sale(), null, new Date(2030, 0, 1))).toBe(false);
    expect(calendarDaysBetween(new Date(2026, 0, 31, 23), new Date(2026, 1, 1, 1))).toBe(1);
  });
  describe('a discounted line (audit 2026-11-07, INV-04): the server’s rule', () => {
    // 3 × 100.00 with 10.00 off: 290.00 and 52.20 of ITBIS.
    const discounted = sale({
      items: [
        { productId: 'a', productName: 'Arroz', price: 100, quantity: 3, taxRate: 0.18, discountAmount: 10, lineSubtotal: 290, lineTax: 52.2 },
      ],
      subtotal: 290,
      discountTotal: 10,
      tax: 52.2,
      total: 342.2,
    });
    const returned = (quantity: number, lineSubtotal: number, lineTax: number, discountAmount: number) =>
      earlier([{ lineIndex: 0, productId: 'a', productName: 'Arroz', price: 100, quantity, taxRate: 0.18, discountAmount, lineSubtotal, lineTax }]);

    it('one unit gives back its price less its share of the discount', () => {
      const lines = returnableLines(discounted, []);
      expect(lines[0]).toMatchObject({ discount: 10, refundedDiscount: 0 });
      expect(previewRefund(lines, new Map([[0, 1]]), false)).toEqual({ subtotal: 96.67, tax: 17.4, total: 114.07 });
    });

    it('unit by unit, the shares add up to the discount and the refunds to the sale, to the cent', () => {
      const second = returnableLines(discounted, [returned(1, 96.67, 17.4, 3.33)]);
      expect(second[0].refundedDiscount).toBe(3.33);
      expect(previewRefund(second, new Map([[0, 1]]), false)).toEqual({ subtotal: 96.67, tax: 17.4, total: 114.07 });
      const last = returnableLines(discounted, [returned(1, 96.67, 17.4, 3.33), returned(1, 96.67, 17.4, 3.33)]);
      // What is left: 96.66 and 17.40 — 290.00 and 52.20 in all, never more.
      expect(previewRefund(last, new Map([[0, 1]]), false)).toEqual({ subtotal: 96.66, tax: 17.4, total: 114.06 });
    });

    it('the whole line at once gives back what the customer paid for it', () => {
      expect(previewRefund(returnableLines(discounted, []), new Map([[0, 3]]), false)).toEqual({
        subtotal: 290,
        tax: 52.2,
        total: 342.2,
      });
    });

    it('a line given away refunds nothing', () => {
      const free = sale({
        items: [{ productId: 'a', productName: 'Arroz', price: 100, quantity: 1, taxRate: 0.18, discountAmount: 100, lineSubtotal: 0, lineTax: 0 }],
      });
      expect(previewRefund(returnableLines(free, []), new Map([[0, 1]]), false)).toEqual({ subtotal: 0, tax: 0, total: 0 });
    });
  });
});
