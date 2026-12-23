import { EntityManager } from 'typeorm';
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
