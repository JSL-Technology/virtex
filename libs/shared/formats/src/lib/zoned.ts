import { addDays, isIsoDate, type IsoDate } from './calendar';

/**
 * Calendar dates and wall-clock times in a given time zone, whatever zone the machine is in, and the
 * way back: the instant at which a clock of that zone reads a date and a time.
 *
 * One implementation for the server, the web and the till, which dates and signs documents by itself
 * while it cannot reach the server (R-05): all must state the same day and the same second.
 *
 * `Intl.DateTimeFormat` with an explicit zone is used rather than arithmetic on UTC offsets because
 * the offset is not a constant: Chile, Paraguay and parts of Mexico observe daylight saving, and a
 * hardcoded −4 is wrong for half the year.
 */

/** The zone read when the given one is unknown. UTC is the honest default: it is never silently wrong by an hour. */
export const FALLBACK_TIME_ZONE = 'UTC';

/** One per zone the runtime knows: making one costs ten times what using it does, and a sale dates a dozen things. */
const formatters = new Map<string, Intl.DateTimeFormat>();

/** The clock of a zone; undefined when the runtime does not recognise it. */
function formatterOf(timeZone: string): Intl.DateTimeFormat | undefined {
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

/** True when the runtime recognises the zone. An unknown zone must not take down a document. */
export function isValidTimeZone(timeZone: string): boolean {
  return formatterOf(timeZone) !== undefined;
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
  const formatter = formatterOf(timeZone) ?? (formatterOf(FALLBACK_TIME_ZONE) as Intl.DateTimeFormat);
  const found: Record<string, string> = {};
  for (const part of formatter.formatToParts(at)) {
    if (part.type !== 'literal') found[part.type] = part.value;
  }
  // `hour12: false` still renders midnight as '24' in some ICU versions; normalise it.
  if (found['hour'] === '24') found['hour'] = '00';
  return found as unknown as ZonedDateTime;
}

/** The calendar day `at` falls on in `timeZone`. */
export function zonedDate(timeZone: string, at: Date): IsoDate {
  const p = zonedDateTime(timeZone, at);
  return `${p.year}-${p.month}-${p.day}`;
}

/** `DD-MM-YYYY HH:mm:ss`, as day-first documents carry it. */
export function zonedDayFirstTimestamp(timeZone: string, at: Date): string {
  const p = zonedDateTime(timeZone, at);
  return `${p.day}-${p.month}-${p.year} ${p.hour}:${p.minute}:${p.second}`;
}

/** `HH:mm`: what a clock of `timeZone` reads at `at`. */
export function zonedTime(timeZone: string, at: Date): string {
  const p = zonedDateTime(timeZone, at);
  return `${p.hour}:${p.minute}`;
}

/**
 * The instant at which a clock of `timeZone` reads `date` and `time` (`HH:mm` or `HH:mm:ss`); null when either is
 * not one.
 *
 * What a person types in a form is a time of the company's, whatever zone the browser is in: an
 * accountant in Madrid who records that something happened at 09:00 in Santo Domingo means 09:00
 * there. A clock that skips forward never reads the times it skips: one of those gives the instant it
 * would have been.
 */
export function instantAt(timeZone: string, date: string | null | undefined, time: string | null | undefined): Date | null {
  const clock = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(time ?? '');
  if (!isIsoDate(date) || !clock) return null;
  const wanted = Date.parse(`${date}T${clock[1]}:${clock[2]}:${clock[3] ?? '00'}Z`);
  // The zone's offset at that moment, found from a first guess that may fall on the other side of a
  // change of the clocks.
  const offsetAt = (at: number) => wallClock(timeZone, at) - at;
  const guess = wanted - offsetAt(wanted);
  return new Date(wanted - offsetAt(guess));
}

/**
 * The instants that make up the days `from` to `to` in `timeZone`: from the first, inclusive, to the
 * second, exclusive; null on a side that is open.
 *
 * What asks for «the 14th» of something recorded with its time: the 14th of the company, which in
 * Santo Domingo begins at four in the morning of UTC. Half-open, because no last instant of a day can
 * be written: `23:59:59.999` leaves out what happened after it.
 */
export function instantsOfDays(timeZone: string, from: IsoDate | null | undefined, to: IsoDate | null | undefined): { start: Date | null; end: Date | null } {
  return {
    start: instantAt(timeZone, from, '00:00'),
    end: to ? instantAt(timeZone, addDays(to, 1), '00:00') : null,
  };
}

/** What a clock of `timeZone` reads at an instant, to the second, as if it were UTC. */
function wallClock(timeZone: string, at: number): number {
  const p = zonedDateTime(timeZone, new Date(at));
  return Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`);
}
