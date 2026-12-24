import type { Deadline, Filer, FilingObligation } from '../contracts';
import { NO_HOLIDAYS } from '../kit/calendar';
import { marketFor } from '../registry';

/** The returns a market's taxpayers file, whoever they are; empty where the product keeps no deadlines for it. */
export const filingObligationsOf = (country: string | null | undefined): readonly FilingObligation[] => marketFor(country).calendar.deadlines?.current.obligations ?? [];

/** Every deadline of a market between two days, both included, as they fall for one filer. */
export function filingDeadlinesBetween(country: string | null | undefined, from: string, to: string, filer: Filer): readonly Deadline[] {
  const { deadlines, holidays } = marketFor(country).calendar;
  return deadlines?.current.between(from, to, filer, holidays?.current ?? NO_HOLIDAYS) ?? [];
}

/** When one return, of one period, is due for one filer; null where nothing says so. */
export function filingDeadlineOf(country: string | null | undefined, obligation: string, period: string, filer: Filer): Deadline | null {
  const { deadlines, holidays } = marketFor(country).calendar;
  return deadlines?.current.deadlineOf(obligation, period, filer, holidays?.current ?? NO_HOLIDAYS) ?? null;
}
