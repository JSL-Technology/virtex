import type { CoverageLine } from './coverage';
import type { PublishedDatasetHandle } from './publications';

/**
 * The days a market works and the days its authorities expect something: the public holidays and
 * the deadline of every return (ADR-0035).
 *
 * A deadline is a date an authority publishes, or a rule it publishes and the holidays move. Both
 * change every year without a line of code changing, so both are datasets.
 */

/**
 * `NATIONAL`: nobody works. `BANK`: only the banks close, which moves a deadline paid through them
 * and no other.
 */
export type HolidayScope = 'NATIONAL' | 'BANK';

export interface Holiday {
  readonly date: string;
  /** As the market calls it, in its own language. */
  readonly name: string;
  readonly scope: HolidayScope;
}

export interface HolidayCalendar {
  /** The holiday on a day, of a scope that matters to the caller. */
  on(day: string, scope?: HolidayScope): Holiday | null;
  /** Whether the authority has published that day's year: before it does, a holiday may still move or appear. */
  settled(day: string): boolean;
  readonly all: readonly Holiday[];
}

/** How often a return is due. `FISCAL_YEAR` follows the company's own year end; `ANNUAL`, the calendar's. */
export const FILING_FREQUENCIES = ['MONTHLY', 'BIMONTHLY', 'QUARTERLY', 'FOUR_MONTHLY', 'SEMIANNUAL', 'ANNUAL', 'FISCAL_YEAR'] as const;
export type FilingFrequency = (typeof FILING_FREQUENCIES)[number];

/**
 * Who files it. `ALL`: every taxpayer. `COMPANIES` and `INDIVIDUALS`: one kind of them, where the
 * income tax of each has its own return. `EMPLOYERS`: whoever has people on the payroll. `CHOICE`:
 * it turns on something only the taxpayer knows —its size, its regime, what it withholds— so it says
 * which are its own.
 */
export const FILING_AUDIENCES = ['ALL', 'COMPANIES', 'INDIVIDUALS', 'EMPLOYERS', 'CHOICE'] as const;
export type FilingAudience = (typeof FILING_AUDIENCES)[number];

export const DEADLINE_RULES = ['DAY_OF_MONTH', 'BUSINESS_DAY', 'LAST_DAY', 'LAST_BUSINESS_DAY', 'DAYS_AFTER'] as const;
/**
 * How a deadline is counted from the end of its period: a day of a later month, the nth working day
 * of it, its last day, its last working day, or so many days after.
 */
export type DeadlineRuleKind = (typeof DEADLINE_RULES)[number];

/**
 * What a deadline that falls on a day nobody works does: it waits for the next one, comes before it,
 * stays, or waits without leaving its month (then it comes before).
 */
export const DEADLINE_SHIFTS = ['NEXT', 'PREVIOUS', 'NONE', 'NEXT_WITHIN_MONTH'] as const;
export type DeadlineShift = (typeof DEADLINE_SHIFTS)[number];

export interface FilingObligation {
  /** Stable within the market: what a company's own calendar names it by. */
  readonly code: string;
  /** The official name of the return, in the market's language. */
  readonly name: string;
  readonly authority: string;
  readonly frequency: FilingFrequency;
  readonly audience: FilingAudience;
  /** The return the product prepares for it, or that it pays a part of (`MarketReturnFiling.code`), where it does. */
  readonly filing: string | null;
}

/** What a deadline depends on besides the calendar. */
export interface Filer {
  /** In its canonical digits; some authorities stagger the deadlines by the last one. */
  readonly taxId: string | null;
  /** The last month of its fiscal year, 1 to 12. */
  readonly fiscalYearEndMonth: number;
}

/** When one return, of one period, is due. */
export interface Deadline {
  readonly obligation: FilingObligation;
  /** `2026-12`, `2026-B6`, `2026-Q4`, `2026-C3`, `2026-S2` or `2026`. */
  readonly period: string;
  /** The last day of the period, which says where it belongs in a list. */
  readonly periodEnd: string;
  readonly dueOn: string;
  /** The day the rule named, when nobody works on it and the deadline is another. */
  readonly movedFrom: string | null;
  /** `PUBLISHED`: the authority's own date. `RULE`: counted by the rule it publishes. */
  readonly basis: 'PUBLISHED' | 'RULE';
  /** Counted before that year's holidays are published, or for a filer whose tax number is not known: it may move. */
  readonly provisional: boolean;
  readonly legalBasis: string;
}

export interface FilingCalendar {
  readonly obligations: readonly FilingObligation[];
  /** The deadline of one period; null where nothing says when it is due. */
  deadlineOf(obligation: string, period: string, filer: Filer, holidays: HolidayCalendar): Deadline | null;
  /** Every deadline that falls between two days, both included, in order. */
  between(from: string, to: string, filer: Filer, holidays: HolidayCalendar): readonly Deadline[];
}

export interface MarketCalendar {
  readonly holidays: PublishedDatasetHandle<HolidayCalendar> | null;
  readonly deadlines: PublishedDatasetHandle<FilingCalendar> | null;
  readonly coverage: CoverageLine;
}
