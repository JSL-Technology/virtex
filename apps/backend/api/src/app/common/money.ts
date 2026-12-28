import {
  convert,
  fromCents,
  roundAmount,
  sumAmounts,
  toCents,
} from '@virtex/shared/money';
import { minorUnitsFor } from '../currencies/currency-catalogue';

/**
 * Money arithmetic for the ledger: the product's one implementation (`@virtex/shared/money`, which
 * says why it works in integer minor units and rounds half away from zero), and the forms that take
 * an ISO 4217 code, whose decimals only the server's currency catalogue knows.
 */
export {
  MoneyError,
  convert,
  exceedsQuantity,
  fromCents,
  isWholeQuantity,
  multiplyAmount,
  percentageOf,
  quantityLeft,
  quantityProblem,
  requireFiniteAmount,
  roundAmount,
  roundExchangeRate,
  roundFraction,
  roundQuantity,
  roundRatio,
  roundUnitPrice,
  sameFraction,
  sameQuantity,
  sameUnitPrice,
  sumAmounts,
  sumQuantities,
  unitPriceProblem,
  toCents,
  toFraction,
  toPercent,
} from '@virtex/shared/money';

// ─────────────────────────────────────────────────────────────────────────────
// Currency-aware forms. Prefer these wherever an ISO code is in scope.
// ─────────────────────────────────────────────────────────────────────────────

/** Integer minor units of `currencyCode`: CLP and PYG have none, the dinars have three. */
export function toMinorUnits(amount: number, currencyCode: string): number {
  return toCents(amount, minorUnitsFor(currencyCode));
}

/** Minor units of `currencyCode` back to a unit amount. */
export function fromMinorUnits(minor: number, currencyCode: string): number {
  return fromCents(minor, minorUnitsFor(currencyCode));
}

/**
 * Round to the number of decimals the currency is actually expressed in.
 *
 * This is the function the tax engine, the e-CF builders and the fiscal reports all call. It used
 * to live in `sales-tax.engine.ts` with a different tie-breaking rule from the ledger's; having one
 * implementation is what guarantees the printed document, the ledger entry, the QR code and the
 * transmitted XML carry the same number.
 */
export function roundToCurrency(value: number, currencyCode: string): number {
  return roundAmount(value, minorUnitsFor(currencyCode));
}

/** Sum a column of amounts in one currency, in that currency's minor units. */
export function sumInCurrency(
  amounts: readonly number[],
  currencyCode: string,
): number {
  return sumAmounts(amounts, minorUnitsFor(currencyCode));
}

/** Convert into `targetCurrency` at `rate`, rounded to that currency's minor unit. */
export function convertToCurrency(
  amount: number,
  rate: number,
  targetCurrency: string,
): number {
  return convert(amount, rate, minorUnitsFor(targetCurrency));
}

/**
 * Distribute `total` across `weights` so the parts sum back to `total` exactly.
 *
 * A document-level discount, a freight charge apportioned over lines, a tax base allocated across
 * buckets: rounding each share independently leaves a residue of a minor unit or two, and dropping
 * it is how an invoice total stops matching the sum of its lines. The largest-remainder method
 * hands the residue to the shares that lost the most to rounding, so the result is both exact and
 * stable — the same inputs always produce the same allocation.
 *
 * Returns amounts in units of `currencyCode`, in the order of `weights`. A zero total, or weights
 * that sum to zero, allocates zero to every share rather than dividing by zero.
 */
export function allocate(
  total: number,
  weights: readonly number[],
  currencyCode: string,
): number[] {
  const scale = minorUnitsFor(currencyCode);
  const totalMinor = toCents(total, scale);
  if (weights.length === 0) return [];

  const weightSum = weights.reduce((sum, weight) => sum + weight, 0);
  if (totalMinor === 0 || weightSum === 0) return weights.map(() => 0);

  const exact = weights.map((weight) => (totalMinor * weight) / weightSum);
  const floors = exact.map((value) => Math.floor(value));
  let residue = totalMinor - floors.reduce((sum, value) => sum + value, 0);

  // Largest remainder first; ties broken by position so the allocation is deterministic.
  const order = exact
    .map((value, index) => ({ index, remainder: value - floors[index] }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);

  const allocated = [...floors];
  for (let i = 0; residue > 0 && i < order.length; i += 1) {
    allocated[order[i].index] += 1;
    residue -= 1;
  }
  // A negative total (a credit note's discount) leaves residue negative; take from the smallest
  // remainders instead, walking the same deterministic order backwards.
  for (let i = order.length - 1; residue < 0 && i >= 0; i -= 1) {
    allocated[order[i].index] -= 1;
    residue += 1;
  }

  return allocated.map((minor) => fromCents(minor, scale));
}
