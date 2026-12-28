import {
  addDays, addMonths, addYears, dateFromDayFirst, dateFromParts, dateOf, dayFirstOf, daysBetween, daysInMonth, endOfMonth, endOfQuarter, endOfYear, firstDayOf,
  isIsoDate, isIsoInstant, isIsoMonth, lastDayOf, leadingIsoDate, monthOf, monthOfDate, monthsBetween, shiftMonth, startOfMonth, startOfQuarter,
  startOfYear, utcDateOf, weekdayOf,
} from './calendar';

describe('what a calendar date is', () => {
  it.each(['2026-03-15', '2024-02-29', '0099-12-31'])('%s is one', (value) => expect(isIsoDate(value)).toBe(true));

  // Each of these was a date to one of the rules there were.
  it.each(['0000-01-01', '2026-02-31', '2026-02-29', '2026-13-01', '2026-00-10', '2026-04-00', '2026', '2026-03', '2026-W12', '2026-075', '20260315',
    '2026-03-15T10:00:00Z', '2026-03-15 ', ' 2026-03-15', '2026-3-5', '', null, undefined, 20260315, new Date()])(
    '%p is not', (value) => expect(isIsoDate(value)).toBe(false));

  it('a month is a year and a month that exists', () => {
    expect(['2026-01', '2026-12'].every(isIsoMonth)).toBe(true);
    expect(['2026-13', '2026-00', '2026-1', '2026-01-01', '2026', null].some(isIsoMonth)).toBe(false);
  });

  it('an instant says its zone', () => {
    expect(['2026-09-14T23:30:00Z', '2026-09-14T23:30:00.123Z', '2026-09-14T23:30-04:00'].every(isIsoInstant)).toBe(true);
    expect(['2026-09-14T23:30:00', '2026-09-14', '2026-02-31T10:00:00Z', '2026-09-14T24:00:00Z', '2026', null].some(isIsoInstant)).toBe(false);
  });

  it('the date a text starts with is read as it is written, whatever follows', () => {
    expect(leadingIsoDate('2026-09-14T23:30:00-04:00')).toBe('2026-09-14');
    expect(leadingIsoDate(' 2026-09-14')).toBe('2026-09-14');
    expect(leadingIsoDate('2026-02-31T00:00:00Z')).toBeNull();
    expect(leadingIsoDate(null)).toBeNull();
  });
});

describe('the arithmetic of the calendar', () => {
  it('adds days across months, years and leap days', () => {
    expect(addDays('2026-01-31', 1)).toBe('2026-02-01');
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29');
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01');
  });

  it('moving by months stays inside the month', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2026-03-31', -1)).toBe('2026-02-28');
    expect(addMonths('2026-12-15', 2)).toBe('2027-02-15');
    expect(addMonths('2026-01-15', -13)).toBe('2024-12-15');
    expect(addYears('2024-02-29', 1)).toBe('2025-02-28');
  });

  it('counts days whatever the clocks do in between', () => {
    expect(daysBetween('2026-03-01', '2026-04-01')).toBe(31);
    expect(daysBetween('2026-11-02', '2026-10-31')).toBe(-2);
    expect(daysBetween('2024-01-01', '2025-01-01')).toBe(366);
  });

  it('every day of eight years comes back from its own arithmetic', () => {
    let day = '2020-01-01';
    for (let i = 0; i < 2922; i += 1) {
      const next = addDays(day, 1);
      expect(daysBetween(day, next)).toBe(1);
      expect(addDays(next, -1)).toBe(day);
      expect(weekdayOf(next)).toBe((weekdayOf(day) + 1) % 7);
      day = next;
    }
    expect(day).toBe('2028-01-01');
  });

  it('the ends of months, quarters and years', () => {
    expect([startOfMonth('2024-02-10'), endOfMonth('2024-02-10')]).toEqual(['2024-02-01', '2024-02-29']);
    expect([startOfQuarter('2026-05-10'), endOfQuarter('2026-05-10')]).toEqual(['2026-04-01', '2026-06-30']);
    expect([startOfYear('2026-05-10'), endOfYear('2026-05-10')]).toEqual(['2026-01-01', '2026-12-31']);
    expect(daysInMonth(2023, 2)).toBe(28);
    expect(daysInMonth(2026, 12)).toBe(31);
  });

  it('months: made, moved and counted', () => {
    expect(monthOfDate('2026-03-31')).toBe('2026-03');
    expect(monthOf(2026, 13)).toBe('2027-01');
    expect(monthOf(2026, 0)).toBe('2025-12');
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(monthsBetween('2025-11', '2026-02')).toBe(3);
    expect([firstDayOf('2026-02'), lastDayOf('2026-02')]).toEqual(['2026-02-01', '2026-02-28']);
  });

  it('three numbers are a date only if there is such a day; with overflow, when it is asked for', () => {
    expect(dateFromParts(2026, 2, 28)).toBe('2026-02-28');
    expect(dateFromParts(2026, 2, 31)).toBeNull();
    expect(dateFromParts(2026, Number.NaN, 1)).toBeNull();
    expect(dateOf(2026, 3, 0)).toBe('2026-02-28');
  });

  it('what is not a date has no arithmetic', () => {
    expect(() => addDays('2026-3-1', 1)).toThrow(RangeError);
    expect(() => shiftMonth('2026-13', 1)).toThrow(RangeError);
  });
});

describe('a date written with the day first', () => {
  it.each([['14-09-2026', '2026-09-14'], ['14/09/2026', '2026-09-14'], ['1-9-2026', '2026-09-01'], [' 29-02-2024 ', '2024-02-29']])(
    '%s is %s', (text, date) => expect(dateFromDayFirst(text)).toBe(date));

  // The month first, a day that does not exist, two separators, a year of two digits, a time after it.
  it.each(['09-14-2026', '31-02-2026', '14-09/2026', '14-09-26', '14-09-2026 10:00', '2026-09-14', '', null, undefined])(
    '%p is none', (text) => expect(dateFromDayFirst(text)).toBeNull());

  it('is written with two digits each, and read back the same', () => {
    expect(dayFirstOf('2026-09-04')).toBe('04-09-2026');
    expect(dayFirstOf('2026-09-04', '/')).toBe('04/09/2026');
    expect(dateFromDayFirst(dayFirstOf('2024-02-29'))).toBe('2024-02-29');
  });
});

it('the UTC date of a day is its midnight in UTC, for what draws or writes it in UTC', () => {
  expect(utcDateOf('2026-09-14').toISOString()).toBe('2026-09-14T00:00:00.000Z');
});
