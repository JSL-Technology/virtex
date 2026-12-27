import { EntityManager } from 'typeorm';
import type { LanguageCode } from '@virtex/shared/types';
import { findOrganizationBaseCurrency } from './base-currency.contract';
import { existingCompanyOf } from './company.contract';

/**
 * The market a company works in, as text written for it must know it: its country, the language its
 * books are kept in, and their currency. What an assistant needs so that it writes for a company in
 * Texas as it would for one in Santo Domingo — in each one's own terms, and assuming neither.
 */
export interface OrganizationMarket {
  /** ISO 3166-1 alpha-2: every company is in a market (`FK_organizations_country`). */
  country: string;
  /** The language its books are kept in: every company states one (`CHK_organizations_books_language`). */
  booksLanguage: LanguageCode;
  /** ISO 4217, or null while the company's settings are not written — said so, not guessed. */
  baseCurrency: string | null;
}

/** @throws NotFoundError when the company does not exist, or the caller may not see it. */
export async function organizationMarket(manager: EntityManager, organizationId: string): Promise<OrganizationMarket> {
  const organization = await existingCompanyOf(manager, organizationId);
  return {
    country: organization.country,
    booksLanguage: organization.booksLanguage,
    baseCurrency: await findOrganizationBaseCurrency(manager, organizationId),
  };
}
