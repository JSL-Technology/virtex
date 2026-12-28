import { DAY_MS } from '@virtex/shared/formats';

/** Milliseconds in each unit a duration may be written in. */
const UNIT_MS = { s: 1_000, m: 60_000, h: 3_600_000, d: DAY_MS, w: 7 * DAY_MS } as const;
const SEGMENT = /\d+\s*[smhdw]/g;

/**
 * Parse a duration string into milliseconds: `s`, `m`, `h`, `d`, `w` and compound forms («1h30m»).
 *
 * It throws on anything else. The configuration converts every duration here, once
 * (`variable.ts`), so that whoever reads one gets a number: a token and the cookie that carries it
 * used to be told how long to live by two parsers, and «1h30m» meant ninety minutes to one of them
 * and nothing to the other.
 */
export function parseDuration(duration: string): number {
  const normalized = duration?.trim().toLowerCase();
  if (!normalized) throw new Error('is an empty duration');

  const segments = normalized.match(SEGMENT);
  if (!segments || normalized.replace(SEGMENT, '').trim().length > 0) {
    throw new Error(`takes a duration such as "15m", "7d", "12h" or "1h30m", and "${duration}" is not one`);
  }
  return segments.reduce((total, segment) => {
    const unit = segment.trim().slice(-1) as keyof typeof UNIT_MS;
    return total + parseInt(segment, 10) * UNIT_MS[unit];
  }, 0);
}
