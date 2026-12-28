/**
 * How many decimals the amounts of a currency have, and the arithmetic that depends on it.
 *
 * Four places had their own list of the currencies without cents (audit of 27-dic-2026, FU-36), and the
 * till had none: it charged a Chilean sale of 990 pesos at 1,178.10. The list is here, below
 * whoever computes, so the server, the web and the till cannot disagree on it.
 */
import { convert, fromCents, roundAmount, sumAmounts, toCents } from './money';

/** ISO 4217, table A.1: the currencies whose minor unit is not the hundredth. */
const OTHER_THAN_TWO: Readonly<Record<string, number>> = {
  BIF: 0, CLP: 0, DJF: 0, GNF: 0, ISK: 0, JPY: 0, KMF: 0, KRW: 0, PYG: 0, RWF: 0, UGX: 0, UYI: 0, VND: 0, VUV: 0, XAF: 0, XOF: 0, XPF: 0,
  BHD: 3, IQD: 3, JOD: 3, KWD: 3, LYD: 3, OMR: 3, TND: 3,
  CLF: 4, UYW: 4,
};

/** Decimals of an amount in `currencyCode`; two for one that is not known yet. */
export function currencyDecimals(currencyCode: string | null | undefined): number {
  return OTHER_THAN_TWO[(currencyCode ?? '').toUpperCase()] ?? 2;
}

/** Integer minor units of `currencyCode`: CLP and PYG have none, the dinars have three. */
export function toMinorUnits(amount: number, currencyCode: string | null | undefined): number {
  return toCents(amount, currencyDecimals(currencyCode));
}

/** Minor units of `currencyCode` back to a unit amount. */
export function fromMinorUnits(minor: number, currencyCode: string | null | undefined): number {
  return fromCents(minor, currencyDecimals(currencyCode));
}

/**
 * Round to the number of decimals the currency is actually expressed in: what makes the printed
 * document, the ledger entry, the QR code and the transmitted XML carry the same number.
 */
export function roundToCurrency(value: number, currencyCode: string | null | undefined): number {
  return roundAmount(value, currencyDecimals(currencyCode));
}

/** Whether two amounts are the same one in the currency: 0.1 + 0.2 is 0.3, and a peso apart is not. */
export function sameAmount(one: number, other: number, currencyCode: string | null | undefined): boolean {
  return toMinorUnits(one, currencyCode) === toMinorUnits(other, currencyCode);
}

/** Sum a column of amounts in one currency, in that currency's minor units. */
export function sumInCurrency(amounts: readonly number[], currencyCode: string | null | undefined): number {
  return sumAmounts(amounts, currencyDecimals(currencyCode));
}

/** Convert into `targetCurrency` at `rate`, rounded to that currency's minor unit. */
export function convertToCurrency(amount: number, rate: number, targetCurrency: string): number {
  return convert(amount, rate, currencyDecimals(targetCurrency));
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
export function allocate(total: number, weights: readonly number[], currencyCode: string | null | undefined): number[] {
  const totalMinor = toMinorUnits(total, currencyCode);
  const weightSum = weights.reduce((sum, weight) => sum + weight, 0);
  if (totalMinor === 0 || weightSum === 0) return weights.map(() => 0);

  const exact = weights.map((weight) => (totalMinor * weight) / weightSum);
  const allocated = exact.map((value) => Math.floor(value));
  let residue = totalMinor - allocated.reduce((sum, value) => sum + value, 0);

  // Largest remainder first; ties broken by position so the allocation is deterministic.
  const order = exact
    .map((value, index) => ({ index, remainder: value - allocated[index] }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (const { index } of order) {
    if (residue <= 0) break;
    allocated[index] += 1;
    residue -= 1;
  }
  return allocated.map((minor) => fromMinorUnits(minor, currencyCode));
}
