const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/**
 * How long to wait after each failure: soon at first, for a restart; then ever longer, for an
 * outage. Together some 72 hours, so that a server that falls on a Friday still has everything when
 * it is mended on a Monday.
 */
export const RETRY_DELAYS_MS: readonly number[] = [MINUTE, 5 * MINUTE, 30 * MINUTE, 2 * HOUR, 5 * HOUR, 10 * HOUR, 14 * HOUR, 20 * HOUR, 20 * HOUR];
export const MAX_ATTEMPTS = RETRY_DELAYS_MS.length + 1;

/** The most a server may ask us to wait: beyond that, the wait is ours to decide. */
const MAX_RETRY_AFTER_MS = HOUR;

/**
 * When to try again after the attempt numbered `attempts` failed; null when it was the last. Spread
 * by a tenth, so that everything that failed together does not come back together.
 */
export function nextDelay(attempts: number, retryAfterMs = 0, random = Math.random()): number | null {
  const planned = RETRY_DELAYS_MS[attempts - 1];
  if (planned === undefined) return null;
  return Math.round(Math.max(planned * (0.9 + 0.2 * random), Math.min(retryAfterMs, MAX_RETRY_AFTER_MS)));
}

/** `Retry-After`, in seconds or as a date; 0 when there is none that makes sense. */
export function retryAfterMs(header: string | undefined, now = Date.now()): number {
  if (!header) return 0;
  const wait = /^\d+$/.test(header.trim()) ? Number(header) * 1000 : Date.parse(header) - now;
  return Number.isFinite(wait) && wait > 0 ? wait : 0;
}
