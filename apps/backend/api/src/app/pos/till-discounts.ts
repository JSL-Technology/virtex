/**
 * A cashier's discount limit in basis points as the percentage a person reads: 1000 → 10, 1250 → 12.5.
 *
 * The limit is a whole number of basis points (an integer column with a 0–10000 check), so the
 * percentage has at most two decimals and nothing here rounds. Whether a discount is past it is
 * `exceedsDiscountLimit`, which the till applies too.
 */
export function bpsAsPercent(bps: number): number {
  return bps / 100;
}
