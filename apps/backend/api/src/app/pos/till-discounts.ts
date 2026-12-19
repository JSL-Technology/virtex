import { toCents } from '../common/money';

/** Basis points in the whole: 10000 bps = 100 %. */
const WHOLE_BPS = 10_000;

/**
 * Whether a line's discount is more than a cashier grants on their own (audit 2026-11-07, INV-04).
 *
 * The company's limit is a share of the line's amount before the discount, in basis points. It is
 * compared in cents, with the cashier's allowance rounded UP to the cent: a discount on the whole
 * ticket reaches the server spread over its lines to the cent, so a line may carry a cent more than
 * its exact share, and a ticket discount within the limit must not be refused for that cent.
 *
 * - `discount`, `gross`: amounts in the currency, the discount off the gross.
 * - `limitBps`: 0 to 10000. With 0 every discount exceeds it; with 10000 none does.
 */
export function exceedsCashierDiscountLimit(discount: number, gross: number, limitBps: number): boolean {
  const discountCents = toCents(discount);
  if (discountCents <= 0) return false;
  const allowanceCents = Math.ceil((toCents(gross) * Math.max(0, Math.min(WHOLE_BPS, limitBps))) / WHOLE_BPS);
  return discountCents > allowanceCents;
}

/**
 * A limit in basis points as the percentage a person reads: 1000 → 10, 1250 → 12.5.
 *
 * The limit is a whole number of basis points (an integer column with a 0–10000 check), so the
 * percentage has at most two decimals and nothing here rounds.
 */
export function bpsAsPercent(bps: number): number {
  return bps / 100;
}
