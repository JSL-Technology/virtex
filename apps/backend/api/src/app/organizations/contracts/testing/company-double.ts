import type { LanguageCode } from '@virtex/shared/types';
import { marketTimeZone } from '../../../shared/fiscal-clock';
import { marketBooksLanguage } from '../../../shared/market-defaults';
import { Organization } from '../../entities/organization.entity';

/** What a test says of the company it acts for; the rest is what every company has. */
export interface TestCompanyFacts {
  /** ISO 3166-1 alpha-2, a market the catalogue registers: the Dominican Republic unless the test names another. */
  country?: string;
  /** Its market's zone unless the test is about another. */
  timezone?: string;
  /** Its market's books language unless the test is about another. */
  booksLanguage?: LanguageCode;
  /** `YYYY-MM-DD`. */
  booksOpenedOn?: string;
  taxId?: string | null;
  legalName?: string;
}

/**
 * Test fixture: the company row a unit test's database double holds for the company it acts for.
 *
 * Published beside the contract it stands in for (`companyOf`, `existingCompanyOf`): a module whose
 * unit test reads its company through that contract gives its double the company from here.
 *
 * Every company is in a market and keeps its books on a clock and in a language (L-9, L-9c, L-9d): a reader acting for one
 * that is not there reports it (`existingCompanyOf`), and a double that finds no company makes every
 * such reader fail — which is how three suites and the AI evaluation runner failed from L-9 on.
 */
export function testCompany(
  id: string,
  facts: TestCompanyFacts = {},
): Readonly<Organization> {
  const country = facts.country ?? 'DO';
  const row: Pick<
    Organization,
    | 'id'
    | 'legalName'
    | 'country'
    | 'timezone'
    | 'booksLanguage'
    | 'booksOpenedOn'
    | 'taxId'
  > = {
    id,
    legalName: facts.legalName ?? `Empresa ${id}`,
    country,
    timezone: facts.timezone ?? marketTimeZone(country),
    booksLanguage: facts.booksLanguage ?? marketBooksLanguage(country),
    booksOpenedOn: facts.booksOpenedOn ?? '2020-01-01',
    taxId: facts.taxId ?? null,
  };
  // The columns no reader of a unit test's company looks at are not stated.
  return row as Organization;
}

/**
 * `findOne` for a database double that holds `companies`: a company by its id, as `companyOf` reads
 * it, and nothing else — every other entity is not found, as in a double given no `findOne`.
 */
export function findOneOverCompanies(
  ...companies: ReadonlyArray<Readonly<Organization>>
) {
  return async (
    entity: unknown,
    options?: { where?: { id?: unknown } },
  ): Promise<Readonly<Organization> | null> =>
    entity === Organization
      ? (companies.find((company) => company.id === options?.where?.id) ?? null)
      : null;
}
