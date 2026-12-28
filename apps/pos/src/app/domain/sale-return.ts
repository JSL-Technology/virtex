import { daysBetween, type IsoDate } from '@virtex/shared/formats';
import {
  type ReturnedPart,
  type SoldLine,
  quantityLeft,
  refundOf,
  returnedAltogether,
  returnedPart,
  roundQuantity,
  soldLine,
  sumInCurrency,
} from '@virtex/shared/money';

import type { PosSale, PosSaleReturn } from '../core/pos-api.service';

/** A line of the sale as the return dialog offers it. */
export interface ReturnableLine {
  lineIndex: number;
  productName: string;
  /** As it was charged. */
  sold: SoldLine;
  /** What earlier returns of the same sale gave back of it. */
  returned: ReturnedPart;
  /** The units left to give back. */
  remaining: number;
}

/** Each line of the sale with what earlier returns already took back. */
export function returnableLines(sale: PosSale, previous: readonly PosSaleReturn[], currency: string | null): ReturnableLine[] {
  return (sale.items ?? []).map((line, lineIndex) => {
    const earlier = previous.flatMap((saleReturn) => saleReturn.items.filter((item) => item.lineIndex === lineIndex));
    const sold = soldLine(line);
    const returned = returnedAltogether(earlier.map(returnedPart), currency);
    return { lineIndex, productName: line.productName, sold, returned, remaining: quantityLeft(sold.quantity, returned.quantity) };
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
 * The refund the till previews, by the server's own rule (`refundOf`); a late return refunds no tax.
 * The server recomputes it from the sale and its figure is the one printed.
 */
export function previewRefund(
  lines: readonly ReturnableLine[],
  quantities: ReadonlyMap<number, number>,
  late: boolean,
  currency: string | null,
): { subtotal: number; tax: number; total: number } {
  const parts = lines.flatMap((line) => {
    const quantity = roundQuantity(quantities.get(line.lineIndex) ?? 0);
    return (quantity > 0 && refundOf(line.sold, line.returned, quantity, !late, currency)) || [];
  });
  const { subtotal, tax } = returnedAltogether(parts, currency);
  return { subtotal, tax, total: sumInCurrency([subtotal, tax], currency) };
}
