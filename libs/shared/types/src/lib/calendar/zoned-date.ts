/**
 * Calendar dates and wall-clock times in a given time zone, whatever zone the machine is in.
 *
 * One implementation for the server and for the till, which dates and signs documents by itself
 * while it cannot reach the server (R-05): the two must state the same day and the same second.
 *
 * `Intl.DateTimeFormat` with an explicit zone is used rather than arithmetic on UTC offsets because
 * the offset is not a constant: Chile, Paraguay and parts of Mexico observe daylight saving, and a
 * hardcoded −4 is wrong for half the year.
 */

/** One per zone the runtime knows: making one costs ten times what using it does, and a sale dates a dozen things. */
const formatters = new Map<string, Intl.DateTimeFormat>();

/** The clock of a zone; undefined when the runtime does not recognise it. */
function formatterOf(timeZone: string): Intl.DateTimeFormat | undefined {
  // No zone is no clock. `Intl` reads a missing or empty `timeZone` as the runtime's own, so a
  // company whose zone was not loaded — a partial row, a mock without it — was dated on the
  // server's clock without a word (F-45).
  if (typeof timeZone !== 'string' || timeZone === '') return undefined;
  const kept = formatters.get(timeZone);
  if (kept) return kept;
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
    formatters.set(timeZone, formatter);
    return formatter;
  } catch {
    return undefined;
  }
}

/**
 * The IANA areas a zone is named under (`Area/Location`): the tz database's own division of the
 * world, plus `Etc` for the fixed offsets (`Etc/GMT+4`).
 */
const IANA_AREAS = /^(?:Africa|America|Antarctica|Arctic|Asia|Atlantic|Australia|Europe|Indian|Pacific|Etc)\/[A-Za-z0-9_+\-/]+$/;

/**
 * True for a zone books can be dated in: `UTC`, or an IANA zone named by its area that the runtime
 * can read. What a company's zone is checked with before it is stored, and the rule PostgreSQL
 * applies to it (`virtex_organizations_calendar_facts`).
 *
 * Not every name a runtime or PostgreSQL accepts. `pg_timezone_names` lists `localtime` — the
 * server's own clock, the very thing a company's zone exists to keep out of its dates — and
 * `Factory` and `posixrules`, which are no place; Node cannot read `Factory` at all. The tz
 * database's compatibility names (`EST5EDT`, `US/Eastern`, `Cuba`) are not named by an area either.
 */
export function isIanaTimeZone(timeZone: string): boolean {
  return (timeZone === 'UTC' || IANA_AREAS.test(timeZone)) && formatterOf(timeZone) !== undefined;
}

/**
 * A zone the runtime does not recognise.
 *
 * Thrown rather than read as UTC (L-9c): the zone a document is dated in is its company's, checked
 * when it is stored (`isIanaTimeZone`, and `virtex_organizations_calendar_facts` in PostgreSQL). One the
 * clock cannot read is a fault to report, and a date stated in UTC instead is the defect the zone
 * exists to prevent — an e-CF signed at 20:30 in Santo Domingo dated the next day.
 */
export class UnknownTimeZoneError extends RangeError {
  constructor(readonly timeZone: string) {
    super(`Unknown time zone «${timeZone}»: no date can be stated in it.`);
    this.name = 'UnknownTimeZoneError';
  }
}

export interface ZonedDateTime {
  year: string;
  month: string;
  day: string;
  hour: string;
  minute: string;
  second: string;
}

/**
 * The moment `at` as a clock on the wall of `timeZone` shows it, each part with its leading zero.
 * @throws UnknownTimeZoneError when the runtime does not recognise the zone.
 */
export function zonedDateTime(timeZone: string, at: Date): ZonedDateTime {
  const formatter = formatterOf(timeZone);
  if (!formatter) throw new UnknownTimeZoneError(timeZone);
  const found: Record<string, string> = {};
  for (const part of formatter.formatToParts(at)) {
    if (part.type !== 'literal') found[part.type] = part.value;
  }
  // `hour12: false` still renders midnight as '24' in some ICU versions; normalise it.
  if (found['hour'] === '24') found['hour'] = '00';
  return found as unknown as ZonedDateTime;
}

/** `YYYY-MM-DD`: the calendar day `at` falls on in `timeZone`. */
export function zonedDate(timeZone: string, at: Date): string {
  const p = zonedDateTime(timeZone, at);
  return `${p.year}-${p.month}-${p.day}`;
}

/** `DD-MM-YYYY HH:mm:ss`, as day-first documents carry it. */
export function zonedDayFirstTimestamp(timeZone: string, at: Date): string {
  const p = zonedDateTime(timeZone, at);
  return `${p.day}-${p.month}-${p.year} ${p.hour}:${p.minute}:${p.second}`;
}

/**
 * `YYYY-MM-DDTHH:mm:ss±HH:MM`: the moment `at` on the wall clock of `timeZone`, with the offset that
 * clock had from UTC at that moment (ISO 8601 / RFC 3339).
 *
 * The offset is read from the same wall clock, not from a table: the UTC instant the wall clock's
 * parts name, minus the instant itself, to the second. So it is right across a daylight-saving
 * change, and for a zone whose offset is not a whole number of hours. An authority that wants the
 * issue time stated with its offset reads exactly this (the SEFAZ's `dhEmi`, `TDateTimeUTC`).
 *
 * @throws UnknownTimeZoneError when the runtime does not recognise the zone.
 */
export function zonedOffsetTimestamp(timeZone: string, at: Date): string {
  const whole = new Date(Math.floor(at.getTime() / 1000) * 1000);
  const p = zonedDateTime(timeZone, whole);
  const wall = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
  const minutes = Math.round((wall - whole.getTime()) / 60_000);
  const sign = minutes < 0 ? '-' : '+';
  const magnitude = Math.abs(minutes);
  const offset = `${sign}${String(Math.floor(magnitude / 60)).padStart(2, '0')}:${String(magnitude % 60).padStart(2, '0')}`;
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}${offset}`;
}
