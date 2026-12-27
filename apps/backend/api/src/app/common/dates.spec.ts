import { DateFormatError, endOfLastEndedMonth, endOfMonthIso, nextDay, periodHasEnded, toIsoMonth, wholeSeconds } from './dates';

/**
 * When a period is over. The month's depreciation and the period close both ask here; the
 * depreciation guard used to read `lastDay <= today` and posted November on the 30th of November
 * (CI, 2026-11-30).
 */
describe('periodHasEnded — a period ends when its last day does', () => {
  it('counts the last day as part of the period, and the next day as after it', () => {
    expect(periodHasEnded('2026-11-30', '2026-11-07')).toBe(false);
    expect(periodHasEnded('2026-11-30', '2026-11-30')).toBe(false);
    expect(periodHasEnded('2026-11-30', '2026-12-01')).toBe(true);
    expect(periodHasEnded('2026-11-30', '2027-03-15')).toBe(true);
  });

  it('crosses the year, and keeps the 29th of February in its month', () => {
    expect(periodHasEnded('2026-12-31', '2026-12-31')).toBe(false);
    expect(periodHasEnded('2026-12-31', '2027-01-01')).toBe(true);
    expect(periodHasEnded(endOfMonthIso('2028-02-10'), '2028-02-29')).toBe(false);
    expect(periodHasEnded(endOfMonthIso('2028-02-10'), '2028-03-01')).toBe(true);
  });

  it('reads a date in every form one arrives in, and refuses what is not one', () => {
    // A `date` column hands back a string, a DTO may carry a timestamp, a caller may hold a Date.
    expect(periodHasEnded('2026-11-30T00:00:00.000Z', '2026-11-30')).toBe(false);
    expect(periodHasEnded('2026-11-30', new Date('2026-12-01T00:00:00Z'))).toBe(true);
    expect(() => periodHasEnded('30/11/2026', '2026-12-01')).toThrow(DateFormatError);
  });
});

describe('endOfLastEndedMonth', () => {
  it('is the last day of the month before today’s', () => {
    expect(endOfLastEndedMonth('2026-11-30')).toBe('2026-10-31');
    expect(endOfLastEndedMonth('2026-12-01')).toBe('2026-11-30');
    expect(endOfLastEndedMonth('2026-01-15')).toBe('2025-12-31');
    expect(endOfLastEndedMonth('2028-03-01')).toBe('2028-02-29');
  });

  it('agrees with periodHasEnded on every day of a leap year and the year after it', () => {
    let days = 0;
    for (let today = '2028-01-01'; today <= '2029-12-31'; today = nextDay(today)) {
      // The month today falls in is still running, through its last day…
      expect(periodHasEnded(endOfMonthIso(today), today)).toBe(false);
      // …the month before it has ended…
      const lastEnded = endOfLastEndedMonth(today);
      expect(periodHasEnded(lastEnded, today)).toBe(true);
      // …and nothing lies between the two: the day after it is in today's month.
      expect(toIsoMonth(nextDay(lastEnded))).toBe(toIsoMonth(today));
      days++;
    }
    expect(days).toBe(366 + 365);
  });
});

describe('wholeSeconds', () => {
  it('states a configured duration in the seconds PostgreSQL and a JWT take', () => {
    expect(wholeSeconds(24 * 60 * 60 * 1000)).toBe(86_400);
    expect(wholeSeconds(0)).toBe(0);
  });

  // `Math.round(ms / 1000)` turned 1500 ms into 2 s without a word.
  it('refuses what is not a whole number of seconds instead of rounding it', () => {
    for (const value of [1500, 999, -1000, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => wholeSeconds(value)).toThrow(RangeError);
    }
  });
});
