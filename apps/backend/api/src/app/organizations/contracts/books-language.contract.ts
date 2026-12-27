import { EntityManager } from 'typeorm';
import { mergeTranslations, type LanguageCode, type LocalizedName } from '@virtex/shared/types';
import { existingCompanyOf } from './company.contract';

/**
 * The language a company keeps its books in (`LanguageAxis.Books`): the language of the record —
 * the name a master is filed under, the narratives of its entries, what a filing reads.
 *
 * Stated on the row that creates the company and fixed from then on (`BooksLanguageIsOneFact1790203750000`:
 * NOT NULL, one of the languages the product writes, and refused if changed). So this is the one
 * answer, from the first module that asks to the last, and one a reader may keep.
 *
 * There used to be two: this one said Spanish while provisioning had not written the column yet,
 * and `provisionedBooksLanguage`, for the modules seeding on the same event, said the country's —
 * so a company in the United States filed its payment terms in English and its dimensions in
 * Spanish (L-9d).
 * @throws NotFoundError when the company does not exist, or the caller may not see it.
 */
export async function organizationBooksLanguage(manager: EntityManager, organizationId: string): Promise<LanguageCode> {
  return (await existingCompanyOf(manager, organizationId)).booksLanguage;
}

/**
 * A master's translations once an edit is applied (`mergeTranslations`): the books language — the
 * one its `name` is in — asked only when the edit carries translations to merge, so an edit that
 * says nothing of them costs nothing and keeps them as they were.
 */
export async function translationsAfterEdit(
  manager: EntityManager,
  organizationId: string,
  current: LocalizedName | null | undefined,
  incoming: LocalizedName | null | undefined,
): Promise<LocalizedName> {
  if (incoming === undefined || incoming === null) return { ...(current ?? {}) };
  return mergeTranslations(current, incoming, await organizationBooksLanguage(manager, organizationId));
}
