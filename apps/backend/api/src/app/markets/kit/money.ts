import {
  roundAmount as roundExact,
  toCents as toCentsExact,
} from '../../common/money';
/**
 * Rounding, for a market package that computes: two decimals, half away from zero, on the exact
 * decimal — `common/money`'s own rule, delegated rather than copied.
 *
 * A market package depends on no BUSINESS module (docs/ARQUITECTURA_MERCADOS.md §2.4); `common` is
 * platform like `markets` itself. The copy that lived here used `Math.round(x × 100 + ε)`, which
 * reads binary noise as a decimal (1.005 is stored as 1.00499… and rounded to 1.00) and could round
 * a market's return file differently from the ledger it reports (audit 2026-12-13 mission, A-01).
 */
export function roundAmount(value: number): number {
  return roundExact(Number(value ?? 0));
}

/** A unit price, which carries more decimals than an amount. */
export function roundUnitPrice(value: number): number {
  return roundExact(value, 6);
}

/** An amount in integer cents, by the same rule: what a market compares or prints as whole cents. */
export function toCents(value: number): number {
  return toCentsExact(Number(value ?? 0));
}

/** A total spread over its parts, which add back up to it to the cent; a rate as a percentage and as a fraction. */
export { allocate, toFraction, toPercent } from '../../common/money';
