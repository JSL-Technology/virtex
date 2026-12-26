import { FormControl } from '@angular/forms';
import { rateRange } from './rate-range.validator';

describe('rateRange (QA-009)', () => {
  const check = (value: unknown, min = 0, max = 99) => new FormControl(value, rateRange(min, max)).errors;

  it('accepts fractions whose percentage is within the limits, the limits included', () => {
    expect(check(0)).toBeNull();
    expect(check(0.1)).toBeNull();
    expect(check(0.99)).toBeNull();
    expect(check(0.07)).toBeNull(); // 7.000000000000001 % in floating point
  });

  it('reports the limits and the value in percent, the unit on screen', () => {
    expect(check(1.5)).toEqual({ rateRange: { min: 0, max: 99, actual: 150 } });
    expect(check(-0.05)).toEqual({ rateRange: { min: 0, max: 99, actual: -5 } });
  });

  it('leaves empty to Validators.required and refuses what is not a number', () => {
    expect(check(null)).toBeNull();
    expect(check('')).toBeNull();
    expect(check('abc')).toEqual({ rateRange: { min: 0, max: 99, actual: null } });
  });
});
