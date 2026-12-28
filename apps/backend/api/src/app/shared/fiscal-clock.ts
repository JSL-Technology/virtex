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
 * The reading of the clock itself is shared with the till (`@virtex/shared/formats`), which dates and
 * signs documents while it cannot reach the server.
 */

import { FALLBACK_TIME_ZONE, isValidTimeZone, zonedDate, zonedDateTime, zonedDayFirstTimestamp } from '@virtex/shared/formats';
import { knownMarket } from '../markets';

/** Fallback when a tenant has no zone recorded. */
export const DEFAULT_FISCAL_TIME_ZONE = FALLBACK_TIME_ZONE;

export { isValidTimeZone };

/** `YYYY-MM-DD` in the taxpayer's zone — the calendar day the operation belongs to. */
export function fiscalDate(timeZone: string, at: Date = new Date()): string {
  return zonedDate(timeZone, at);
}

/**
 * `YYYY-MM-DD` today in a country's own zone: what «today» means for a rule of that market — a
 * statutory parameter, a tax rate, a document type in force — when no particular company asks.
 */
export function countryToday(country: string | null | undefined, at: Date = new Date()): string {
  return fiscalDate(knownMarket(country)?.profile.timeZone ?? DEFAULT_FISCAL_TIME_ZONE, at);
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

/** Re-render an ISO or `YYYY-MM-DD` date as `DD-MM-YYYY` without moving it across a zone. */
export function isoToDayFirstDate(iso: string): string {
  const [date] = iso.split('T');
  const [year, month, day] = date.split('-');
  return `${day}-${month}-${year}`;
}

/** The identifying fields of a tenant, without dragging the entity into a pure module. */
export interface TimeZoneBearingOrganization {
  country?: string | null;
  timezone?: string | null;
}

/**
 * The zone a tenant's fiscal dates are read in.
 *
 * `organizations.timezone` defaults to `'UTC'` and nothing ever set it, so the column was of no use
 * on its own: every tenant, in every market, looked like it kept books in UTC. The country's zone
 * is therefore the effective default, and an explicit tenant value — set by an operator whose
 * office is in a different zone from its country's commercial centre — overrides it.
 */
export function organizationTimeZone(org: TimeZoneBearingOrganization | null | undefined): string {
  if (org?.timezone && org.timezone !== 'UTC') return org.timezone;
  return knownMarket(org?.country)?.profile.timeZone ?? DEFAULT_FISCAL_TIME_ZONE;
}
