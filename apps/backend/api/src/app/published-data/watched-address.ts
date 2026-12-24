import { type WatchedPublication } from '../markets';
import { countryToday } from '../shared/fiscal-clock';

/**
 * Where to look for a publication today. `{comingYear}` is the edition that comes next: the one of
 * the year after this and, through January, the one of the year just begun, which some authorities
 * publish late.
 */
export function addressToday(page: WatchedPublication, country: string, today = countryToday(country)): string {
  const [year, month] = today.split('-').map(Number);
  return page.url.replaceAll('{comingYear}', String(month === 1 ? year : year + 1));
}
