import { EntityManager } from 'typeorm';
import { instantsOfDays, type IsoDate } from '@virtex/shared/formats';
import { fiscalDate, organizationTimeZone } from '../../shared/fiscal-clock';
import { companyOf } from './company.contract';

/**
 * Today, as the company's books read it: the calendar date in its fiscal time zone.
 *
 * A document dated from the server clock in UTC is dated tomorrow for every tenant west of
 * Greenwich after its evening — and a document dated past a period close lands in a month already
 * reported. Every module that defaults a document's date to "today" asks here.
 */
export async function organizationToday(manager: EntityManager, organizationId: string): Promise<string> {
  return fiscalDate(await organizationTimeZoneOf(manager, organizationId));
}

/** The company's fiscal time zone, for a caller that turns several instants into its dates. */
export async function organizationTimeZoneOf(manager: EntityManager, organizationId: string): Promise<string> {
  return organizationTimeZone(await companyOf(manager, organizationId));
}

/**
 * The instants between which something recorded with its time falls on the days `from` to `to` of the
 * company: from `start`, inclusive, to `end`, exclusive; null on a side left open.
 *
 * What a filter by day asks a table that keeps instants. A date compared as an instant is midnight in
 * UTC, which in Santo Domingo is eight in the evening of the day before: a filter for the 14th showed
 * the evening of the 13th and hid the evening of the 14th.
 */
export async function organizationDays(
  manager: EntityManager,
  organizationId: string,
  { from, to }: { from?: IsoDate | null; to?: IsoDate | null },
): Promise<{ start: Date | null; end: Date | null }> {
  if (!from && !to) return { start: null, end: null };
  return instantsOfDays(await organizationTimeZoneOf(manager, organizationId), from, to);
}
