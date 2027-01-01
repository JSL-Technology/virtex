import { OrganizationClock } from '../../../contracts/organization-clock/organization-clock.contract';
import { OrganizationCalendarClock } from '../../../organizations/organization-clock';

/**
 * The application's organization clock, for the suites that build their services by hand.
 *
 * It is the real one, not a fake: it reads each company's date and zone on the test database, so a
 * suite sees the same calendar the application does. It lives with the test harness so that the
 * platform's own suites and helpers reach it through the platform, as the application reaches it
 * through `OrganizationClockModule`.
 */
export function organizationClockForTests(): OrganizationClock {
  return new OrganizationCalendarClock();
}
