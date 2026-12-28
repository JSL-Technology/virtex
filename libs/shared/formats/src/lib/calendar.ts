/**
 * Calendar dates (`YYYY-MM-DD`) and calendar months (`YYYY-MM`): what they are, and their arithmetic.
 *
 * ## Why strings, and why UTC
 *
 * A date in the books is not an instant: `2026-09-14` has no time and no zone, and every defect this
 * product has had with dates came from treating one as an instant. Built at local midnight and read in
 * another zone it is the day before; moved with `setDate` across a change of the clocks it can lose an
 * hour and land on the wrong day; one month before 31 March, with `setMonth`, is 3 March.
 *
 * So a date is the string the API stores, compared as text (ISO dates sort as text), and the only
 * arithmetic there is goes through `Date.UTC`, where no change of the clocks can add or remove an
 * hour. Nothing here reads a clock: «today» is always given, by whoever knows the company's zone.
 *
 * One place for the server, the web and the till: each had its own, and they did not agree on what a
 * date is (`2026-02-31` was one in some, and the year `2026` alone in others).
 */

/** `YYYY-MM-DD`, a day that exists. */
export type IsoDate = string;

/** `YYYY-MM`: what a monthly period, a budget line and a fiscal return are keyed by. */
export type IsoMonth = string;

/** A day of the week as `Date.getUTCDay` counts it: 0 is Sunday. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

/** The milliseconds of a day. For spans between instants; between dates, use {@link daysBetween}. */
export const DAY_MS = 86_400_000;

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_FIRST = /^(\d{1,2})([-/])(\d{1,2})\2(\d{4})$/;
const MONTH = /^(?!0000)(\d{4})-(0[1-9]|1[0-2])$/;
const INSTANT = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d{1,9})?)?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)$/;

/**
 * Whether a value is a calendar date and names a day that exists: `2026-02-30` is not one, nor is any
 * day of a year 0, which the database refuses because no calendar in use has it.
 */
export function isIsoDate(value: unknown): value is IsoDate {
  if (typeof value !== 'string') return false;
  const match = DATE.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  return year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

/** Whether a value is a calendar month. */
export function isIsoMonth(value: unknown): value is IsoMonth {
  return typeof value === 'string' && MONTH.test(value);
}

/**
 * Whether a value is an instant as the API writes it: a date, a time and its zone. Without the zone it
 * is the time of a clock nobody named, and it is refused.
 */
export function isIsoInstant(value: unknown): value is string {
  return typeof value === 'string' && isIsoDate(INSTANT.exec(value)?.[1]);
}

/**
 * The calendar date a text starts with, or `null`: the day of `2026-09-14T10:00:00Z` as it is
 * written, never moved to another zone. For what a file or another system hands over with a time
 * nobody asked for.
 */
export function leadingIsoDate(text: string | null | undefined): IsoDate | null {
  const head = /^(\d{4}-\d{2}-\d{2})(?:$|[T ])/.exec((text ?? '').trim())?.[1];
  return isIsoDate(head) ? head : null;
}

/** The year, month (1–12) and day of a calendar date. */
export function datePartsOf(date: IsoDate): { year: number; month: number; day: number } {
  const match = DATE.exec(date);
  if (!match) throw new RangeError(`Not a calendar date: ${date}`);
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

/** The year and month (1–12) of a calendar month. */
export function monthPartsOf(month: IsoMonth): { year: number; month: number } {
  const match = MONTH.exec(month);
  if (!match) throw new RangeError(`Not a calendar month: ${month}`);
  return { year: Number(match[1]), month: Number(match[2]) };
}

/**
 * The calendar date of a year, a month (1–12) and a day, overflow included: day 0 is the last day of
 * the previous month, month 13 is January of the next year. That is what makes «the last day of the
 * month» and «thirty days ago» one line each without anyone counting days per month.
 */
export function dateOf(year: number, month: number, day: number): IsoDate {
  return written(utc(year, month, day));
}

/**
 * The calendar date of three numbers read from somewhere, or `null` when there is no such day. The
 * strict one: 31 February is refused, not carried into March.
 */
export function dateFromParts(year: number, month: number, day: number): IsoDate | null {
  if (![year, month, day].every(Number.isInteger) || year > 9999) return null;
  const date = `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
  return isIsoDate(date) ? date : null;
}

/** The days of a month (1–12). */
export function daysInMonth(year: number, month: number): number {
  return utc(year, month + 1, 0).getUTCDate();
}

/** The date `amount` days later; before, when it is negative. */
export function addDays(date: IsoDate, amount: number): IsoDate {
  const { year, month, day } = datePartsOf(date);
  return dateOf(year, month, day + amount);
}

/**
 * The same day `amount` months later, kept inside the month: one month after 31 January is 28 (or 29)
 * February, never 3 March — a monthly period that skips a month is a missing period.
 */
export function addMonths(date: IsoDate, amount: number): IsoDate {
  const { year, month, day } = datePartsOf(date);
  const target = monthPartsOf(monthOf(year, month + amount));
  return dateOf(target.year, target.month, Math.min(day, daysInMonth(target.year, target.month)));
}

/** The same day `amount` years later; 29 February becomes 28 in a year that has none. */
export function addYears(date: IsoDate, amount: number): IsoDate {
  return addMonths(date, amount * 12);
}

/** How many days `later` is after `earlier`; negative when it is before. Both ends are days, so it is exact. */
export function daysBetween(earlier: IsoDate, later: IsoDate): number {
  return Math.round((utcDateOf(later).getTime() - utcDateOf(earlier).getTime()) / DAY_MS);
}

/** 0 is Sunday, as `Date.getUTCDay` counts. */
export function weekdayOf(date: IsoDate): Weekday {
  return utcDateOf(date).getUTCDay() as Weekday;
}

export function startOfMonth(date: IsoDate): IsoDate {
  return firstDayOf(monthOfDate(date));
}

export function endOfMonth(date: IsoDate): IsoDate {
  return lastDayOf(monthOfDate(date));
}

export function startOfQuarter(date: IsoDate): IsoDate {
  const { year, month } = datePartsOf(date);
  return dateOf(year, Math.floor((month - 1) / 3) * 3 + 1, 1);
}

export function endOfQuarter(date: IsoDate): IsoDate {
  return endOfMonth(addMonths(startOfQuarter(date), 2));
}

export function startOfYear(date: IsoDate): IsoDate {
  return dateOf(datePartsOf(date).year, 1, 1);
}

export function endOfYear(date: IsoDate): IsoDate {
  return dateOf(datePartsOf(date).year, 12, 31);
}

/** The month a date falls in: `2026-03` of `2026-03-15`. */
export function monthOfDate(date: IsoDate): IsoMonth {
  const { year, month } = datePartsOf(date);
  return monthOf(year, month);
}

/** The calendar month of a year and a month, overflow included: month 13 is January of the next year. */
export function monthOf(year: number, month: number): IsoMonth {
  const index = monthIndex(year, month);
  const target = Math.floor(index / 12);
  return `${pad(target, 4)}-${pad(index - target * 12 + 1, 2)}`;
}

/** The month `amount` months later; before, when it is negative. */
export function shiftMonth(month: IsoMonth, amount: number): IsoMonth {
  const { year, month: number } = monthPartsOf(month);
  return monthOf(year, number + amount);
}

/** How many months `later` is after `earlier`; negative when it is before. */
export function monthsBetween(earlier: IsoMonth, later: IsoMonth): number {
  const [a, b] = [monthPartsOf(earlier), monthPartsOf(later)];
  return monthIndex(b.year, b.month) - monthIndex(a.year, a.month);
}

export function firstDayOf(month: IsoMonth): IsoDate {
  const { year, month: number } = monthPartsOf(month);
  return dateOf(year, number, 1);
}

export function lastDayOf(month: IsoMonth): IsoDate {
  const { year, month: number } = monthPartsOf(month);
  return dateOf(year, number, daysInMonth(year, number));
}

/**
 * The date of a text written with the day first (`14-09-2026`, `14/09/2026`, `1-9-2026`), or `null`
 * when it is not one that exists. How the tax authorities and central banks of the region write one.
 */
export function dateFromDayFirst(text: string | null | undefined): IsoDate | null {
  const match = DAY_FIRST.exec((text ?? '').trim());
  return match ? dateFromParts(Number(match[4]), Number(match[3]), Number(match[1])) : null;
}

/** A date written with the day first: `14-09-2026`. */
export function dayFirstOf(date: IsoDate, separator: '-' | '/' = '-'): string {
  return date.split('-').reverse().join(separator);
}

/**
 * The first instant of a date in UTC: what a chart's axis or a formatter that writes in UTC takes.
 * Never the instant something happened, which is a matter of a zone (`instantAt`).
 */
export function utcDateOf(date: IsoDate): Date {
  const { year, month, day } = datePartsOf(date);
  return utc(year, month, day);
}

function monthIndex(year: number, month: number): number {
  return year * 12 + (month - 1);
}

function utc(year: number, month: number, day: number): Date {
  const date = new Date(Date.UTC(year, month - 1, day));
  // `Date.UTC` maps the years 0–99 to 1900–1999; a calendar has no such rule.
  if (year >= 0 && year < 100) date.setUTCFullYear(year, month - 1, day);
  return date;
}

function written(date: Date): IsoDate {
  return `${pad(date.getUTCFullYear(), 4)}-${pad(date.getUTCMonth() + 1, 2)}-${pad(date.getUTCDate(), 2)}`;
}

function pad(value: number, length: number): string {
  return String(value).padStart(length, '0');
}
