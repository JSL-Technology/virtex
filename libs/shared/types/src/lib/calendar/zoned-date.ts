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

/** The zone read when the given one is unknown. UTC is the honest default: it is never silently wrong by an hour. */
export const FALLBACK_TIME_ZONE = 'UTC';

/** True when the runtime recognises the zone. An unknown zone must not take down a document. */
export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format(new Date());
    return true;
  } catch {
    return false;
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

/** The moment `at` as a clock on the wall of `timeZone` shows it, each part with its leading zero. */
export function zonedDateTime(timeZone: string, at: Date): ZonedDateTime {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: isValidTimeZone(timeZone) ? timeZone : FALLBACK_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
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
