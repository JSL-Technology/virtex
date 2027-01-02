import { EntityManager } from 'typeorm';
import { fiscalDate } from '../../shared/fiscal-clock';
import { existingCompanyOf } from './company.contract';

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

/**
 * The company's fiscal time zone, for a caller that turns several instants into its dates.
 *
 * The zone as stored: a fact of the company, set when it was created and checked by PostgreSQL
 * (`CompanyCalendarFacts1790203730000`), with no value that stands for «not set».
 *
 * @throws NotFoundError when the company does not exist, or the caller may not see it: a document
 *   is never dated on a clock that is not its company's.
 */
export async function organizationTimeZoneOf(manager: EntityManager, organizationId: string): Promise<string> {
  return (await existingCompanyOf(manager, organizationId)).timezone;
}

/** The company's calendar: the clock its books are dated on, and the day they started. */
export interface OrganizationCalendar {
  /** The IANA zone its documents are dated in. */
  timeZone: string;
  /** `YYYY-MM-DD`: today in that zone. */
  today: string;
  /**
   * `YYYY-MM-DD`: the day the company started keeping its books here, in that zone
   * (`organizations.books_opened_on`). The months before it are not the company's to close or to
   * report, unless something was posted in them.
   */
  booksOpenedOn: string;
}

/**
 * The company's calendar facts, read once: what a screen that judges a period overdue, or a return
 * due, needs of its company. The query that judges it takes them as parameters instead of reading
 * the company's row (`verify:company-facts`).
 *
 * @throws NotFoundError when the company does not exist, or the caller may not see it.
 */
export async function organizationCalendar(
  manager: EntityManager,
  organizationId: string,
  at: Date = new Date(),
): Promise<OrganizationCalendar> {
  const company = await existingCompanyOf(manager, organizationId);
  return { timeZone: company.timezone, today: fiscalDate(company.timezone, at), booksOpenedOn: company.booksOpenedOn };
}
