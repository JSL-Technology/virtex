import { roundToCurrency, sumInCurrency } from './money';

/** A line sold at the till: a unit price before tax, a quantity, and the rate the item bears. */
export interface RetailLineInput {
  unitPrice: number;
  quantity: number;
  /** As a fraction: 0.18 for 18 %. */
  taxRate: number;
}

export interface RetailLinePrice {
  subtotal: number;
  tax: number;
  total: number;
}

export interface RetailPrice {
  lines: RetailLinePrice[];
  subtotal: number;
  tax: number;
  total: number;
}

/**
 * A ticket priced the way the API's tax engine prices a document without discounts, excise or
 * service charge (ARQ-05): each line's base and tax rounded to the currency's minor units, every
 * total the sum of rounded parts.
 *
 * The till shows these figures and the server re-prices the sale through the engine; a parity
 * test in the API (`retail-pricing.parity.spec.ts`) holds the two to the same result, so a ticket
 * the cashier sees is a ticket the server accepts.
 */
export function priceRetailLines(lines: readonly RetailLineInput[], currencyCode: string): RetailPrice {
  const priced = lines.map((line) => {
    const subtotal = roundToCurrency(line.quantity * line.unitPrice, currencyCode);
    const tax = roundToCurrency(subtotal * line.taxRate, currencyCode);
    return { subtotal, tax, total: sumInCurrency([subtotal, tax], currencyCode) };
  });
  const subtotal = sumInCurrency(priced.map((line) => line.subtotal), currencyCode);
  const tax = sumInCurrency(priced.map((line) => line.tax), currencyCode);
  return { lines: priced, subtotal, tax, total: sumInCurrency([subtotal, tax], currencyCode) };
}
