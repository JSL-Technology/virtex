import type { LanguageCode } from '@virtex/shared/types';
import { BadRequestError } from '../i18n/localized.exception';
import { knownMarket } from '../markets';

/**
 * The language a company of this market keeps its books in when it is created without another:
 * its market's (`profile.booksLanguage`).
 *
 * What `OrganizationsService.create` states for a company, as `marketTimeZone` states its zone. The
 * company keeps it for good (`trg_organizations_books_language_fixed`): its masters are named, its
 * entries narrated and its filings written in it.
 *
 * @throws BadRequestError when the country is not a market this version describes. No language is
 *   made up for it: one picked for a market nobody described would be the books' for good.
 */
export function marketBooksLanguage(country: string): LanguageCode {
  const market = knownMarket(country);
  if (!market)
    throw new BadRequestError(
      'organizations.country_country_not_available_yet',
      { country },
    );
  return market.profile.booksLanguage;
}
