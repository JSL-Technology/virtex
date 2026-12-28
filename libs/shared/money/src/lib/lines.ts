/**
 * What a line of a document comes to: its amount, its discount, its tax, and what is given back of it.
 *
 * The till sells without a connection, so it has to know this by itself, and it had it written again
 * (audit of 27-dic-2026, FU-11); purchasing had it nine times (FU-44). One cent of difference between two
 * of those is a signed document that does not match its sale.
 *
 * Each figure is rounded to the currency's own decimals as it is born, and every total is a sum of
 * rounded figures: it is how the authorities check a document, line by line.
 */
import { allocate, currencyDecimals, roundToCurrency, sumInCurrency, toMinorUnits } from './currency';
import { AmountOutOfRangeError, multiplyAmount, percentageOf, roundAmount } from './money';
import { exceedsQuantity, quantityLeft, sameQuantity, sumQuantities, typedQuantity } from './quantity';

/** `quantity` of something at `unitPrice` each, in the currency of the document. */
export function lineAmount(quantity: number, unitPrice: number, currencyCode: string | null | undefined): number {
  return multiplyAmount(quantity, unitPrice, currencyDecimals(currencyCode));
}

/** The part of an amount a rate takes, the rate written as a fraction: a tax of 0.18, a discount, a withholding. */
export function shareOf(base: number, rate: number, currencyCode: string | null | undefined): number {
  return multiplyAmount(base, rate, currencyDecimals(currencyCode));
}

/** What a line states. */
export interface StatedLine {
  quantity: number;
  unitPrice: number;
  /** As a fraction; absent, the line carries no tax. */
  taxRate?: number | null;
  /** An amount off the line, before tax. */
  discount?: number | null;
}

/** What it comes to. */
export interface LineAmounts {
  /** Before the discount. */
  gross: number;
  discount: number;
  /** After the discount and before tax: what the tax is charged on. */
  subtotal: number;
  tax: number;
  total: number;
}

export function lineAmounts(line: StatedLine, currencyCode: string | null | undefined): LineAmounts {
  const gross = lineAmount(line.quantity, line.unitPrice, currencyCode);
  const discount = roundToCurrency(line.discount ?? 0, currencyCode);
  const subtotal = roundToCurrency(gross - discount, currencyCode);
  const tax = shareOf(subtotal, line.taxRate ?? 0, currencyCode);
  return { gross, discount, subtotal, tax, total: sumInCurrency([subtotal, tax], currencyCode) };
}

/** What a document comes to: the sum of its lines, each already rounded. */
export function documentAmounts(lines: readonly LineAmounts[], currencyCode: string | null | undefined): LineAmounts {
  const sum = (figure: keyof LineAmounts) => sumInCurrency(lines.map((line) => line[figure]), currencyCode);
  return { gross: sum('gross'), discount: sum('discount'), subtotal: sum('subtotal'), tax: sum('tax'), total: sum('total') };
}

// ── Of a form still being typed ──────────────────────────────────────────────────────────────────

/** A line as the controls of a form hold it. */
export type TypedLine = { [Figure in keyof StatedLine]?: unknown };

const NO_AMOUNTS: LineAmounts = Object.freeze({ gross: 0, discount: 0, subtotal: 0, tax: 0, total: 0 });

const typedNumber = (value: unknown): number => {
  const figure = Number(value);
  return Number.isFinite(figure) ? figure : 0;
};

/** What the form refuses to send has no amount to show meanwhile. */
function whileTyped(compute: () => LineAmounts): LineAmounts {
  try {
    return compute();
  } catch (error) {
    if (error instanceof AmountOutOfRangeError) return NO_AMOUNTS;
    throw error;
  }
}

/** What a line comes to while it is typed: what is not a number yet counts as nothing. Shown, never sent. */
export function typedLineAmounts(line: TypedLine, currencyCode: string | null | undefined): LineAmounts {
  return whileTyped(() =>
    lineAmounts(
      { quantity: typedQuantity(line.quantity), unitPrice: typedNumber(line.unitPrice), taxRate: typedNumber(line.taxRate), discount: typedNumber(line.discount) },
      currencyCode,
    ),
  );
}

/** What the document comes to meanwhile. */
export function typedDocumentAmounts(lines: readonly TypedLine[], currencyCode: string | null | undefined): LineAmounts {
  return whileTyped(() => documentAmounts(lines.map((line) => typedLineAmounts(line, currencyCode)), currencyCode));
}

// ── Discounts ────────────────────────────────────────────────────────────────────────────────────

/** A share of an amount, or an amount off it. */
export interface Discount {
  kind: 'percent' | 'amount';
  /** Percent: 0–100 (10 = 10 %). Amount: in the currency. */
  value: number;
}

/**
 * A discount as it is kept: a percentage above zero, of at most 100 and to the hundredth, or an amount
 * above zero. Anything else —nothing, a negative, what is not a number, a kind that is not known— is
 * no discount.
 */
export function grantedDiscount(discount: Discount | null | undefined, currencyCode: string | null | undefined): Discount | null {
  const value = Number(discount?.value);
  if (!discount || !Number.isFinite(value) || value <= 0) return null;
  if (discount.kind === 'percent') return { kind: 'percent', value: Math.min(100, roundAmount(value)) };
  const amount = discount.kind === 'amount' ? roundToCurrency(value, currencyCode) : 0;
  return amount > 0 ? { kind: 'amount', value: amount } : null;
}

/** What a discount takes off `amount`: never less than nothing, nor more than all of it. */
export function discountOff(discount: Discount | null | undefined, amount: number, currencyCode: string | null | undefined): number {
  const granted = grantedDiscount(discount, currencyCode);
  if (!granted || !(amount > 0)) return 0;
  const off = granted.kind === 'percent' ? percentageOf(amount, granted.value, currencyDecimals(currencyCode)) : granted.value;
  return Math.min(amount, off);
}

/** A line with the discount granted on it, still to be worked out. */
export interface DiscountedLine extends Omit<StatedLine, 'discount'> {
  discount?: Discount | null;
}

/**
 * Every line as it is charged: its own discount, then its share of the document's, then its tax.
 *
 * A percentage of the document comes off each line; an amount is spread over them in proportion to
 * what each comes to after its own, so the shares add up to it exactly.
 */
export function chargedLines(
  lines: readonly DiscountedLine[],
  document: Discount | null | undefined,
  currencyCode: string | null | undefined,
): LineAmounts[] {
  const own = lines.map((line) => {
    const gross = lineAmount(line.quantity, line.unitPrice, currencyCode);
    return { gross, discount: discountOff(line.discount, gross, currencyCode) };
  });
  const left = own.map(({ gross, discount }) => roundToCurrency(gross - discount, currencyCode));
  const shares =
    document?.kind === 'amount'
      ? allocate(discountOff(document, sumInCurrency(left, currencyCode), currencyCode), left.map((amount) => toMinorUnits(amount, currencyCode)), currencyCode)
      : left.map((amount) => discountOff(document, amount, currencyCode));
  return lines.map((line, index) =>
    lineAmounts({ ...line, discount: sumInCurrency([own[index].discount, shares[index]], currencyCode) }, currencyCode),
  );
}

/** Basis points in the whole: 10000 = 100 %. */
const WHOLE_BPS = 10_000;

/**
 * Whether a line's discount is more than a cashier grants on their own (INV-04). The limit is a share of
 * the line before the discount, in basis points: with 0 every discount exceeds it, with 10000 none.
 *
 * The allowance is rounded UP to the minor unit: a discount on the whole ticket reaches the server spread
 * over its lines, so one may carry a cent more than its exact share, and a ticket within the limit must
 * not be refused for that cent.
 */
export function exceedsDiscountLimit(line: Pick<LineAmounts, 'gross' | 'discount'>, limitBps: number, currencyCode: string | null | undefined): boolean {
  const discount = toMinorUnits(line.discount, currencyCode);
  if (discount <= 0) return false;
  return discount > Math.ceil((toMinorUnits(line.gross, currencyCode) * Math.max(0, Math.min(WHOLE_BPS, limitBps))) / WHOLE_BPS);
}

// ── Returns ──────────────────────────────────────────────────────────────────────────────────────

/** A line that was sold, as it was charged. */
export interface SoldLine {
  quantity: number;
  unitPrice: number;
  taxRate: number;
  discount: number;
  subtotal: number;
  tax: number;
}

/** What a return gives back of a line, and what those before it gave back altogether. */
export interface ReturnedPart {
  quantity: number;
  discount: number;
  subtotal: number;
  tax: number;
}

/** What a return of nothing gives back. */
export const NOTHING_RETURNED: ReturnedPart = Object.freeze({ quantity: 0, discount: 0, subtotal: 0, tax: 0 });

/**
 * What `quantity` units given back refund, or null when that many are not left to give back.
 *
 * The units are refunded at what was paid for them: their price less their share of the line's
 * discount. The last ones take what is left of the line, so the returns of a line never add up to a
 * cent more, or less, than it took. A return past the time its market gives refunds no tax.
 */
export function refundOf(
  sold: SoldLine,
  before: ReturnedPart,
  quantity: number,
  refundsTax: boolean,
  currencyCode: string | null | undefined,
): ReturnedPart | null {
  const remaining = quantityLeft(sold.quantity, before.quantity);
  if (exceedsQuantity(quantity, remaining)) return null;
  const left = (figure: 'discount' | 'subtotal' | 'tax') => Math.max(0, roundToCurrency(sold[figure] - before[figure], currencyCode));
  if (sameQuantity(quantity, remaining)) {
    return { quantity: remaining, discount: left('discount'), subtotal: left('subtotal'), tax: refundsTax ? left('tax') : 0 };
  }
  const discount = Math.min(left('discount'), roundToCurrency((sold.discount * quantity) / sold.quantity, currencyCode));
  const amounts = lineAmounts({ quantity, unitPrice: sold.unitPrice, taxRate: sold.taxRate, discount }, currencyCode);
  const subtotal = Math.max(0, Math.min(left('subtotal'), amounts.subtotal));
  return { quantity, discount, subtotal, tax: refundsTax ? Math.min(left('tax'), shareOf(subtotal, sold.taxRate, currencyCode)) : 0 };
}

/** The figures of a line of a till sale, or of a return of it, as both are kept. */
export interface KeptAmounts {
  price: number;
  quantity: number;
  taxRate: number;
  discountAmount?: number | null;
  lineSubtotal: number;
  lineTax: number;
}

/** A line of a kept sale, for working out what a return of it gives back. */
export function soldLine(kept: KeptAmounts): SoldLine {
  const { quantity, discount, subtotal, tax } = returnedPart(kept);
  return { quantity, unitPrice: Number(kept.price), taxRate: Number(kept.taxRate), discount, subtotal, tax };
}

/** What a line of a kept return gave back. */
export function returnedPart(kept: Omit<KeptAmounts, 'price' | 'taxRate'>): ReturnedPart {
  return {
    quantity: Number(kept.quantity),
    discount: Number(kept.discountAmount ?? 0),
    subtotal: Number(kept.lineSubtotal),
    tax: Number(kept.lineTax),
  };
}

/** What several returns of a line gave back altogether. */
export function returnedAltogether(parts: readonly ReturnedPart[], currencyCode: string | null | undefined): ReturnedPart {
  const sum = (figure: 'discount' | 'subtotal' | 'tax') => sumInCurrency(parts.map((part) => part[figure]), currencyCode);
  return { quantity: sumQuantities(parts.map((part) => part.quantity)), discount: sum('discount'), subtotal: sum('subtotal'), tax: sum('tax') };
}

// ── Prices by quantity ───────────────────────────────────────────────────────────────────────────

/**
 * The price of a list from the largest minimum the quantity reaches. Below the smallest, none: a list
 * that starts at 12 units says nothing about the price of one.
 */
export function priceBreakAt<Break extends { minQuantity: number }>(breaks: readonly Break[] | null | undefined, quantity: number): Break | null {
  let best: Break | null = null;
  for (const candidate of breaks ?? []) {
    if (!exceedsQuantity(candidate.minQuantity, quantity) && (!best || candidate.minQuantity > best.minQuantity)) best = candidate;
  }
  return best;
}
