import type { Deadline, Filer, FilingObligation, HolidayCalendar } from '../contracts';
import { NO_HOLIDAYS, nextWorkingDay, workingDayFrom } from '../kit/calendar';
import { marketFor } from '../registry';

/** The returns a market's taxpayers file, whoever they are; empty where the product keeps no deadlines for it. */
export const filingObligationsOf = (country: string | null | undefined): readonly FilingObligation[] => marketFor(country).calendar.deadlines?.current.obligations ?? [];

/** Every deadline of a market between two days, both included, as they fall for one filer. */
export function filingDeadlinesBetween(country: string | null | undefined, from: string, to: string, filer: Filer): readonly Deadline[] {
  return marketFor(country).calendar.deadlines?.current.between(from, to, filer, holidaysOf(country)) ?? [];
}

/** When one return, of one period, is due for one filer; null where nothing says so. */
export function filingDeadlineOf(country: string | null | undefined, obligation: string, period: string, filer: Filer): Deadline | null {
  return marketFor(country).calendar.deadlines?.current.deadlineOf(obligation, period, filer, holidaysOf(country)) ?? null;
}

/** The next day a market's banks open after this one. Where its holidays are not kept, the next that is not a weekend. */
export const nextBankingDay = (country: string | null | undefined, day: string): string => nextWorkingDay(day, holidaysOf(country), 'BANK');

/** The day itself when a market's banks open on it, or the last one before that they did. */
export const lastBankingDay = (country: string | null | undefined, day: string): string => workingDayFrom(day, -1, holidaysOf(country), 'BANK');

const holidaysOf = (country: string | null | undefined): HolidayCalendar => marketFor(country).calendar.holidays?.current ?? NO_HOLIDAYS;
