import type { EntityManager } from 'typeorm';

/**
 * What day it is for a company, as a contract.
 *
 * A company's day is not the server's: it is the date in the company's own time zone (a document
 * issued at 21:00 on 31 December in Santo Domingo is a document of that year, though the server's
 * clock already says January). Identity owns the organization and its time zone; the platform
 * services that need "today" or the company's zone —the numbering's yearly series, the audit
 * trail's filter by day— depend on this contract instead of on Identity's classes, and
 * `OrganizationClockModule` binds it.
 *
 * An abstract class, so it is its own injection token: nothing that needs the date boots without a
 * clock.
 */
export abstract class OrganizationClock {
  /** The company's date today, `YYYY-MM-DD`, read on `manager`'s transaction. */
  abstract today(manager: EntityManager, organizationId: string): Promise<string>;

  /**
   * The company's IANA time zone, read on `manager`'s transaction: what a query needs to state a
   * day of the company's calendar as instants (`startOfCompanyDateSql`).
   */
  abstract timeZone(manager: EntityManager, organizationId: string): Promise<string>;
}
