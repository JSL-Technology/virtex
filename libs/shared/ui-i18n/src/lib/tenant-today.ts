import { isValidTimeZone, zonedDate } from '@virtex/shared/formats';

/**
 * The company's timezone, as `LocaleStore` last learned it. A plain module value so a form that
 * defaults a date from a function outside Angular's injection context reads the same "today" as
 * one that injects the store.
 */
let tenantTimeZone: string | null = null;

/** Called by `LocaleStore` whenever the tenant context changes. */
export function setTenantTimeZone(timeZone: string | null | undefined): void {
  tenantTimeZone = timeZone && isValidTimeZone(timeZone) ? timeZone : null;
}

/** The zone of the browser: the one there is before a company is known. */
export function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}

/**
 * Today as the company's books read it — the date every document form should default to.
 * Falls back to the browser's zone before a tenant is known (public pages), never to UTC.
 */
export function tenantToday(at: Date = new Date()): string {
  return zonedDate(tenantTimeZone ?? browserTimeZone(), at);
}
