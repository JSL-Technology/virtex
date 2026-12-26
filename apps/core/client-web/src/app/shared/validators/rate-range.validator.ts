import { AbstractControl, ValidationErrors, ValidatorFn } from '@angular/forms';
import { roundTyped } from '@virtex/shared/money';

/**
 * A rate typed as a percentage and held as a fraction (`appPercent`), kept between two limits
 * stated — and reported — in percent (QA-009).
 *
 * `Validators.max(0.99)` on a field that shows «150» reported «cannot be greater than 0.99»: the
 * limit in the form's internal unit, which the reader never sees. This takes and reports its
 * limits in the unit on screen, so the message reads «between 0 % and 99 %».
 *
 * Empty is left to `Validators.required`; a value that is not a number fails here.
 *
 * Error: `{ rateRange: { min, max, actual } }`, all three in percent.
 */
export function rateRange(minPercent: number, maxPercent: number): ValidatorFn {
  return (control: AbstractControl): ValidationErrors | null => {
    const raw = control.value;
    if (raw === null || raw === undefined || raw === '') return null;
    const fraction = Number(raw);
    const actual = Number.isFinite(fraction) ? round(fraction * 100) : null;
    if (actual !== null && actual >= minPercent && actual <= maxPercent) return null;
    return { rateRange: { min: minPercent, max: maxPercent, actual } };
  };
}

/**
 * Percent from a fraction without the binary noise of `0.07 * 100`: read on its decimal value, to
 * the six decimals a rate carries. What is past the exact range is left as typed, for the bounds
 * above to refuse.
 */
function round(percent: number): number {
  return roundTyped(percent, 6);
}
