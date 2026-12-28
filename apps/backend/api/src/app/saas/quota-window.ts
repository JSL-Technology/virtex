import { addMonths, firstDayOf, monthOfDate, shiftMonth, utcDateOf, zonedDate } from '@virtex/shared/formats';

/**
 * The monthly window a quota is counted in.
 *
 * With a live subscription the window is anchored to its billing day: it ends on the next
 * occurrence of the day of month the subscription period ends on, and starts one month earlier.
 * Otherwise it is the calendar month (UTC).
 *
 * It used to BE the subscription period. That is right for a monthly plan and wrong for every other:
 * on an annual plan a "10 invoices a month" quota keyed itself `2027-11-07` and became 10 invoices a
 * YEAR (audit 2026-11-07, FAC observed the key). A monthly quota now resets monthly whatever the
 * billing cycle, and for a monthly plan nothing changes (the window equals its period).
 */
export interface QuotaWindow {
  from: Date;
  to: Date;
  /** The counter's period key: the window's end date (anchored) or `yyyy-MM` (calendar month). */
  key: string;
}

export function monthlyQuotaWindow(
  subscriptionPeriodEnd: Date | null | undefined,
  effectiveEnd: Date | null | undefined,
  now: Date = new Date(),
): QuotaWindow {
  const live = effectiveEnd && effectiveEnd > now && subscriptionPeriodEnd;
  if (!live) {
    const month = monthOfDate(zonedDate('UTC', now));
    return { from: utcDateOf(firstDayOf(month)), to: utcDateOf(firstDayOf(shiftMonth(month, 1))), key: month };
  }
  // The anchor's day of the month and its time of day, `months` away.
  const anchorDay = zonedDate('UTC', subscriptionPeriodEnd);
  const timeOfDay = subscriptionPeriodEnd.getTime() - utcDateOf(anchorDay).getTime();
  const anchored = (months: number) => new Date(utcDateOf(addMonths(anchorDay, months)).getTime() + timeOfDay);
  // The window end is the first `anchor ± k months` after `now`. Every candidate is computed from the
  // anchor itself (never from the previous step), so an anchor on the 31st does not drift to the 28th.
  let k = 0;
  if (subscriptionPeriodEnd > now) {
    while (anchored(k - 1) > now) k -= 1;
  } else {
    // A period that ended while the grace period still runs: count forward.
    while (anchored(k) <= now) k += 1;
  }
  const end = anchored(k);
  return { from: anchored(k - 1), to: end, key: zonedDate('UTC', end) };
}
