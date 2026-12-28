import { addDays, firstDayOf, isIsoMonth, lastDayOf, monthOf, weekdayOf, type IsoDate, type IsoMonth, type Weekday } from '@virtex/shared/formats';
import type { DateOrder } from '@virtex/shared/types';

/**
 * What a date picker needs on top of the calendar of `@virtex/shared/formats`: its weeks, its grids,
 * its bounds and what a person types in it.
 *
 * Pure functions, no Angular: the component, the presets and the tests share them. Nothing here reads
 * a clock: «today» is always passed in, from `LocaleStore.today()`, in the tenant's timezone — a
 * company in Santo Domingo saw «today» move at 20:00 for a reader in Madrid.
 */

/** The first day of the week `day` falls in, for a calendar whose weeks start on `firstDayOfWeek`. */
export function startOfWeek(day: IsoDate, firstDayOfWeek: number): IsoDate {
  return addDays(day, -((weekdayOf(day) - normaliseWeekday(firstDayOfWeek) + 7) % 7));
}

export function endOfWeek(day: IsoDate, firstDayOfWeek: number): IsoDate {
  return addDays(startOfWeek(day, firstDayOfWeek), 6);
}

// ---------------------------------------------------------------------------
// Bounds
// ---------------------------------------------------------------------------

/**
 * The value moved inside `[min, max]`. Either bound may be absent. Works for days and for months
 * alike: both are ISO strings and compare as text.
 */
export function clampTo<T extends string>(value: T, min: string | null | undefined, max: string | null | undefined): T {
  if (min && value < min) return min as T;
  if (max && value > max) return max as T;
  return value;
}

export function isWithin(value: string, min: string | null | undefined, max: string | null | undefined): boolean {
  return (!min || value >= min) && (!max || value <= max);
}

/** The pair in order: picking the end before the start means the reader meant the other way round. */
export function ordered<T extends string>(a: T, b: T): [T, T] {
  return a <= b ? [a, b] : [b, a];
}

/**
 * The part of `[start, end]` that lies within `[min, max]`, or `null` when none does.
 *
 * A quick period that reaches past what a field allows is cut, not refused: «this year» on a report
 * that cannot look past today is the year so far. One that lies wholly outside is refused, and the
 * picker says so rather than applying a range nobody chose.
 */
export function clipRange<T extends string>(
  start: T,
  end: T,
  min: string | null | undefined,
  max: string | null | undefined,
): { start: T; end: T } | null {
  const from = min && start < min ? (min as T) : start;
  const to = max && end > max ? (max as T) : end;
  return from <= to ? { start: from, end: to } : null;
}

// ---------------------------------------------------------------------------
// Grids
// ---------------------------------------------------------------------------

/** The seven weekdays in the order a calendar whose weeks start on `firstDayOfWeek` shows them. */
export function weekdayOrder(firstDayOfWeek: number): Weekday[] {
  const first = normaliseWeekday(firstDayOfWeek);
  return Array.from({ length: 7 }, (_, index) => ((first + index) % 7) as Weekday);
}

/**
 * The weeks of a month, as a calendar grid draws them: always six rows of seven, the days of the
 * neighbouring months left `null`.
 *
 * Six rows whatever the month, so that two months side by side line up and the panel does not
 * change height — and move the buttons under the pointer — while the reader pages through a year.
 * The neighbouring days are blank rather than greyed out: in a two-month view the last days of the
 * first month would otherwise appear twice, once in each grid.
 */
export function monthWeeks(month: IsoMonth, firstDayOfWeek: number): (IsoDate | null)[][] {
  const first = firstDayOf(month);
  const last = lastDayOf(month);
  const start = startOfWeek(first, firstDayOfWeek);
  return Array.from({ length: 6 }, (_, week) =>
    Array.from({ length: 7 }, (_, weekday) => {
      const day = addDays(start, week * 7 + weekday);
      return day >= first && day <= last ? day : null;
    }),
  );
}

/** The twelve months of a year in four rows of three: the month view's grid. */
export function yearMonths(year: number): IsoMonth[][] {
  return Array.from({ length: 4 }, (_, row) => Array.from({ length: 3 }, (_, column) => monthOf(year, row * 3 + column + 1)));
}

// ---------------------------------------------------------------------------
// Typing
// ---------------------------------------------------------------------------

/**
 * A month as a field shows it, in the order and with the separator in force: «09/2026» to a reader
 * of day-first or month-first dates, «2026-09» to one of year-first dates. A month has no day, so
 * the two orders that differ only in where the day goes write it the same way.
 */
export function writeTypedMonth(month: IsoMonth | null | undefined, order: DateOrder, separator: string): string {
  if (!month || !isIsoMonth(month)) return '';
  const [year, number] = month.split('-');
  return order === 'YMD' ? `${year}${separator}${number}` : `${number}${separator}${year}`;
}

/**
 * What a person typed, read as a month — or `null` when it is not one. Any of `/ - .` or a space
 * between the parts; a four-digit part is the year wherever it is, because «2026/09» cannot be
 * misread; a two-digit year is this century.
 */
export function readTypedMonth(text: string | null | undefined, order: DateOrder): IsoMonth | null {
  const value = expandCompact(String(text ?? '').trim(), order === 'YMD' ? 'YM' : 'MY');
  if (!value) return null;
  const parts = value.split(/[/\-.\s]+/);
  if (parts.length !== 2 || parts.some((part) => !/^\d+$/.test(part))) return null;
  let [yearText, monthText] = order === 'YMD' ? parts : [parts[1], parts[0]];
  if (monthText.length === 4 && yearText.length !== 4) [yearText, monthText] = [monthText, yearText];
  if (monthText.length > 2) return null;
  let year = Number(yearText);
  if (yearText.length === 2) year += 2000;
  else if (yearText.length !== 4) return null;
  const month = Number(monthText);
  return month >= 1 && month <= 12 ? monthOf(year, month) : null;
}

/**
 * A date typed as digits only — «01092026», «010926» — with the separators put back in the order in
 * force, so a phone's numeric keypad, which has no «/», can still type one. Anything else is
 * returned as it came.
 */
export function expandCompactDate(text: string, order: DateOrder): string {
  return expandCompact(text, order);
}

/**
 * A whole period pasted into one of the two dates — «01/09/2026 – 30/09/2026», as the field and the
 * reports write it — as its two ends, still as text. The ends are split at the dash between them:
 * an en or em dash, or a hyphen with a space on each side, never the hyphen inside an ISO date
 * («2026-09-01»). `null` when the text is one date, or more than two.
 */
export function splitTypedRange(text: string): [string, string] | null {
  const parts = text.trim().split(/\s*[–—]\s*|\s+-\s+/);
  if (parts.length !== 2) return null;
  const [start, end] = parts.map((part) => part.trim());
  return start && end ? [start, end] : null;
}

function expandCompact(text: string, order: DateOrder | 'MY' | 'YM'): string {
  if (!/^\d+$/.test(text)) return text;
  const year = text.length === 8 || (text.length === 6 && (order === 'MY' || order === 'YM')) ? 4 : 2;
  const lengths: Record<string, number> = { D: 2, M: 2, Y: year };
  const expected = [...order].reduce((sum, letter) => sum + lengths[letter], 0);
  if (text.length !== expected) return text;
  const parts: string[] = [];
  let at = 0;
  for (const letter of order) {
    parts.push(text.slice(at, at + lengths[letter]));
    at += lengths[letter];
  }
  return parts.join('/');
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

function normaliseWeekday(value: number): Weekday {
  return ((((Math.trunc(value) || 0) % 7) + 7) % 7) as Weekday;
}
