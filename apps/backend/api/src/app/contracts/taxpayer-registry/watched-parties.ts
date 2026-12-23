import { Brackets, Repository, SelectQueryBuilder } from 'typeorm';
import { canonicalizeTaxId, taxpayerRegistryOf } from '../../markets';
import type { WatchedTaxpayer } from './taxpayer-registry.contract';

/** What a customer and a supplier have in common: a number, and the document it is of. */
interface Party {
  id: string;
  organizationId: string;
  taxId?: string | null;
  identityDocumentTypeCode?: string | null;
  identityDocumentCountry?: string | null;
}

/**
 * The parties of a company whose number a country's registry lists: those with a document of it, or
 * recorded before the document was asked for. A passport, or another country's number, is not its to
 * answer for.
 */
export class WatchedParties<T extends Party> {
  constructor(
    private readonly repository: Repository<T>,
    private readonly nameOf: (party: T) => string,
    /** Only the parties the company still deals with. */
    private readonly narrow: (query: SelectQueryBuilder<T>) => SelectQueryBuilder<T> = (query) => query,
  ) {}

  async withTaxIds(organizationId: string, countryCode: string, taxIds: readonly string[]): Promise<WatchedTaxpayer[]> {
    if (taxIds.length === 0) return [];
    // Numbers typed before they were canonical still carry their dashes.
    const rows = await this.of(organizationId, countryCode)
      .andWhere(`upper(regexp_replace(party.taxId, '[^0-9A-Za-z]', '', 'g')) = ANY (:taxIds)`, { taxIds })
      .getMany();
    return this.watched(countryCode, rows);
  }

  async page(organizationId: string, countryCode: string, offset: number, limit: number): Promise<WatchedTaxpayer[]> {
    const rows = await this.of(organizationId, countryCode).orderBy('party.id', 'ASC').offset(offset).limit(limit).getMany();
    return this.watched(countryCode, rows);
  }

  private of(organizationId: string, countryCode: string): SelectQueryBuilder<T> {
    return this.narrow(
      this.repository
        .createQueryBuilder('party')
        .where('party.organizationId = :organizationId', { organizationId })
        .andWhere('party.taxId IS NOT NULL')
        .andWhere(
          new Brackets((or) =>
            or.where('party.identityDocumentTypeCode IS NULL').orWhere('(party.identityDocumentCountry = :country AND party.identityDocumentTypeCode IN (:...documentTypes))', {
              country: countryCode.toUpperCase(),
              documentTypes: taxpayerRegistryOf(countryCode)?.documentTypes ?? [''],
            }),
          ),
        ),
    );
  }

  private watched(countryCode: string, rows: T[]): WatchedTaxpayer[] {
    return rows.map((party) => ({ subjectId: party.id, name: this.nameOf(party), taxId: canonicalizeTaxId(countryCode, party.taxId ?? '') }));
  }
}
