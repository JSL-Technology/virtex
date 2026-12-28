import { roundAmount } from './money';

/**
 * How much of a thing there is, and what one of it costs. The only place that says with how many
 * decimals, from which size on it is something, and when two of them are the same.
 *
 * ## Why there is no tolerance
 *
 * Everything the product stores of a quantity has six decimals, so two of them differ by a
 * millionth at least, or not at all. Each module compared them with a tolerance of its own, though:
 * 1e-9 in the warehouse, 1e-7 at the till, 1e-6 in purchasing. A millionth of a kilogram left on an
 * order was nothing to receive for purchasing and stock still due for the warehouse. Here the
 * difference is rounded to those six decimals, and what remains is exact.
 */

/** The decimals a quantity and a price per unit are stored with: `numeric(18,6)`. */
const SCALE = 6;

/** The most a document can carry of something: under a billion, a double keeps the six decimals exactly. */
export const LARGEST_QUANTITY = 999_999_999;

/** The most one of it can cost: what `numeric(18,6)` holds. */
export const LARGEST_UNIT_PRICE = 999_999_999_999;

/**
 * Six decimals, half away from zero. Past nine billion a double no longer holds the sixth, and the
 * fifteen digits it does hold are the number: a price in guaraníes gets there, and is not an error.
 */
function toScale(value: number): number {
  return Number.isFinite(value) && Math.abs(value) * 10 ** SCALE > Number.MAX_SAFE_INTEGER
    ? Number(value.toPrecision(15))
    : roundAmount(value, SCALE);
}

/** A quantity as it is stored. Throws on what is not a number. */
export function roundQuantity(value: number): number {
  return toScale(value);
}

/** A price or a cost per unit, as it is stored: 1 of 3 for 10.00 costs 3.333333, not 3.33. */
export function roundUnitPrice(value: number): number {
  return toScale(value);
}

/** A quantity a form is still being typed into: what is not a number yet counts as none. */
export function typedQuantity(value: unknown): number {
  const quantity = Number(value);
  return Number.isFinite(quantity) ? roundQuantity(quantity) : 0;
}

export function sumQuantities(quantities: Iterable<number>): number {
  let total = 0;
  for (const quantity of quantities) total = roundQuantity(total + quantity);
  return total;
}

/** What is left of a quantity after taking another: none, when more than all of it was taken. */
export function quantityLeft(quantity: number, taken: number): number {
  return Math.max(0, roundQuantity(quantity - taken));
}

/** Whether a quantity is over another, by a millionth at least. */
export function exceedsQuantity(quantity: number, limit: number): boolean {
  return roundQuantity(quantity - limit) > 0;
}

export function sameQuantity(one: number, other: number): boolean {
  return roundQuantity(one - other) === 0;
}

/** Whether it counts whole things: what is followed by serial number has no halves. */
export function isWholeQuantity(quantity: number): boolean {
  return Number.isInteger(roundQuantity(quantity));
}

/** Whether two prices per unit are the same one. */
export function sameUnitPrice(one: number, other: number): boolean {
  return roundUnitPrice(one) === roundUnitPrice(other);
}

/**
 * What a field takes: more than none, as almost every quantity; from none, what was counted or
 * received, and a price; or a change, which goes in or comes out by its sign.
 */
export type FigureRange = 'some' | 'from-none' | 'change';

/** Why a figure cannot go on a document. */
export type FigureProblem = 'notNumber' | 'notPositive' | 'negative' | 'tooLarge' | 'tooFine';

function problemOf(value: unknown, range: FigureRange, largest: number): FigureProblem | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'notNumber';
  if (range === 'some' && value <= 0) return 'notPositive';
  if (range === 'from-none' && value < 0) return 'negative';
  if (Math.abs(value) > largest) return 'tooLarge';
  return toScale(value) === value ? null : 'tooFine';
}

/** What is wrong with a quantity, or nothing: the server asks it of a request, and a form of its field. */
export function quantityProblem(value: unknown, range: FigureRange = 'some'): FigureProblem | null {
  return problemOf(value, range, LARGEST_QUANTITY);
}

/** What is wrong with a price or a cost per unit, or nothing. What is given away is worth zero. */
export function unitPriceProblem(value: unknown, range: FigureRange = 'from-none'): FigureProblem | null {
  return problemOf(value, range, LARGEST_UNIT_PRICE);
}

/** The rule of a form field, with the shape of an Angular validator without needing Angular. */
type FieldRule = (field: { readonly value: unknown }) => Record<string, unknown> | null;

/** Each problem as the error Angular's own rules give, so that a form words them all in one place. */
function fieldRule(problem: (value: unknown) => FigureProblem | null, largest: number): FieldRule {
  const errors: Readonly<Record<FigureProblem, Record<string, unknown>>> = {
    notNumber: { notNumber: true },
    notPositive: { notPositive: true },
    negative: { min: { min: 0 } },
    tooLarge: { max: { max: largest } },
    tooFine: { tooFine: true },
  };
  // A blank field passes: that it must be filled in is another rule.
  return ({ value }) => {
    if (value === null || value === undefined || value === '') return null;
    const found = problem(typeof value === 'string' ? Number(value) : value);
    return found && errors[found];
  };
}

export const quantityField = (range: FigureRange = 'some'): FieldRule =>
  fieldRule((value) => quantityProblem(value, range), LARGEST_QUANTITY);

export const unitPriceField = (range: FigureRange = 'from-none'): FieldRule =>
  fieldRule((value) => unitPriceProblem(value, range), LARGEST_UNIT_PRICE);
