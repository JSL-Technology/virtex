/**
 * Money arithmetic. The only place in the product that rounds an amount.
 *
 * ## Why integer minor units
 *
 * The balance check used to be `Math.abs(totalDebit - totalCredit) > 0.01`, which is wrong twice
 * over. It accepts a real one-cent imbalance, so a ledger could be posted permanently out of
 * balance by a cent per entry and nothing would ever report it. And because `NaN > 0.01` is
 * `false`, it accepts an entry whose totals are not numbers at all — which is how a debit of
 * `"01500.00200.00"`, produced by string concatenation over untransformed `numeric` columns, was
 * accepted as balanced.
 *
 * Summing in integer minor units removes both. Every amount a ledger deals in is a whole number of
 * minor units, integers up to 2^53 are exact in IEEE-754, and an exact comparison against zero
 * replaces a tolerance that was hiding errors rather than absorbing them.
 *
 * Note what is *not* claimed: a decimal amount is **not** exactly representable in a double.
 * `1180.10` is not; `0.1 + 0.2` is not `0.3`. What is exact is the integer that results from
 * scaling and rounding it. Every operation here therefore converts to integer minor units, works
 * there, and converts back exactly once. Nothing accumulates in units.
 *
 * ## One rounding convention
 *
 * **Half away from zero**, everywhere, for every currency. It is the rule tax authorities state,
 * and it is the only convention under which a credit and the debit that mirrors it come out the
 * same size: `Math.round` breaks ties toward +Infinity, so it turns 0.005 into 0.01 and -0.005
 * into -0.00, and a reversal then fails to reverse.
 *
 * There used to be eight other implementations of this — `roundToCurrency` in the tax engine and
 * six copies of `round2`, all spelled `Math.round((value + Number.EPSILON) * 100) / 100`. That
 * idiom is inert: `Number.EPSILON` is 2.22e-16 while the ulp of a value of order 1000 is 2.27e-13,
 * so the addition changes nothing at any magnitude money is measured in. It also rounds half
 * toward +Infinity, so the ledger and the e-CF XML rounded the same negative amount two different
 * ways. All of them now delegate here.
 *
 * ## Shared by the server and its clients
 *
 * It was the API's alone, and each client rounded with the idiom above. The till therefore showed
 * RD$2.38 of tax on an article of RD$13.25 where the server charges RD$2.39: one price in 250 at
 * 18 % could not be sold, because the server refuses a sale whose customer was shown another
 * amount. A till that signs an e-CF by itself cannot be a cent off either.
 *
 * ## Scale
 *
 * Every function here takes an explicit scale; the API's `common/money` adds the forms that take an
 * ISO 4217 code. Prefer those where a currency is in scope: Chilean and
 * Paraguayan amounts carry no decimals and rounding them to two produces totals the SII and the
 * SET reject, and the three-decimal dinars exist. The ledger's own columns are `scale: 2`, so
 * `scale` defaults to 2 where no currency is in scope — that is a storage fact, not a currency one.
 */

/** The largest amount this module handles exactly: 2^53 minor units, about 90 trillion units. */
const MAX_SAFE_MINOR = Number.MAX_SAFE_INTEGER;

export class MoneyError extends Error {}

/** Figures that come to more than this module, or a column, can hold: each may be valid by itself. */
export class AmountOutOfRangeError extends MoneyError {}

/**
 * A finite number, or a throw.
 *
 * Every amount entering the ledger passes through here. `NaN`, `Infinity`, `null`, `undefined` and
 * strings that do not parse are rejected at the boundary rather than propagating into a total that
 * silently compares false against every threshold.
 */
export function requireFiniteAmount(value: unknown, field: string): number {
  // `Number(null)` and `Number('')` are both 0, which is finite — so a missing amount would pass a
  // finiteness check and be booked as zero. An absent figure is not a zero figure.
  if (value === null || value === undefined || value === '') {
    throw new MoneyError(`${field} is required`);
  }
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed)) {
    throw new MoneyError(
      `${field} must be a finite number, received ${JSON.stringify(value)}`,
    );
  }
  if (Math.abs(parsed) * 100 > MAX_SAFE_MINOR) {
    throw new AmountOutOfRangeError(`${field} exceeds the representable range`);
  }
  return parsed;
}

/**
 * A finite double as an exact decimal: `digits × 10^exponent`, sign carried by `digits`.
 *
 * ## Why 15 significant digits
 *
 * A double guarantees 15 significant decimal digits; everything past that is binary noise. The
 * product `1.25 * 0.18` is stored as 0.22499999999999998 — the true 0.225 minus one ulp — and
 * rounding THAT half away from zero gives 0.22 where every tax authority expects 0.23 (audit
 * 2026-10-31, IMP-01: 42 call sites rounded such products). Reading the value back at 15
 * significant digits recovers the decimal the arithmetic meant, and the rounding then happens on
 * integers, where it is exact. Amounts are bounded well below 15 significant digits of minor units
 * by `requireFiniteAmount`, so nothing an amount legitimately carries is lost.
 */
function exactDecimal(value: number): { digits: bigint; exponent: number } {
  if (!Number.isFinite(value)) throw new MoneyError(`Not a finite amount: ${value}`);
  if (value === 0) return { digits: 0n, exponent: 0 };
  // toExponential(14) = one digit, a point and fourteen more: fifteen significant digits.
  const [mantissa, exp] = value.toExponential(14).split('e');
  const negative = mantissa.startsWith('-');
  const digitString = mantissa.replace('-', '').replace('.', '');
  const digits = BigInt(digitString) * (negative ? -1n : 1n);
  return { digits, exponent: Number(exp) - 14 };
}

/** Round `digits × 10^exponent` to an integer count of `10^-scale`, half away from zero. */
function roundToScale(decimal: { digits: bigint; exponent: number }, scale: number): bigint {
  const shift = decimal.exponent + scale;
  if (shift >= 0) return decimal.digits * 10n ** BigInt(shift);
  const divisor = 10n ** BigInt(-shift);
  const negative = decimal.digits < 0n;
  const magnitude = negative ? -decimal.digits : decimal.digits;
  let quotient = magnitude / divisor;
  const remainder = magnitude % divisor;
  if (remainder * 2n >= divisor) quotient += 1n;
  return negative ? -quotient : quotient;
}

function toSafeNumber(minor: bigint): number {
  if (minor > BigInt(MAX_SAFE_MINOR) || minor < -BigInt(MAX_SAFE_MINOR)) {
    throw new AmountOutOfRangeError('Amount exceeds the representable range');
  }
  const result = Number(minor);
  return result === 0 ? 0 : result;
}

/** Integer minor units, rounded half away from zero — the rule every tax authority states. */
export function toCents(amount: number, scale = 2): number {
  return toSafeNumber(roundToScale(exactDecimal(amount), scale));
}

/**
 * `a × b` rounded to `scale` decimals, computed exactly.
 *
 * For products whose exact value has more than fifteen significant digits — an amount in the
 * hundreds of thousands times a six-decimal exchange rate — where even the 15-digit reading of the
 * double product could land a tie on the wrong side. Each operand is read exactly (as above) and
 * multiplied as integers, so the only rounding is the final one.
 */
export function multiplyAmount(a: number, b: number, scale = 2): number {
  const x = exactDecimal(a);
  const y = exactDecimal(b);
  const product = { digits: x.digits * y.digits, exponent: x.exponent + y.exponent };
  return fromCents(toSafeNumber(roundToScale(product, scale)), scale);
}

/** `base × percent / 100`, exactly: the tax on a base at a rate written as a percentage (18 → 18 %). */
export function percentageOf(base: number, percent: number, scale = 2): number {
  const x = exactDecimal(base);
  const y = exactDecimal(percent);
  const product = { digits: x.digits * y.digits, exponent: x.exponent + y.exponent - 2 };
  return fromCents(toSafeNumber(roundToScale(product, scale)), scale);
}

/** The decimals a rate written as a fraction keeps: a percentage with up to six of its own. */
const FRACTION_SCALE = 8;

/**
 * 18 → 0.18: a rate as a person writes it, into the fraction the product keeps. `0.35 / 100` is
 * 0.0034999999999999996, and a rate compared or shown before a column rounds it is then another one.
 */
export function toFraction(percent: number): number {
  return percentageOf(1, percent, FRACTION_SCALE);
}

/** 0.18 → 18, without the 7.000000000000001 of `0.07 * 100`. */
export function toPercent(fraction: number): number {
  return multiplyAmount(fraction, 100, FRACTION_SCALE - 2);
}

/** A fraction as the product compares it, without what a multiplication or a division leaves behind. */
export function roundFraction(fraction: number): number {
  return roundAmount(fraction, FRACTION_SCALE);
}

/** Whether two rates are the same one: `1.18 - 1` is not 0.18 until it is rounded. */
export function sameFraction(one: number, other: number): boolean {
  return roundFraction(one) === roundFraction(other);
}

/** Whether a rate is one of these. */
export function isAmongRates(rates: readonly number[], rate: number): boolean {
  return rates.some((known) => sameFraction(known, rate));
}

/** A proportion read as a percentage with two decimals: how much of a budget is spent. */
export function roundRatio(ratio: number): number {
  return roundAmount(ratio, 4);
}

/** An exchange rate as it is stored, with six decimals. */
export function roundExchangeRate(rate: number): number {
  return roundAmount(rate, 6);
}

/**
 * Back to a unit amount with exactly `scale` decimals.
 *
 * Normalises negative zero. IEEE-754 keeps the sign through `-0 / 100`, and `Object.is(-0, 0)` is
 * false, so a zero balance produced by a subtraction compares unequal to a zero produced by a
 * literal — which reads as a difference in a report that is asserting there is none.
 */
export function fromCents(cents: number, scale = 2): number {
  const amount = cents / 10 ** scale;
  return amount === 0 ? 0 : amount;
}

/** An amount snapped to the currency's minor unit, so no unrounded product reaches a column. */
export function roundAmount(amount: number, scale = 2): number {
  return fromCents(toCents(amount, scale), scale);
}

/** Sum in minor units, so a long column of amounts cannot accumulate binary drift. */
export function sumAmounts(amounts: readonly number[], scale = 2): number {
  return fromCents(
    amounts.reduce((total, amount) => total + toCents(amount, scale), 0),
    scale,
  );
}

/**
 * Convert `amount` from a currency into the ledger's currency at `rate`, rounded to the minor unit.
 *
 * `rate` is always expressed as "units of the target currency for one unit of the source", so the
 * conversion is a multiplication and the direction cannot be read backwards. A rate stored the
 * other way round must be inverted by its caller before it gets here — which is the mistake this
 * signature exists to make visible.
 */
export function convert(amount: number, rate: number, scale = 2): number {
  return multiplyAmount(amount, rate, scale);
}

/**
 * An amount a form is still being typed into, rounded for display: what is not a number yet counts
 * as zero, and one past the exact range is left as typed for the form's own limits to refuse.
 */
export function roundTyped(value: unknown, scale = 2): number {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return 0;
  return Math.abs(amount) * 10 ** scale > MAX_SAFE_MINOR ? amount : roundAmount(amount, scale);
}
