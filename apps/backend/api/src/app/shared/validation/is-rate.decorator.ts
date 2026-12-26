import { IsNumber, Max, Min } from 'class-validator';
import { RATE_LIMITS, asFraction } from '@virtex/shared/types';

/**
 * A rate, received as a fraction (0.18 is 18 %), within the limits declared once in
 * `RATE_LIMITS` — the same ones the forms enforce and report in percent (QA-009).
 *
 * Replaces `@IsNumber @Min(0) @Max(0.999999)` written by hand on each field, which had already
 * drifted from the forms (a 99 % cap on one, 99.9999 % on another, for the same discount).
 *
 *     @IsRate('discount') @IsOptional() discountRate?: number;
 */
export function IsRate(kind: keyof typeof RATE_LIMITS): PropertyDecorator {
  const limits = RATE_LIMITS[kind];
  //  The message states the limits in percent, the unit the reader typed: «between 0 % and
  //  99.99 %», never «cannot be greater than 0.9999» — the fraction is this API's internal unit.
  const message = `validation.constraints.rate_range|${JSON.stringify({ min: limits.min, max: limits.max })}`;
  const decorators = [
    IsNumber({ maxDecimalPlaces: 6 }),
    Min(asFraction(limits.min), { message }),
    Max(asFraction(limits.max), { message }),
  ];
  return (target, property) => decorators.forEach((decorate) => decorate(target, property));
}
