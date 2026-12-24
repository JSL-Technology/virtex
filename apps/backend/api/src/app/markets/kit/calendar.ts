import { addDaysIso, monthBounds, toUtcDate } from '../../common/dates';
import {
  DEADLINE_RULES,
  DEADLINE_SHIFTS,
  type Deadline,
  type DeadlineRuleKind,
  type DeadlineShift,
  FILING_AUDIENCES,
  FILING_FREQUENCIES,
  type Filer,
  type FilingAudience,
  type FilingCalendar,
  type FilingFrequency,
  type FilingObligation,
  type Holiday,
  type HolidayCalendar,
  type HolidayScope,
  type MarketCalendar,
} from '../contracts/calendar';
import type {
  PublishedCell,
  PublishedContent,
  PublishedDatasetHandle,
  PublishedIssue,
  PublishedRow,
  PublishedSource,
  PublishedTable,
  WatchedPublication,
} from '../contracts/publications';
import { notImplemented } from './coverage';
import { publishedDataset } from './published-dataset';

/** A market whose working days and deadlines the product does not keep yet. */
export const NO_CALENDAR: MarketCalendar = { holidays: null, deadlines: null, coverage: notImplemented() };

const isWeekend = (day: string): boolean => [0, 6].includes(toUtcDate(day).getUTCDay());
const lastDayOfMonth = (year: number, month: number): string => monthBounds(year, month).to;
const pad = (value: number): string => String(value).padStart(2, '0');

// ── Holidays ────────────────────────────────────────────────────────────────────────────────────

const HOLIDAYS_TABLE: PublishedTable = {
  name: 'holidays',
  key: ['date'],
  minRows: 5,
  columns: [
    { name: 'date', type: 'date', required: true },
    { name: 'name', type: 'text', required: true, maxLength: 120 },
    { name: 'scope', type: 'choice', required: true, choices: ['NATIONAL', 'BANK'] },
  ],
};

const YEARS_TABLE: PublishedTable = {
  name: 'years',
  key: ['year'],
  minRows: 1,
  columns: [
    { name: 'year', type: 'integer', required: true, min: 2020, max: 2100 },
    // Known by law but not yet published —the authority may still move a day or add one— is not the
    // same as settled: a deadline counted on it says so.
    { name: 'published', type: 'boolean', required: true },
    { name: 'source', type: 'text', required: true, maxLength: 300 },
  ],
};

/** Fewer holidays than this in a year is a year half entered. No market of the product has fewer. */
const FEWEST_HOLIDAYS_A_YEAR = 5;

export interface HolidaysDataset {
  readonly country: string;
  readonly authority: string;
  readonly years: ReadonlyArray<{ readonly year: number; readonly published: boolean; readonly source: string }>;
  /** `[date, name]`, or `[date, name, 'BANK']` for the days only banks close. */
  readonly days: ReadonlyArray<readonly [string, string] | readonly [string, string, HolidayScope]>;
  readonly source: PublishedSource;
  readonly watched: readonly WatchedPublication[];
}

/** The public holidays of a market, by year, as its authority publishes them. */
export function holidaysDataset(options: HolidaysDataset): PublishedDatasetHandle<HolidayCalendar> {
  return publishedDataset<HolidayCalendar>({
    key: `${options.country}.HOLIDAYS`,
    country: options.country,
    subject: 'holidays',
    authority: options.authority,
    tables: [YEARS_TABLE, HOLIDAYS_TABLE],
    factory: {
      content: {
        years: options.years.map((year) => ({ ...year })),
        holidays: options.days.map(([date, name, scope]) => ({ date, name, scope: scope ?? 'NATIONAL' })),
      },
      source: options.source,
    },
    read: (content) =>
      holidayCalendar(
        (content['holidays'] ?? []) as unknown as readonly Holiday[],
        (content['years'] ?? []).filter((year) => year['published'] === true).map((year) => Number(year['year'])),
      ),
    check: checkYears,
    confirmedUntil: null,
    coversUntil: (content) => {
      const settled = (content['years'] ?? []).filter((year) => year['published'] === true).map((year) => Number(year['year']));
      return settled.length > 0 ? `${Math.max(...settled)}-12-31` : null;
    },
    warnDays: 75,
    watched: options.watched,
  });
}

function checkYears(content: PublishedContent): PublishedIssue[] {
  const declared = (content['years'] ?? []).map((row) => Number(row['year'])).sort((a, b) => a - b);
  const count = new Map(declared.map((year) => [year, 0]));
  const issue = (key: string, table: string, row: number | null, column: string, args: Record<string, number>): PublishedIssue => ({
    key: `published_data.issue.${key}`, table, row, column, args,
  });
  const issues: PublishedIssue[] = [];
  (content['holidays'] ?? []).forEach((row, index) => {
    const year = Number(String(row['date']).slice(0, 4));
    if (count.has(year)) count.set(year, (count.get(year) as number) + 1);
    else issues.push(issue('year_not_declared', 'holidays', index + 1, 'date', { year }));
  });
  for (const [year, found] of count) if (found < FEWEST_HOLIDAYS_A_YEAR) issues.push(issue('year_incomplete', 'years', null, 'year', { year, found }));
  declared.slice(1).forEach((year, index) => {
    if (year !== declared[index] + 1) issues.push(issue('year_missing', 'years', null, 'year', { year: year - 1 }));
  });
  return issues;
}

export function holidayCalendar(holidays: readonly Holiday[], publishedYears: readonly number[]): HolidayCalendar {
  const byDay = new Map(holidays.map((holiday) => [holiday.date, holiday]));
  const settled = new Set(publishedYears);
  return {
    all: holidays,
    settled: (day) => settled.has(Number(day.slice(0, 4))),
    on: (day, scope) => {
      const holiday = byDay.get(day);
      // A day nobody works is also one the banks do not.
      return holiday && (holiday.scope === 'NATIONAL' || scope === 'BANK') ? holiday : null;
    },
  };
}

export const NO_HOLIDAYS = holidayCalendar([], []);

export const isWorkingDay = (day: string, holidays: HolidayCalendar, scope: HolidayScope = 'NATIONAL'): boolean => !isWeekend(day) && holidays.on(day, scope) === null;

/** The day itself when somebody works on it, or the nearest one after (or before) that somebody does. */
export function workingDayFrom(day: string, step: 1 | -1, holidays: HolidayCalendar, scope: HolidayScope = 'NATIONAL'): string {
  let candidate = day;
  // Ten days in a row without a working one do not exist: past them the data is wrong.
  for (let i = 0; i < 31; i++) {
    if (isWorkingDay(candidate, holidays, scope)) return candidate;
    candidate = addDaysIso(candidate, step);
  }
  return day;
}

/** The next day somebody works after this one, whether or not somebody works on this one. */
export const nextWorkingDay = (day: string, holidays: HolidayCalendar, scope: HolidayScope = 'NATIONAL'): string => workingDayFrom(addDaysIso(day, 1), 1, holidays, scope);

// ── Periods ─────────────────────────────────────────────────────────────────────────────────────

const MONTHS_OF: Readonly<Record<FilingFrequency, number>> = { MONTHLY: 1, BIMONTHLY: 2, QUARTERLY: 3, FOUR_MONTHLY: 4, SEMIANNUAL: 6, ANNUAL: 12, FISCAL_YEAR: 12 };
const LETTER_OF: Partial<Record<FilingFrequency, string>> = { BIMONTHLY: 'B', QUARTERLY: 'Q', FOUR_MONTHLY: 'C', SEMIANNUAL: 'S' };

/** The last month of a period, as its year and month; null when the text is not a period of that frequency. */
export function endOfPeriod(frequency: FilingFrequency, period: string, fiscalYearEndMonth: number): { year: number; month: number } | null {
  if (frequency === 'ANNUAL' || frequency === 'FISCAL_YEAR') {
    if (!/^\d{4}$/.test(period)) return null;
    // A fiscal year is named after the year it closes in.
    return { year: Number(period), month: frequency === 'ANNUAL' ? 12 : fiscalYearEndMonth };
  }
  if (frequency === 'MONTHLY') {
    const match = period.match(/^(\d{4})-(0[1-9]|1[0-2])$/);
    return match ? { year: Number(match[1]), month: Number(match[2]) } : null;
  }
  const match = period.match(/^(\d{4})-([BQCS])(\d)$/);
  if (!match || match[2] !== LETTER_OF[frequency]) return null;
  const month = Number(match[3]) * MONTHS_OF[frequency];
  return month >= 1 && month <= 12 ? { year: Number(match[1]), month } : null;
}

function periodEndingIn(frequency: FilingFrequency, year: number, month: number, fiscalYearEndMonth: number): string | null {
  if (frequency === 'FISCAL_YEAR') return month === fiscalYearEndMonth ? String(year) : null;
  if (frequency === 'ANNUAL') return month === 12 ? String(year) : null;
  if (frequency === 'MONTHLY') return `${year}-${pad(month)}`;
  const months = MONTHS_OF[frequency];
  return month % months === 0 ? `${year}-${LETTER_OF[frequency]}${month / months}` : null;
}

// ── Deadlines ───────────────────────────────────────────────────────────────────────────────────

const PERIOD = '\\d{4}(-(0[1-9]|1[0-2]|B[1-6]|Q[1-4]|C[1-3]|S[12]))?';
const ENDINGS = '\\d{1,2}(,\\d{1,2})*';
const MONTHS = '(1[0-2]|[1-9])(,(1[0-2]|[1-9]))*';

const DEADLINE_TABLES: readonly PublishedTable[] = [
  {
    name: 'obligations',
    key: ['code'],
    minRows: 1,
    columns: [
      { name: 'code', type: 'text', required: true, maxLength: 40, pattern: '[A-Z0-9][A-Z0-9_-]*' },
      { name: 'name', type: 'text', required: true, maxLength: 200 },
      { name: 'authority', type: 'text', required: true, maxLength: 60 },
      { name: 'frequency', type: 'choice', required: true, choices: FILING_FREQUENCIES },
      { name: 'audience', type: 'choice', required: true, choices: FILING_AUDIENCES },
      { name: 'filing', type: 'text', required: false, maxLength: 40 },
    ],
  },
  {
    name: 'rules',
    key: ['obligation', 'endings', 'months', 'from'],
    validity: { from: 'from', to: 'to', per: ['obligation', 'endings', 'months'] },
    columns: [
      { name: 'obligation', type: 'text', required: true, maxLength: 40 },
      // The endings of the tax number it is for, where the authority staggers them: «0,1».
      { name: 'endings', type: 'text', required: false, maxLength: 200, pattern: ENDINGS },
      // Only for the periods that end in these months, where the rule of the others is another: «2».
      { name: 'months', type: 'text', required: false, maxLength: 30, pattern: MONTHS },
      { name: 'rule', type: 'choice', required: true, choices: DEADLINE_RULES },
      { name: 'day', type: 'integer', required: false, min: 1, max: 400 },
      { name: 'monthsAfter', type: 'integer', required: true, min: 0, max: 24 },
      { name: 'shift', type: 'choice', required: true, choices: DEADLINE_SHIFTS },
      // Working days counted from there: how an authority staggers one deadline, so that a holiday
      // moves the whole row of them.
      { name: 'plusWorkingDays', type: 'integer', required: true, min: 0, max: 31 },
      { name: 'closedWith', type: 'choice', required: true, choices: ['NATIONAL', 'BANK'] },
      { name: 'from', type: 'date', required: true },
      { name: 'to', type: 'date', required: false },
      { name: 'legalBasis', type: 'text', required: true, maxLength: 500 },
    ],
  },
  {
    name: 'dates',
    key: ['obligation', 'period', 'endings'],
    columns: [
      { name: 'obligation', type: 'text', required: true, maxLength: 40 },
      { name: 'period', type: 'text', required: true, maxLength: 7, pattern: PERIOD },
      { name: 'endings', type: 'text', required: false, maxLength: 200, pattern: ENDINGS },
      { name: 'dueOn', type: 'date', required: true },
      { name: 'legalBasis', type: 'text', required: true, maxLength: 500 },
    ],
  },
];

interface DeadlineRuleRow {
  readonly obligation: string;
  readonly endings: string | null;
  readonly months: string | null;
  readonly rule: DeadlineRuleKind;
  readonly day: number | null;
  readonly monthsAfter: number;
  readonly shift: DeadlineShift;
  readonly plusWorkingDays: number;
  readonly closedWith: HolidayScope;
  readonly from: string;
  readonly to: string | null;
  readonly legalBasis: string;
}

interface PublishedDeadlineRow {
  readonly obligation: string;
  readonly period: string;
  readonly endings: string | null;
  readonly dueOn: string;
  readonly legalBasis: string;
}

export interface DeadlinesDataset {
  readonly country: string;
  readonly authority: string;
  readonly obligations: ReadonlyArray<FilingObligation>;
  readonly rules: readonly DeadlineRuleRow[];
  readonly dates: readonly PublishedDeadlineRow[];
  readonly source: PublishedSource;
  readonly confirmedUntil: string;
  readonly watched: readonly WatchedPublication[];
  /** The digits an authority staggers its deadlines by, from the tax number. The whole number by default. */
  readonly staggeredBy?: (taxId: string) => string;
}

/** One rule per group of endings, each due a working day after the one before: `['0,1', '2,3', …]`. */
export const staggeredRules = (groups: readonly string[], first: Omit<DeadlineRuleRow, 'endings'>, skip = 0): DeadlineRuleRow[] =>
  groups.map((endings, index) => ({ ...first, endings, plusWorkingDays: first.plusWorkingDays + index + skip }));

/** A rule every filer has at once, from a date on: the ordinary case, spelled once. */
export const deadlineRule = (
  obligation: string,
  rule: DeadlineRuleKind,
  day: number | null,
  monthsAfter: number,
  legalBasis: string,
  other: Partial<Pick<DeadlineRuleRow, 'endings' | 'months' | 'shift' | 'plusWorkingDays' | 'closedWith' | 'from' | 'to'>> = {},
): DeadlineRuleRow => ({ obligation, endings: null, months: null, rule, day, monthsAfter, shift: 'NEXT', plusWorkingDays: 0, closedWith: 'NATIONAL', from: '2020-01-01', to: null, legalBasis, ...other });

export const obligation = (
  code: string,
  name: string,
  authority: string,
  frequency: FilingFrequency,
  audience: FilingAudience = 'ALL',
  filing: string | null = null,
): FilingObligation => ({ code, name, authority, frequency, audience, filing });

/** Every return of a market and when it is due: by the dates its authority publishes, or by the rule it does. */
export function deadlinesDataset(options: DeadlinesDataset): PublishedDatasetHandle<FilingCalendar> {
  const content: PublishedContent = {
    obligations: options.obligations.map((row) => ({ ...row })),
    rules: options.rules.map((row) => ({ ...row })),
    dates: options.dates.map((row) => ({ ...row })),
  };
  return publishedDataset<FilingCalendar>({
    key: `${options.country}.DEADLINES`,
    country: options.country,
    subject: 'filing_calendar',
    authority: options.authority,
    tables: DEADLINE_TABLES,
    factory: { content, source: options.source },
    read: (published) => filingCalendar(published, options.staggeredBy ?? ((taxId) => taxId)),
    check: checkDeadlines,
    coversUntil: lastPublishedDeadline,
    confirmedUntil: options.confirmedUntil,
    warnDays: 60,
    watched: options.watched,
  });
}

function checkDeadlines(content: PublishedContent): PublishedIssue[] {
  const known = new Map((content['obligations'] ?? []).map((row) => [String(row['code']), row]));
  const issues: PublishedIssue[] = [];
  const issue = (key: string, table: string, row: number, column: string, args?: PublishedIssue['args']): void => {
    issues.push({ key: `published_data.issue.${key}`, table, row, column, ...(args ? { args } : {}) });
  };
  const answered = new Set<string>();
  (content['rules'] ?? []).forEach((row, index) => {
    answered.add(String(row['obligation']));
    if (!known.has(String(row['obligation']))) issue('unknown_obligation', 'rules', index + 1, 'obligation');
    const needsDay = ['DAY_OF_MONTH', 'BUSINESS_DAY', 'DAYS_AFTER'].includes(String(row['rule']));
    if (needsDay && row['day'] === null) issue('required', 'rules', index + 1, 'day');
    if (row['rule'] === 'DAY_OF_MONTH' && Number(row['day']) > 31) issue('above_maximum', 'rules', index + 1, 'day', { maximum: 31 });
    if (row['rule'] === 'BUSINESS_DAY' && Number(row['day']) > 23) issue('above_maximum', 'rules', index + 1, 'day', { maximum: 23 });
  });
  (content['dates'] ?? []).forEach((row, index) => {
    const obligationRow = known.get(String(row['obligation']));
    answered.add(String(row['obligation']));
    if (!obligationRow) {
      issue('unknown_obligation', 'dates', index + 1, 'obligation');
      return;
    }
    const end = endOfPeriod(obligationRow['frequency'] as FilingFrequency, String(row['period']), 12);
    if (!end) {
      issue('period_not_of_that_frequency', 'dates', index + 1, 'period');
      return;
    }
    // A deadline before its period ends is a date typed for another year.
    if (String(row['dueOn']) <= `${end.year}-${pad(end.month)}-01`) issue('due_before_period_ends', 'dates', index + 1, 'dueOn');
  });
  issues.push(...endingsLeftOut('rules', content['rules'] ?? [], (row) => `${row['obligation']}|${row['months']}|${row['from']}`));
  // The dates of an obligation with a rule are the exceptions to it: there, some endings are enough.
  const ruled = new Set((content['rules'] ?? []).map((row) => row['obligation']));
  issues.push(...endingsLeftOut('dates', (content['dates'] ?? []).filter((row) => !ruled.has(row['obligation'])), (row) => `${row['obligation']}|${row['period']}`));
  (content['obligations'] ?? []).forEach((row, index) => {
    if (!answered.has(String(row['code']))) issue('obligation_without_deadline', 'obligations', index + 1, 'code');
  });
  return issues;
}

/** Tax numbers nobody gave a date to: a staggered row that was forgotten. */
function endingsLeftOut(table: string, rows: readonly PublishedRow[], groupOf: (row: PublishedRow) => string): PublishedIssue[] {
  const issues: PublishedIssue[] = [];
  for (const group of groupBy(rows, groupOf).values()) {
    if (group.some((row) => row['endings'] === null)) continue;
    const endings = group.flatMap((row) => String(row['endings']).split(','));
    const missing = Array.from({ length: 100 }, (_, n) => pad(n)).filter((number) => !endings.some((ending) => number.endsWith(ending)));
    if (missing.length > 0) {
      const named = group[0]['obligation'] as string;
      issues.push({ key: 'published_data.issue.endings_left_out', table, row: null, column: 'endings', args: { obligation: named, missing: missing.slice(0, 5).join(', ') } });
    }
  }
  return issues;
}

/** An obligation with no rule is known as far as its dates: the first of them to run out says how far the calendar reaches. */
function lastPublishedDeadline(content: PublishedContent): string | null {
  const ruled = new Set((content['rules'] ?? []).filter((row) => row['to'] === null).map((row) => row['obligation']));
  const last = new Map<PublishedCell, string>();
  for (const row of content['dates'] ?? []) {
    const dueOn = String(row['dueOn']);
    if (!ruled.has(row['obligation']) && dueOn > (last.get(row['obligation']) ?? '')) last.set(row['obligation'], dueOn);
  }
  return [...last.values()].sort()[0] ?? null;
}

/** The longest a return is due after its period ends: how far back a window has to look. */
const FARTHEST_MONTHS = 26;

function filingCalendar(content: PublishedContent, staggeredBy: (taxId: string) => string): FilingCalendar {
  const obligations = (content['obligations'] ?? []) as unknown as readonly FilingObligation[];
  const byCode = new Map(obligations.map((row) => [row.code, row]));
  const rulesOf = groupBy((content['rules'] ?? []) as unknown as readonly DeadlineRuleRow[], (row) => row.obligation);
  const datesOf = groupBy((content['dates'] ?? []) as unknown as readonly PublishedDeadlineRow[], (row) => `${row.obligation}|${row.period}`);

  /** The row for a filer: the one that names its ending, or the one for everybody. `unsure` when the endings matter and the number is not known. */
  const pick = <R extends { readonly endings: string | null }>(rows: readonly R[], filer: Filer): { row: R; unsure: boolean } | null => {
    const digits = filer.taxId ? staggeredBy(filer.taxId) : '';
    const own = digits === '' ? undefined : rows.find((row) => row.endings !== null && row.endings.split(',').some((ending) => digits.endsWith(ending)));
    if (own) return { row: own, unsure: false };
    const everybody = rows.find((row) => row.endings === null);
    if (everybody) return { row: everybody, unsure: false };
    // Without the number, the earliest of the staggered dates: warning early is the mistake that
    // costs nothing. With it, a row for other endings is somebody else's date.
    return digits === '' && rows.length > 0 ? { row: rows[0], unsure: true } : null;
  };

  const deadlineOf: FilingCalendar['deadlineOf'] = (code, period, filer, holidays) => {
    const found = byCode.get(code);
    const end = found && endOfPeriod(found.frequency, period, filer.fiscalYearEndMonth);
    if (!found || !end) return null;
    const periodEnd = lastDayOfMonth(end.year, end.month);
    const base = { obligation: found, period, periodEnd };

    const published = pick([...(datesOf.get(`${code}|${period}`) ?? [])].sort((a, b) => a.dueOn.localeCompare(b.dueOn)), filer);
    if (published) {
      return { ...base, dueOn: published.row.dueOn, movedFrom: null, basis: 'PUBLISHED', provisional: published.unsure, legalBasis: published.row.legalBasis };
    }
    // The rule in force when the period ended is the one that counts its deadline.
    const all = (rulesOf.get(code) ?? []).filter((rule) => rule.from <= periodEnd && (rule.to === null || periodEnd <= rule.to));
    const ofThatMonth = all.filter((rule) => rule.months?.split(',').includes(String(end.month)));
    const inForce = ofThatMonth.length > 0 ? ofThatMonth : all.filter((rule) => rule.months === null);
    const rule = pick([...inForce].sort((a, b) => (a.day ?? 31) - (b.day ?? 31) || a.plusWorkingDays - b.plusWorkingDays), filer);
    if (!rule) return null;
    const { dueOn, nominal } = countedBy(rule.row, end, holidays);
    return {
      ...base,
      dueOn,
      // A deadline counted in working days did not move: that is the day the rule names.
      movedFrom: nominal === dueOn || rule.row.plusWorkingDays > 0 ? null : nominal,
      basis: 'RULE',
      provisional: rule.unsure || !holidays.settled(dueOn),
      legalBasis: rule.row.legalBasis,
    };
  };

  return {
    obligations,
    deadlineOf,
    between: (from, to, filer, holidays) => {
      const [year, month] = to.split('-').map(Number);
      const found: Deadline[] = [];
      for (const { code, frequency } of obligations) {
        for (let back = 0; back <= FARTHEST_MONTHS; back++) {
          const end = new Date(Date.UTC(year, month - 1 - back, 1));
          const period = periodEndingIn(frequency, end.getUTCFullYear(), end.getUTCMonth() + 1, filer.fiscalYearEndMonth);
          const deadline = period && deadlineOf(code, period, filer, holidays);
          if (deadline && deadline.dueOn >= from && deadline.dueOn <= to) found.push(deadline);
        }
      }
      return found.sort((a, b) => a.dueOn.localeCompare(b.dueOn) || a.obligation.code.localeCompare(b.obligation.code) || a.period.localeCompare(b.period));
    },
  };
}

function countedBy(rule: DeadlineRuleRow, end: { year: number; month: number }, holidays: HolidayCalendar): { dueOn: string; nominal: string } {
  if (rule.rule === 'DAYS_AFTER') {
    const nominal = addDaysIso(lastDayOfMonth(end.year, end.month), rule.day as number);
    return { nominal, dueOn: shifted(nominal, rule, holidays) };
  }
  const month = new Date(Date.UTC(end.year, end.month - 1 + rule.monthsAfter, 1));
  const [year, number] = [month.getUTCFullYear(), month.getUTCMonth() + 1];
  const last = lastDayOfMonth(year, number);
  if (rule.rule === 'LAST_BUSINESS_DAY') {
    const day = workingDayFrom(last, -1, holidays, rule.closedWith);
    return { nominal: day, dueOn: day };
  }
  if (rule.rule === 'BUSINESS_DAY') {
    let day = workingDayFrom(`${year}-${pad(number)}-01`, 1, holidays, rule.closedWith);
    for (let n = 1; n < (rule.day as number); n++) day = nextWorkingDay(day, holidays, rule.closedWith);
    return { nominal: day, dueOn: day };
  }
  // «The 30th» of a month with fewer days is its last.
  const nominal = rule.rule === 'LAST_DAY' || (rule.day as number) >= Number(last.slice(8)) ? last : `${year}-${pad(number)}-${pad(rule.day as number)}`;
  return { nominal, dueOn: shifted(nominal, rule, holidays) };
}

function shifted(day: string, rule: DeadlineRuleRow, holidays: HolidayCalendar): string {
  let dueOn = rule.shift === 'NONE' ? day : workingDayFrom(day, rule.shift === 'PREVIOUS' ? -1 : 1, holidays, rule.closedWith);
  if (rule.shift === 'NEXT_WITHIN_MONTH' && dueOn.slice(0, 7) !== day.slice(0, 7)) dueOn = workingDayFrom(day, -1, holidays, rule.closedWith);
  for (let i = 0; i < rule.plusWorkingDays; i++) dueOn = nextWorkingDay(dueOn, holidays, rule.closedWith);
  return dueOn;
}

function groupBy<R>(rows: readonly R[], keyOf: (row: R) => string): Map<string, R[]> {
  const groups = new Map<string, R[]>();
  for (const row of rows) groups.set(keyOf(row), [...(groups.get(keyOf(row)) ?? []), row]);
  return groups;
}
