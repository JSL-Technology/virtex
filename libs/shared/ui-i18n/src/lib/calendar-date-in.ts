/** The calendar date of an instant in an IANA timezone, as `YYYY-MM-DD`. */
export function calendarDateIn(timeZone: string, at: Date = new Date()): string {
  try {
    // `en-CA` formats as YYYY-MM-DD; the parts are read individually so no locale quirk leaks in.
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at);
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
    return `${get('year')}-${get('month')}-${get('day')}`;
  } catch {
    // An unknown zone: the browser's own calendar, never UTC.
    const month = `${at.getMonth() + 1}`.padStart(2, '0');
    const day = `${at.getDate()}`.padStart(2, '0');
    return `${at.getFullYear()}-${month}-${day}`;
  }
}

/** The wall-clock time of an instant in an IANA timezone, as `HH:mm`. */
export function clockTimeIn(timeZone: string, at: Date = new Date()): string {
  const wall = new Date(wallClockIn(timeZone, at));
  return `${wall.getUTCHours()}`.padStart(2, '0') + ':' + `${wall.getUTCMinutes()}`.padStart(2, '0');
}

/**
 * The instant at which a clock in `timeZone` reads `date` (`YYYY-MM-DD`) and `time` (`HH:mm`);
 * null when either is not one.
 *
 * What a person types in a form is a time of the company's, whatever zone the browser is in: an
 * accountant in Madrid who records that something happened at 09:00 in Santo Domingo means 09:00
 * there. A clock that skips forward never reads the times it skips: one of those gives the instant
 * it would have been.
 */
export function instantAt(timeZone: string, date: string | null | undefined, time: string | null | undefined): Date | null {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date ?? '');
  const clock = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/.exec(time ?? '');
  if (!day || !clock) return null;
  const wanted = Date.UTC(Number(day[1]), Number(day[2]) - 1, Number(day[3]), Number(clock[1]), Number(clock[2]));
  // «2026-02-31» is no date: it is refused, not rolled into March.
  if (new Date(wanted).getUTCDate() !== Number(day[3])) return null;
  // The zone's offset at that moment, found from a first guess that may fall on the other side of a
  // change of the clocks.
  const offsetAt = (at: number) => wallClockIn(timeZone, new Date(at)) - at;
  const guess = wanted - offsetAt(wanted);
  return new Date(wanted - offsetAt(guess));
}

/** What a clock in `timeZone` reads at an instant, to the minute, as if it were UTC. */
function wallClockIn(timeZone: string, at: Date): number {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(at);
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
    return Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'));
  } catch {
    // An unknown zone: the browser's own clock, never UTC.
    return Date.UTC(at.getFullYear(), at.getMonth(), at.getDate(), at.getHours(), at.getMinutes());
  }
}

/**
 * The tenant's timezone, as `LocaleStore` last learned it. A plain module value so a form that
 * defaults a date from a function outside Angular's injection context reads the same "today" as
 * one that injects the store.
 */
let tenantTimeZone: string | null = null;

/** Called by `LocaleStore` whenever the tenant context changes. */
export function setTenantTimeZone(timeZone: string | null | undefined): void {
  tenantTimeZone = timeZone || null;
}

/**
 * Today as the company's books read it — the date every document form should default to.
 * Falls back to the browser's zone before a tenant is known (public pages), never to UTC.
 */
export function tenantToday(at: Date = new Date()): string {
  return calendarDateIn(tenantTimeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone, at);
}
