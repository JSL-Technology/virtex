import { fromCents, toCents } from '../money/money';

/**
 * The limits of the rates people type as percentages, in percent — one declaration read by the
 * API's validation and by the forms (QA-009).
 *
 * Each side used to write its own: the API took a line discount up to 99.9999 %, the invoice form
 * up to 99 % and the quotation form up to 99.9999 % (now 99.99 % everywhere) — and the form reported its limit as «0.99»,
 * the fraction it stores, to a reader typing percentages. Rates travel as fractions (0.18 is
 * 18 %); `asFraction` gives the API's bound.
 */
export interface RateLimit {
  readonly min: number;
  readonly max: number;
}

export const RATE_LIMITS = {
  /** A discount, on a line or on the document: below 100 %, so something is still charged. */
  discount: { min: 0, max: 99.99 },
  /** A service charge (propina legal and the like). */
  serviceCharge: { min: 0, max: 50 },
  /** A tax or withholding rate. */
  tax: { min: 0, max: 100 },
} as const satisfies Record<string, RateLimit>;

/** The bound as the fraction the API receives: 99.99 % → 0.9999, exactly (ten-thousandths of a percent). */
export function asFraction(percent: number): number {
  return fromCents(toCents(percent, 4), 6);
}
