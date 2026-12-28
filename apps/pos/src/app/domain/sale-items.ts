import type { PosSaleItemPayload } from '../core/pos-api.service';
import type { PricedLine } from './cart';

/** A sale's lines as the server takes them: each with the discount it carries and its serials, if any. */
export function saleItems(lines: readonly PricedLine[]): PosSaleItemPayload[] {
  return lines.map(({ line, discount }) => ({
    productId: line.productId,
    productName: line.name,
    price: line.price,
    quantity: line.quantity,
    ...(discount > 0 ? { discountAmount: discount } : {}),
    ...(line.serials?.length ? { lots: line.serials.map((code) => ({ code, quantity: 1 })) } : {}),
  }));
}

/**
 * The same for a sale rung without the server: with what was charged stated too, because by the time
 * it is handed over the catalogue may say otherwise and the customer already has the ticket.
 */
export function offlineSaleItems(lines: readonly PricedLine[]): PosSaleItemPayload[] {
  return saleItems(lines).map((item, index) => ({
    ...item,
    taxRate: lines[index].line.taxRate,
    isService: lines[index].line.kind === 'SERVICE',
  }));
}
