import type { PosSale, PosSaleReturn } from '../core/pos-api.service';
import { round2 } from './money';
import { daysBetween, type IsoDate } from '@virtex/shared/formats';
import { roundTyped } from '@virtex/shared/money';

/** A line of the sale as the return dialog offers it: what was sold, what is left to return. */
export interface ReturnableLine {
  lineIndex: number;
  productName: string;
  price: number;
  taxRate: number;
  sold: number;
  /** Already returned by earlier returns of the same sale. */
  returned: number;
  remaining: number;
  lineSubtotal: number;
  lineTax: number;
  /** The discount on the line (INV-04); 0 without one. */
  discount: number;
  /** Already refunded of this line, so the last return gives back the exact remainder. */
  refundedSubtotal: number;
  refundedTax: number;
  /** The part of the discount earlier returns already took back. */
  refundedDiscount: number;
}

/** Quantities carry up to six decimals (weighed goods): compare and subtract them as such. */
const round6 = (value: number) => roundTyped(value, 6);

/** Each line of the sale with what earlier returns already took back. */
export function returnableLines(sale: PosSale, previous: readonly PosSaleReturn[]): ReturnableLine[] {
  return (sale.items ?? []).map((line, lineIndex) => {
    const earlier = previous.flatMap((saleReturn) => saleReturn.items.filter((item) => item.lineIndex === lineIndex));
    const returned = round6(earlier.reduce((sum, item) => sum + Number(item.quantity), 0));
    const sold = Number(line.quantity);
    return {
      lineIndex,
      productName: line.productName,
      price: Number(line.price),
      taxRate: Number(line.taxRate),
      sold,
      returned,
      remaining: Math.max(0, round6(sold - returned)),
      lineSubtotal: Number(line.lineSubtotal),
      lineTax: Number(line.lineTax),
      discount: Number(line.discountAmount ?? 0),
      refundedSubtotal: round2(earlier.reduce((sum, item) => sum + Number(item.lineSubtotal), 0)),
      refundedTax: round2(earlier.reduce((sum, item) => sum + Number(item.lineTax), 0)),
      refundedDiscount: round2(earlier.reduce((sum, item) => sum + Number(item.discountAmount ?? 0), 0)),
    };
  });
}

/**
 * Whether a return rung on `today` is past the market's window for refunding the tax (`windowDays`
 * from `/pos/context`; null where the market always refunds it; DO: 30 days, Reglamento 293-11,
 * arts. 8 and 28). Both are the company's calendar days, the ones the server decides on: a till whose
 * clock keeps another zone counted a day more or less.
 */
export function isLateReturn(soldOn: IsoDate, windowDays: number | null | undefined, today: IsoDate): boolean {
  return windowDays != null && daysBetween(soldOn, today) > windowDays;
}

/**
 * The refund the till previews, by the server's own rule: a line returned in part refunds its
 * price at the sale's rate, less its share of the line's discount, never beyond what is left of
 * the line; the rest of a line refunds exactly what is left of it; a late return refunds no tax.
 * The server recomputes it from the sale and its figure is the one printed.
 */
export function previewRefund(
  lines: readonly ReturnableLine[],
  quantities: ReadonlyMap<number, number>,
  late: boolean,
): { subtotal: number; tax: number; total: number } {
  let subtotal = 0;
  let tax = 0;
  for (const line of lines) {
    const quantity = round6(quantities.get(line.lineIndex) ?? 0);
    if (quantity <= 0 || quantity > line.remaining) continue;
    const subtotalLeft = round2(line.lineSubtotal - line.refundedSubtotal);
    const taxLeft = round2(line.lineTax - line.refundedTax);
    const discountLeft = Math.max(0, round2(line.discount - line.refundedDiscount));
    const whole = quantity === line.remaining;
    const share = whole ? discountLeft : Math.min(discountLeft, round2((line.discount * quantity) / line.sold));
    const lineSubtotal = Math.max(0, whole ? subtotalLeft : Math.min(subtotalLeft, round2(round2(line.price * quantity) - share)));
    subtotal += lineSubtotal;
    if (!late) tax += Math.max(0, whole ? taxLeft : Math.min(taxLeft, round2(lineSubtotal * line.taxRate)));
  }
  subtotal = round2(subtotal);
  tax = round2(tax);
  return { subtotal, tax, total: round2(subtotal + tax) };
}
