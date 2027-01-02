import {
  addDaysToIsoDate,
  addMonthsToIsoMonth,
  previousIsoMonth,
} from './iso-calendar';

describe('ISO calendar arithmetic', () => {
  it('counts days across months, years and leap days', () => {
    expect(addDaysToIsoDate('2026-01-31', 1)).toBe('2026-02-01');
    expect(addDaysToIsoDate('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDaysToIsoDate('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDaysToIsoDate('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDaysToIsoDate('2026-06-10', 30)).toBe('2026-07-10');
  });

  it('counts a day as a day on the days a clock skips an hour', () => {
    // Santiago moves its clocks at midnight (6 September 2026): 00:00 that day does not exist in a
    // local `Date`, and counting on one depends on how the reader's runtime resolves it.
    expect(addDaysToIsoDate('2026-09-05', 1)).toBe('2026-09-06');
    expect(addDaysToIsoDate('2026-09-06', 1)).toBe('2026-09-07');
    expect(addDaysToIsoDate('2026-04-05', -1)).toBe('2026-04-04');
  });

  it('counts months from a day or a month', () => {
    expect(previousIsoMonth('2026-01-15')).toBe('2025-12');
    expect(previousIsoMonth('2026-07')).toBe('2026-06');
    expect(addMonthsToIsoMonth('2026-11', 3)).toBe('2027-02');
    expect(addMonthsToIsoMonth('2026-03-31', -13)).toBe('2025-02');
  });

  it('refuses what is not an ISO day or month, rather than reading it as some date', () => {
    expect(() => addDaysToIsoDate('01/02/2026', 1)).toThrow(RangeError);
    expect(() => previousIsoMonth('2026-1')).toThrow(RangeError);
  });
});
