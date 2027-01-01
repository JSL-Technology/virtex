/**
 * Arithmetic on calendar days and months written as ISO text (`YYYY-MM-DD`, `YYYY-MM`).
 *
 * A day on a company's calendar is a label, not an instant: moving it by a day or a month is
 * counting on the calendar, and no zone enters into it. Doing it with a `Date` in the runtime's zone
 * — `new Date('2026-03-08T00:00:00')` and `setDate` — depends on the reader's daylight-saving rules
 * and, fed `new Date()`, on the reader's own today rather than the company's (F-45). These count in
 * UTC, where every day has 24 hours, and take the day to start from as an argument: «today» is the
 * caller's to give, from the company's calendar (`tenantToday()` in the browser).
 */

// A day as written, alone or at the head of a timestamp: its date part is taken as written, never
// moved through an instant into another zone.
const ISO_DATE =
  /^(\d{4})-(\d{2})-(\d{2})(?:T[\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const ISO_MONTH = /^(\d{4})-(\d{2})$/;

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function parts(pattern: RegExp, value: string, what: string): number[] {
  const match = pattern.exec(value);
  if (!match) throw new RangeError(`Not an ISO ${what}: «${value}»`);
  return match.slice(1).map(Number);
}

/** `YYYY-MM-DD`, `days` after the day `date` names (before it when negative). */
export function addDaysToIsoDate(date: string, days: number): string {
  const [year, month, day] = parts(ISO_DATE, date, 'date');
  const moved = new Date(Date.UTC(year, month - 1, day + days));
  return `${moved.getUTCFullYear()}-${pad(moved.getUTCMonth() + 1)}-${pad(moved.getUTCDate())}`;
}

/** `YYYY-MM`, `months` after the month of `value` (a day or a month; before it when negative). */
export function addMonthsToIsoMonth(value: string, months: number): string {
  const [year, month] = ISO_DATE.test(value)
    ? parts(ISO_DATE, value, 'date')
    : parts(ISO_MONTH, value, 'month');
  const index = year * 12 + (month - 1) + months;
  return `${Math.floor(index / 12)}-${pad((index % 12) + 1)}`;
}

/** `YYYY-MM`: the month before the month of `value`, a day or a month. */
export function previousIsoMonth(value: string): string {
  return addMonthsToIsoMonth(value, -1);
}
