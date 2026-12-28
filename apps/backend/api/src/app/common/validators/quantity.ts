import { ValidateBy, type ValidationArguments, type ValidationOptions } from 'class-validator';
import {
  type FigureProblem,
  type FigureRange,
  LARGEST_QUANTITY,
  LARGEST_UNIT_PRICE,
  quantityProblem,
  unitPriceProblem,
} from '@virtex/shared/money';

/**
 * A quantity, and a price per unit, as decorators of a request: the same question the form asks of its
 * field (`quantityField`), so what the screen admits is what the server accepts.
 *
 * ## Why not `@IsNumber({ maxDecimalPlaces: 6 })` and `@Min(0.000001)`
 *
 * Every document had its own copy, and they disagreed: a bill of materials took four decimals and a
 * production order two, a product's opening stock and a bill being quoted any number of them, and none
 * an upper bound — the database refused what did not fit, as a server error. The copies that refused a
 * zero said the least was 0, or 0.000001, which is no way to say «more than none».
 */
const messageOf = (largest: number): Readonly<Record<FigureProblem, string>> => ({
  notNumber: 'validation.constraints.is_number',
  notPositive: 'validation.constraints.is_positive',
  negative: 'validation.constraints.min|{"min":0}',
  tooLarge: `validation.constraints.max|{"max":${largest}}`,
  tooFine: 'validation.constraints.six_decimals',
});

function figure(
  name: string,
  problem: (value: unknown) => FigureProblem | null,
  largest: number,
  options: ValidationOptions | undefined,
): PropertyDecorator {
  const messages = messageOf(largest);
  return ValidateBy(
    { name, validator: { validate: (value: unknown) => problem(value) === null } },
    { message: ({ value }: ValidationArguments) => messages[problem(value) ?? 'notNumber'], ...options },
  );
}

/** How much of something: more than none, unless the range says otherwise. */
export const IsQuantity = (range: FigureRange = 'some', options?: ValidationOptions) =>
  figure('isQuantity', (value) => quantityProblem(value, range), LARGEST_QUANTITY, options);

/** What one of something costs: nothing, or more. */
export const IsUnitPrice = (range: FigureRange = 'from-none', options?: ValidationOptions) =>
  figure('isUnitPrice', (value) => unitPriceProblem(value, range), LARGEST_UNIT_PRICE, options);
