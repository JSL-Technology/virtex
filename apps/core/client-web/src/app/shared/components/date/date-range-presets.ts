import {
  CalendarDay,
  CalendarMonth,
  addDays,
  addMonths,
  addYears,
  clipRange,
  endOfMonth,
  endOfQuarter,
  endOfWeek,
  endOfYear,
  monthOf,
  startOfMonth,
  startOfQuarter,
  startOfWeek,
  startOfYear,
} from './calendar';

/**
 * The quick periods a range picker can offer, by what they mean — never by how many days they
 * span. The label of each is `shared.date_range.preset.<id>`.
 *
 * ## What «this month» means
 *
 * The whole calendar period, first to last day, as the books close it: «this month» on an income
 * statement is the month, not the month so far. A field that cannot reach the future (`max` is
 * today) cuts it at today, which IS the month so far — so the same preset is right for a report and
 * for a filter on what already happened, without two presets that differ by a day.
 */
export const DATE_RANGE_PRESETS = [
  'today',
  'yesterday',
  'this_week',
  'last_week',
  'last_7_days',
  'last_30_days',
  'this_month',
  'last_month',
  'next_month',
  'this_quarter',
  'last_quarter',
  'next_quarter',
  'this_year',
  'last_year',
  'next_year',
  'year_to_date',
  'last_12_months',
] as const;
export type DateRangePreset = (typeof DATE_RANGE_PRESETS)[number];

/** What a list or a report filters by when nobody chose otherwise. */
export const FILTER_PRESETS: readonly DateRangePreset[] = [
  'today',
  'yesterday',
  'last_7_days',
  'last_30_days',
  'this_month',
  'last_month',
  'this_quarter',
  'last_quarter',
  'this_year',
  'last_year',
];

/** For a validity — a price list, a tax rate —, which starts now or later. */
export const VALIDITY_PRESETS: readonly DateRangePreset[] = ['this_month', 'next_month', 'this_quarter', 'next_quarter', 'this_year', 'next_year'];

/**
 * Whole accounting periods: what a financial statement is read for, and the default of a range of
 * whole months. Every one is whole months — a month range offers nothing else.
 */
export const ACCOUNTING_PRESETS: readonly DateRangePreset[] = [
  'this_month',
  'last_month',
  'this_quarter',
  'last_quarter',
  'year_to_date',
  'this_year',
  'last_year',
  'last_12_months',
];

/** The presets that are whole months, and can therefore be offered in a month range. */
const WHOLE_MONTHS: ReadonlySet<DateRangePreset> = new Set<DateRangePreset>([
  'this_month',
  'last_month',
  'next_month',
  'this_quarter',
  'last_quarter',
  'next_quarter',
  'this_year',
  'last_year',
  'next_year',
  'year_to_date',
  'last_12_months',
]);

export function isDateRangePreset(value: unknown): value is DateRangePreset {
  return typeof value === 'string' && (DATE_RANGE_PRESETS as readonly string[]).includes(value);
}

/** Whether a preset spans whole months, so a month range can offer it. */
export function isWholeMonths(preset: DateRangePreset): boolean {
  return WHOLE_MONTHS.has(preset);
}

/**
 * The days a preset covers, counted from `today` — the company's today, in its timezone.
 *
 * `firstDayOfWeek` decides where «this week» starts: Monday in most of the world, Sunday in the
 * Dominican Republic and the United States, Saturday in much of the Middle East.
 */
export function presetDays(preset: DateRangePreset, today: CalendarDay, firstDayOfWeek = 1): { start: CalendarDay; end: CalendarDay } {
  switch (preset) {
    case 'today':
      return { start: today, end: today };
    case 'yesterday': {
      const yesterday = addDays(today, -1);
      return { start: yesterday, end: yesterday };
    }
    case 'this_week':
      return { start: startOfWeek(today, firstDayOfWeek), end: endOfWeek(today, firstDayOfWeek) };
    case 'last_week': {
      const lastWeek = addDays(today, -7);
      return { start: startOfWeek(lastWeek, firstDayOfWeek), end: endOfWeek(lastWeek, firstDayOfWeek) };
    }
    // «The last seven days» include today: on the 15th they are the 9th to the 15th.
    case 'last_7_days':
      return { start: addDays(today, -6), end: today };
    case 'last_30_days':
      return { start: addDays(today, -29), end: today };
    case 'this_month':
      return { start: startOfMonth(today), end: endOfMonth(today) };
    case 'last_month': {
      const lastMonth = addMonths(startOfMonth(today), -1);
      return { start: lastMonth, end: endOfMonth(lastMonth) };
    }
    case 'next_month': {
      const nextMonth = addMonths(startOfMonth(today), 1);
      return { start: nextMonth, end: endOfMonth(nextMonth) };
    }
    case 'this_quarter':
      return { start: startOfQuarter(today), end: endOfQuarter(today) };
    case 'last_quarter': {
      const lastQuarter = addMonths(startOfQuarter(today), -3);
      return { start: lastQuarter, end: endOfQuarter(lastQuarter) };
    }
    case 'next_quarter': {
      const nextQuarter = addMonths(startOfQuarter(today), 3);
      return { start: nextQuarter, end: endOfQuarter(nextQuarter) };
    }
    case 'this_year':
      return { start: startOfYear(today), end: endOfYear(today) };
    case 'last_year': {
      const lastYear = addYears(startOfYear(today), -1);
      return { start: lastYear, end: endOfYear(lastYear) };
    }
    case 'next_year': {
      const nextYear = addYears(startOfYear(today), 1);
      return { start: nextYear, end: endOfYear(nextYear) };
    }
    case 'year_to_date':
      return { start: startOfYear(today), end: today };
    // The twelve months that end with this one: October to September on the 15th of September.
    case 'last_12_months':
      return { start: addMonths(startOfMonth(today), -11), end: endOfMonth(today) };
  }
}

/** A preset as months — `this_quarter` is `2026-07` to `2026-09` — for a month range. */
export function presetMonths(preset: DateRangePreset, today: CalendarDay, firstDayOfWeek = 1): { start: CalendarMonth; end: CalendarMonth } {
  const { start, end } = presetDays(preset, today, firstDayOfWeek);
  return { start: monthOf(start), end: monthOf(end) };
}

/**
 * What applying a preset selects in a field bounded by `[min, max]`: the preset cut to the bounds,
 * or `null` when no day of it is allowed.
 */
export function presetSelection(
  preset: DateRangePreset,
  options: { today: CalendarDay; firstDayOfWeek?: number; granularity: 'day' | 'month'; min?: string | null; max?: string | null },
): { start: string; end: string } | null {
  const range =
    options.granularity === 'month'
      ? presetMonths(preset, options.today, options.firstDayOfWeek)
      : presetDays(preset, options.today, options.firstDayOfWeek);
  return clipRange(range.start, range.end, options.min, options.max);
}

/**
 * The preset a range is, if it is one — so reopening a picker on «last month» shows that period
 * marked, and the field can say «Last month» rather than only two dates. Compared after cutting to
 * the bounds, which is what applying the preset produced.
 */
export function matchingPreset(
  range: { start: string | null; end: string | null },
  presets: readonly DateRangePreset[],
  options: { today: CalendarDay; firstDayOfWeek?: number; granularity: 'day' | 'month'; min?: string | null; max?: string | null },
): DateRangePreset | null {
  if (!range.start || !range.end) return null;
  for (const preset of presets) {
    const selection = presetSelection(preset, options);
    if (selection && selection.start === range.start && selection.end === range.end) return preset;
  }
  return null;
}

