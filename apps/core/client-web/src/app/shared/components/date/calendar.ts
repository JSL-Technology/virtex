/**
 * Calendar arithmetic on calendar dates (`YYYY-MM-DD`) and calendar months (`YYYY-MM`).
 *
 * ## Why strings, and why UTC
 *
 * An accounting date is not an instant: `2026-09-14` has no time and no zone, and every defect this
 * product has had with dates came from treating one as an instant — a `Date` built at local
 * midnight and read in another zone is the day before. The picker this module serves did exactly
 * that: it built its days at local noon and asked the BROWSER's clock what today was, so a company
 * in Santo Domingo saw «today» move at 20:00 for a reader in Madrid.
 *
 * Here a day is the string the API stores, compared as a string (ISO dates sort as text), and the
 * only arithmetic — adding days or months — goes through `Date.UTC`, where no daylight-saving
 * change can add or remove an hour. Nothing in this file reads a clock: «today» is always passed in,
 * from `LocaleStore.today()`, in the tenant's timezone.
 *
 * Pure functions, no Angular: the component, the presets and the tests share them.
 */

/** `YYYY-MM-DD`. */
export type CalendarDay = string;
/** `YYYY-MM`. */
export type CalendarMonth = string;

/** A day of the week as `Date.getUTCDay` counts it: 0 is Sunday. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH = /^(\d{4})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

/** Whether the value is a real calendar date: `2026-02-30` is not one. */
export function isCalendarDay(value: unknown): value is CalendarDay {
  if (typeof value !== 'string') return false;
  const match = DAY.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

/** Whether the value is a calendar month, `YYYY-MM`. */
export function isCalendarMonth(value: unknown): value is CalendarMonth {
  if (typeof value !== 'string') return false;
  const match = MONTH.exec(value);
  return !!match && Number(match[2]) >= 1 && Number(match[2]) <= 12;
}

/** The year, month (1–12) and day of a calendar date. */
export function partsOf(day: CalendarDay): { year: number; month: number; day: number } {
  const match = DAY.exec(day);
  if (!match) throw new RangeError(`Not a calendar date: ${day}`);
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

/**
 * The calendar date of a year, a month (1–12) and a day, overflow included: day 0 is the last day
 * of the previous month, month 13 is January of the next year. That is what makes «the last day of
 * the month» and «thirty days ago» one line each without anyone counting days per month.
 */
export function dayOf(year: number, month: number, day: number): CalendarDay {
  const date = new Date(Date.UTC(year, month - 1, day));
  // `Date.UTC` maps years 0–99 to 1900–1999; a calendar has no such rule.
  if (year >= 0 && year < 100) date.setUTCFullYear(year, month - 1, day);
  return written(date);
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function addDays(day: CalendarDay, amount: number): CalendarDay {
  const { year, month, day: date } = partsOf(day);
  return dayOf(year, month, date + amount);
}

/**
 * The same day `amount` months later, kept inside the month: one month after 31 January is
 * 28 (or 29) February, never 3 March — a monthly period that skips a month is a missing period.
 */
export function addMonths(day: CalendarDay, amount: number): CalendarDay {
  const { year, month, day: date } = partsOf(day);
  const target = monthIndex(year, month) + amount;
  const targetYear = Math.floor(target / 12);
  const targetMonth = target - targetYear * 12 + 1;
  return dayOf(targetYear, targetMonth, Math.min(date, daysInMonth(targetYear, targetMonth)));
}

export function addYears(day: CalendarDay, amount: number): CalendarDay {
  return addMonths(day, amount * 12);
}

/** 0 is Sunday, as `Date.getUTCDay` counts. */
export function weekdayOf(day: CalendarDay): Weekday {
  const { year, month, day: date } = partsOf(day);
  return new Date(Date.UTC(year, month - 1, date)).getUTCDay() as Weekday;
}

/** How many days `later` is after `earlier`; negative when it is before. */
export function daysBetween(earlier: CalendarDay, later: CalendarDay): number {
  const a = partsOf(earlier);
  const b = partsOf(later);
  return Math.round((Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / MS_PER_DAY);
}

/** The first day of the week `day` falls in, for a calendar whose weeks start on `firstDayOfWeek`. */
export function startOfWeek(day: CalendarDay, firstDayOfWeek: number): CalendarDay {
  return addDays(day, -((weekdayOf(day) - normaliseWeekday(firstDayOfWeek) + 7) % 7));
}

export function endOfWeek(day: CalendarDay, firstDayOfWeek: number): CalendarDay {
  return addDays(startOfWeek(day, firstDayOfWeek), 6);
}

export function startOfMonth(day: CalendarDay): CalendarDay {
  const { year, month } = partsOf(day);
  return dayOf(year, month, 1);
}

export function endOfMonth(day: CalendarDay): CalendarDay {
  const { year, month } = partsOf(day);
  return dayOf(year, month, daysInMonth(year, month));
}

export function startOfQuarter(day: CalendarDay): CalendarDay {
  const { year, month } = partsOf(day);
  return dayOf(year, Math.floor((month - 1) / 3) * 3 + 1, 1);
}

export function endOfQuarter(day: CalendarDay): CalendarDay {
  return endOfMonth(addMonths(startOfQuarter(day), 2));
}

export function startOfYear(day: CalendarDay): CalendarDay {
  return dayOf(partsOf(day).year, 1, 1);
}

export function endOfYear(day: CalendarDay): CalendarDay {
  return dayOf(partsOf(day).year, 12, 31);
}

// ---------------------------------------------------------------------------
// Months
// ---------------------------------------------------------------------------

export function monthOf(day: CalendarDay): CalendarMonth {
  return day.slice(0, 7);
}

export function monthPartsOf(month: CalendarMonth): { year: number; month: number } {
  const match = MONTH.exec(month);
  if (!match) throw new RangeError(`Not a calendar month: ${month}`);
  return { year: Number(match[1]), month: Number(match[2]) };
}

export function monthFrom(year: number, month: number): CalendarMonth {
  const index = monthIndex(year, month);
  const targetYear = Math.floor(index / 12);
  return `${pad(targetYear, 4)}-${pad(index - targetYear * 12 + 1, 2)}`;
}

export function addMonthsToMonth(month: CalendarMonth, amount: number): CalendarMonth {
  const { year, month: number } = monthPartsOf(month);
  return monthFrom(year, number + amount);
}

/** How many months `later` is after `earlier`; negative when it is before. */
export function monthsBetween(earlier: CalendarMonth, later: CalendarMonth): number {
  const a = monthPartsOf(earlier);
  const b = monthPartsOf(later);
  return monthIndex(b.year, b.month) - monthIndex(a.year, a.month);
}

export function firstDayOfMonth(month: CalendarMonth): CalendarDay {
  return `${month}-01`;
}

export function lastDayOfMonth(month: CalendarMonth): CalendarDay {
  const { year, month: number } = monthPartsOf(month);
  return dayOf(year, number, daysInMonth(year, number));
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
export function monthWeeks(month: CalendarMonth, firstDayOfWeek: number): (CalendarDay | null)[][] {
  const first = firstDayOfMonth(month);
  const last = lastDayOfMonth(month);
  const start = startOfWeek(first, firstDayOfWeek);
  return Array.from({ length: 6 }, (_, week) =>
    Array.from({ length: 7 }, (_, weekday) => {
      const day = addDays(start, week * 7 + weekday);
      return day >= first && day <= last ? day : null;
    }),
  );
}

/** The twelve months of a year in four rows of three: the month view's grid. */
export function yearMonths(year: number): CalendarMonth[][] {
  return Array.from({ length: 4 }, (_, row) => Array.from({ length: 3 }, (_, column) => monthFrom(year, row * 3 + column + 1)));
}

// ---------------------------------------------------------------------------
// Typing
// ---------------------------------------------------------------------------

/** Date order as the regional format names it: day–month–year, month–day–year, year–month–day. */
export type TypedOrder = 'DMY' | 'MDY' | 'YMD';

/**
 * A month as a field shows it, in the order and with the separator in force: «09/2026» to a reader
 * of day-first or month-first dates, «2026-09» to one of year-first dates. A month has no day, so
 * the two orders that differ only in where the day goes write it the same way.
 */
export function writeTypedMonth(month: CalendarMonth | null | undefined, order: TypedOrder, separator: string): string {
  if (!month || !isCalendarMonth(month)) return '';
  const [year, number] = month.split('-');
  return order === 'YMD' ? `${year}${separator}${number}` : `${number}${separator}${year}`;
}

/**
 * What a person typed, read as a month — or `null` when it is not one. Any of `/ - .` or a space
 * between the parts; a four-digit part is the year wherever it is, because «2026/09» cannot be
 * misread; a two-digit year is this century.
 */
export function readTypedMonth(text: string | null | undefined, order: TypedOrder): CalendarMonth | null {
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
  return month >= 1 && month <= 12 ? monthFrom(year, month) : null;
}

/**
 * A date typed as digits only — «01092026», «010926» — with the separators put back in the order in
 * force, so a phone's numeric keypad, which has no «/», can still type one. Anything else is
 * returned as it came.
 */
export function expandCompactDate(text: string, order: TypedOrder): string {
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

function expandCompact(text: string, order: TypedOrder | 'MY' | 'YM'): string {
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

function monthIndex(year: number, month: number): number {
  return year * 12 + (month - 1);
}

function normaliseWeekday(value: number): Weekday {
  return ((((Math.trunc(value) || 0) % 7) + 7) % 7) as Weekday;
}

function written(date: Date): CalendarDay {
  return `${pad(date.getUTCFullYear(), 4)}-${pad(date.getUTCMonth() + 1, 2)}-${pad(date.getUTCDate(), 2)}`;
}

function pad(value: number, length: number): string {
  return String(value).padStart(length, '0');
}
