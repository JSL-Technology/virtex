/**
 * Dates and timestamps as the tax authority reads them: in the taxpayer's own time zone.
 *
 * ## The defect this replaces
 *
 * Every fiscal timestamp was produced from the server's local clock — `new Date().getHours()` and
 * friends. Containers run in UTC, and every Latin American market this product targets is behind
 * it, by four hours in the Dominican Republic and up to six elsewhere. So an e-CF signed at 20:30
 * in Santo Domingo carried `FechaHoraFirma` of 00:30 on the FOLLOWING day: a signature dated after
 * the comprobante's own emission date, which the DGII rejects, and a sale that lands in the next
 * month's 607 whenever it is made in the evening of the last day of a month.
 *
 * The reading of the clock itself is shared with the till (`@virtex/shared/types`), which dates and
 * signs documents while it cannot reach the server.
 */

import { isIanaTimeZone, UnknownTimeZoneError, zonedDate, zonedDateTime, zonedDayFirstTimestamp, zonedOffsetTimestamp } from '@virtex/shared/types';
import { BadRequestError } from '../i18n/localized.exception';
import { knownMarket } from '../markets';

export { isIanaTimeZone, UnknownTimeZoneError };

/**
 * The zone a market's commercial life runs on: its profile's `timeZone`.
 *
 * What a company of that market is given when it is created without one (`OrganizationsService.create`),
 * and what «today» means for a rule of the market when no company asks (`countryToday`).
 *
 * @throws BadRequestError when the country is not a market this version describes. No zone is made
 *   up for it: a statutory date read on the wrong clock is wrong by a day every evening.
 */
export function marketTimeZone(country: string): string {
  const market = knownMarket(country);
  if (!market) throw new BadRequestError('organizations.country_country_not_available_yet', { country });
  return market.profile.timeZone;
}

/** `YYYY-MM-DD` in the taxpayer's zone — the calendar day the operation belongs to. */
export function fiscalDate(timeZone: string, at: Date = new Date()): string {
  return zonedDate(timeZone, at);
}

/**
 * `YYYY-MM-DD` today in a country's own zone: what «today» means for a rule of that market — a
 * statutory parameter, a tax rate, a document type in force — when no particular company asks.
 */
export function countryToday(country: string, at: Date = new Date()): string {
  return fiscalDate(marketTimeZone(country), at);
}

/** The hour of the day (0–23) on the company's clock: what «nine in the morning» means for it. */
export function localHour(timeZone: string, at: Date = new Date()): number {
  return Number(zonedDateTime(timeZone, at).hour);
}

/** `DD-MM-YYYY`: the day-first date several authorities' documents are written in. */
export function dayFirstDate(timeZone: string, at: Date = new Date()): string {
  const p = zonedDateTime(timeZone, at);
  return `${p.day}-${p.month}-${p.year}`;
}

/** `DD-MM-YYYY HH:mm:ss`: the day-first stamp those same documents carry on a signature. */
export function dayFirstTimestamp(timeZone: string, at: Date = new Date()): string {
  return zonedDayFirstTimestamp(timeZone, at);
}

/**
 * `YYYY-MM-DDTHH:mm:ss` on the company's clock, with no offset: the local date and time an
 * authority asks for when it dates a signature in the taxpayer's own time (the SII's `TSTED` and
 * `TmstFirma`).
 */
export function isoLocalTimestamp(timeZone: string, at: Date = new Date()): string {
  const p = zonedDateTime(timeZone, at);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;
}

/**
 * `YYYY-MM-DDTHH:mm:ss±HH:MM`: the moment `at` on the company's clock, with the offset that clock had
 * from UTC then. The SEFAZ's `dhEmi` (`TDateTimeUTC`), which states an instant: the wall clock alone
 * would not, and a fixed `-03:00` is wrong in Manaus, in Rio Branco and in Fernando de Noronha.
 *
 * `at` is required: the moment is the document's, never the time the builder happens to run.
 */
export function isoOffsetTimestamp(timeZone: string, at: Date): string {
  return zonedOffsetTimestamp(timeZone, at);
}

/** Re-render an ISO or `YYYY-MM-DD` date as `DD-MM-YYYY` without moving it across a zone. */
export function isoToDayFirstDate(iso: string): string {
  const [date] = iso.split('T');
  const [year, month, day] = date.split('-');
  return `${day}-${month}-${year}`;
}
