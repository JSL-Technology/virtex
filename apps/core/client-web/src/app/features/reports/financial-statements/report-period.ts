import { tenantToday } from '@virtex/shared/ui-i18n';
import { toIsoDate } from '../../../shared/utils/date.util';

/**
 * The range a financial report opens on: the year to date, in the COMPANY's calendar.
 *
 * Shared rather than repeated, so the statements never disagree about what "this year" means.
 * Today is the company's, as the period picker reads it: from the browser's clock, a reader west of
 * the company on the night of 31 December opened the new year's statements on the old year, and
 * the picker's «year to date» was a different period from the one on screen.
 */
export function defaultPeriod(): { startDate: string; endDate: string } {
  const today = tenantToday();
  return { startDate: `${today.slice(0, 4)}-01-01`, endDate: today };
}

// Re-exported so report pages that already import `toIsoDate` from here keep compiling; its
// canonical home is shared/utils/date.util.
export { toIsoDate };
