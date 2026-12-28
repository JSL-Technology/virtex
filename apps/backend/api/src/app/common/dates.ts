import * as calendar from '@virtex/shared/formats';
import type { IsoDate, IsoMonth } from '@virtex/shared/formats';


/**
 * Calendar dates for the ledger.
 *
 * ## Why this module exists
 *
 * A PostgreSQL `date` column has no time and no zone. The `pg` driver hands it back as the string
 * `'2026-01-31'`, and TypeORM passes that through — so an entity that declares `endDate: Date` is
 * lying, exactly as a `numeric` column declared `number` was until `numericTransformer` landed.
 *
 * The lie was load-bearing. `ClosingAutomationService` passed `period.endDate` to the depreciation
 * run, which called `date.getUTCFullYear()` on it, and the period close therefore failed with
 * `date.getUTCFullYear is not a function` for **every tenant, on every period** — the failure was
 * invisible to the test suite because the integration suite stubs the very service that throws.
 *
 * Two rules follow, and everything here exists to make them cheap to obey:
 *
 * 1. **A calendar date crosses a boundary as an `IsoDate` string, never as a `Date`.** A `Date` is
 *    an instant; a posting date is a day. Converting between them is where a posting dated the 1st
 *    gets filed under the previous month because the server runs in UTC−4.
 * 2. **Anything that accepts a date accepts `Date | string` and normalises immediately.** Callers
 *    hold values that came from a DTO (string), from an entity (string, whatever the type says) and
 *    from `new Date()` (Date). A signature that admits only one of those is a crash waiting for the
 *    first caller that holds another.
 *
 * The arithmetic itself is `@virtex/shared/formats`, the same for the server, the web and the till.
 * What is here is the door: each function reads whatever the server was handed and asks that one.
 */

export type { IsoDate, IsoMonth };

export class DateFormatError extends Error {}

/**
 * Any date-ish value as `YYYY-MM-DD`.
 *
 * Accepts what actually reaches these call sites: an `IsoDate`, a full ISO timestamp (whose date
 * part is taken as-is, never shifted), and a `Date` (read in UTC). Anything else throws rather than
 * producing `"Invalid Date"` or `NaN-NaN-NaN`, which is what silently poisoned a report query.
 */
export function toIsoDate(value: Date | string | null | undefined): IsoDate {
  if (value === null || value === undefined) {
    throw new DateFormatError('A date is required');
  }

  if (typeof value === 'string') {
    const date = calendar.leadingIsoDate(value);
    if (!date) throw new DateFormatError(`Not an ISO date: ${JSON.stringify(value)}`);
    return date;
  }

  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new DateFormatError(`Not a usable date: ${JSON.stringify(value)}`);
  }
  // Deliberately UTC. `toLocaleDateString` or `getFullYear` here is how an entry dated the 1st ends
  // up in the previous month for every deployment east or west of Greenwich.
  return calendar.zonedDate('UTC', value);
}

/**
 * The UTC instant at the start of a calendar day.
 *
 * For the few places that genuinely need a `Date` — a TypeORM `Between` on a `timestamptz`, date
 * arithmetic — rather than for anything that will be stored back into a `date` column.
 */
export function toUtcDate(value: Date | string): Date {
  return new Date(`${toIsoDate(value)}T00:00:00.000Z`);
}

/** The day before `value`. */
export const previousDay = (value: Date | string): IsoDate => calendar.addDays(toIsoDate(value), -1);

/** The day after `value`. */
export const nextDay = (value: Date | string): IsoDate => calendar.addDays(toIsoDate(value), 1);

/** `value` shifted by `days`, which may be negative. */
export const addDaysIso = (value: Date | string, days: number): IsoDate => calendar.addDays(toIsoDate(value), days);

/** `value` shifted by `months`, kept inside the target month: 31 January plus one is 28 (or 29) February. */
export const addMonthsIso = (value: Date | string, months: number): IsoDate => calendar.addMonths(toIsoDate(value), months);

/** Whole calendar months from `from` to `to`, ignoring the day of the month. */
export const monthsBetween = (from: Date | string, to: Date | string): number => calendar.monthsBetween(toIsoMonth(from), toIsoMonth(to));

/** Whole days from `from` to `to`. Both ends are calendar days, so this is exact. */
export const daysBetween = (from: Date | string, to: Date | string): number => calendar.daysBetween(toIsoDate(from), toIsoDate(to));

/** `2026-03` — the month a date belongs to. */
export const toIsoMonth = (value: Date | string): IsoMonth => calendar.monthOfDate(toIsoDate(value));

/** The four-digit year of a date, as a number. */
export const yearOf = (value: Date | string): number => calendar.datePartsOf(toIsoDate(value)).year;

/** The month of a date, 1-12. */
export const monthOf = (value: Date | string): number => calendar.datePartsOf(toIsoDate(value)).month;

/** The first day of the month `value` falls in. */
export const startOfMonthIso = (value: Date | string): IsoDate => calendar.startOfMonth(toIsoDate(value));

/** The last day of the month `value` falls in. */
export const endOfMonthIso = (value: Date | string): IsoDate => calendar.endOfMonth(toIsoDate(value));

/** The first and last day of a calendar month, given its 1-based month number. */
export function monthBounds(year: number, month: number): { from: IsoDate; to: IsoDate } {
  const of = calendar.monthOf(year, month);
  return { from: calendar.firstDayOf(of), to: calendar.lastDayOf(of) };
}

/**
 * Whether a period that runs through `lastDay` is over on `today`.
 *
 * A period ends when its last day ends, not when that day begins. On the 30th of November a sale
 * is still invoiced in November and an asset is still in use through it, so November has not
 * ended until the 1st of December. The depreciation guard read `lastDay <= today`: it treated
 * each month's last day as already over, and on the 30th of November it posted November's
 * depreciation a day early. The period close held the right rule, written by hand as its opposite.
 * Both ask here now, so the two cannot drift apart again.
 *
 * `today` is the company's own today (`organizationToday`), never the server's: in UTC, the 30th
 * of November is over at 20:00 of the 30th in Santo Domingo, four hours early.
 */
export function periodHasEnded(lastDay: Date | string, today: Date | string): boolean {
  return toIsoDate(lastDay) < toIsoDate(today);
}

/**
 * The last day of the last month that has ended on `today`: the end of the month before today's.
 *
 * The month `today` falls in has not ended (its last day is today or later), and the month before
 * it always has. This is {@link periodHasEnded} read from the other side, and it is tested that way.
 */
export function endOfLastEndedMonth(today: Date | string): IsoDate {
  return previousDay(startOfMonthIso(today));
}

/** `AAAAMMDD` — the compact form most tax authorities in the region ask for. */
export function toCompactDate(value: Date | string): string {
  return toIsoDate(value).replace(/-/g, '');
}

/** Today, in UTC, as an `IsoDate`. */
export function todayIso(): IsoDate {
  return toIsoDate(new Date());
}
