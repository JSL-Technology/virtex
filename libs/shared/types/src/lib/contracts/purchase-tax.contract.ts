/**
 * What a purchase document comes to, priced by the tax engine (ARQ-05).
 *
 * The API computes it — per line rounded to the currency's minor units, totals summed from the
 * rounded parts, every rate checked against what is in force on the document's date — and the
 * purchasing forms show it. A form never sums a purchase of its own.
 */

/** A line of a purchasing document: an order, a supplier's quote, an agreement, a bill. */
export interface PurchaseTaxLineInput {
  quantity: number;
  unitPrice: number;
  /**
   * The tax in the company's catalogue the line bears. When given, the rate is the catalogue's,
   * and `taxRate` — if also sent — must agree with it.
   */
  taxId?: string | null;
  /** The rate as a fraction, when no catalogue tax is named. Checked against the rates in force. */
  taxRate?: number | null;
}

export interface PurchaseTaxLine {
  /** quantity × unitPrice, rounded to the currency. */
  amount: number;
  taxRate: number;
  taxId: string | null;
  taxAmount: number;
}

export interface PurchaseTaxResult {
  lines: PurchaseTaxLine[];
  subtotal: number;
  taxTotal: number;
  total: number;
}

/** `POST procurement/orders/preview` and `POST accounts-payable/preview`. */
export interface PurchaseTaxPreviewRequest {
  /** ISO date; the company's today when omitted. */
  date?: string;
  /** ISO 4217; the books currency when omitted. */
  currencyCode?: string;
  lines: PurchaseTaxLineInput[];
}
