/**
 * Dates as a company's books read them, for the live verifiers.
 *
 * The server dates and validates documents on the company's clock (`organizationToday`). A
 * verifier that took "today" from `new Date().toISOString()` sent tomorrow every evening west of
 * Greenwich — from 20:00 in Santo Domingo — and a check that posts a document dated today was
 * refused as dated in the future: CI passed or failed by the hour it ran.
 */
import { fiscalDate } from '../../../apps/backend/api/src/app/shared/fiscal-clock';

/** `YYYY-MM-DD` `days` calendar days from `iso` — counted on the calendar, not as 24 h steps. */
export function shiftDay(iso: string, days: number): string {
  const [year, month, dayOfMonth] = iso.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, dayOfMonth + days)).toISOString().slice(0, 10);
}

/** The company's calendar day `offset` days from its today, in its fiscal time zone. */
export function companyDay(timeZone: string, offset = 0): string {
  return shiftDay(fiscalDate(timeZone), offset);
}
