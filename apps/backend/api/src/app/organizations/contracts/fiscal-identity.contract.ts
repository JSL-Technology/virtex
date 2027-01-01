import { EntityManager } from 'typeorm';
import { fiscalAuthorityOf, resolveDocumentFiscalAttributes, type TaxpayerKindValue } from '../../markets';
import { BadRequestError } from '../../i18n/localized.exception';
import { existingCompanyOf } from './company.contract';

/** Who the company is before a tax authority: its market, its identifier and what kind of taxpayer. */
export interface OrganizationFiscalIdentity {
  /** ISO 3166-1 alpha-2: every company is in a market (`FK_organizations_country`). */
  country: string;
  /** The identifier as recorded (RNC, RFC, NIT, RUC, CUIT…), or null when it has none yet. */
  taxId: string | null;
  /** `company` or `individual`; stated whenever there is an identifier (`CK_organizations_taxpayer_kind`). */
  taxpayerKind: TaxpayerKindValue | null;
  /** The registered name (`organizations.legal_name`, NOT NULL). */
  legalName: string;
  /**
   * The fiscal data the market's authority required at registration (`organizations.fiscal_profile`):
   * a VAT condition, a point of sale. What a market's numbering reads to decide a document's type.
   */
  fiscalProfile: Readonly<Record<string, string>>;
  /** The company's fiscal time zone, in which its documents are dated. */
  timeZone: string;
}

/**
 * The company's fiscal identity, read inside the caller's transaction when one is given.
 *
 * Electronic invoicing needs it to tie a signing certificate to the company in any market, and
 * reading the organization's row directly from another module couples it to how that row is laid out.
 *
 * @throws NotFoundError when the company does not exist, or the caller may not see it.
 */
export async function organizationFiscalIdentity(manager: EntityManager, organizationId: string): Promise<OrganizationFiscalIdentity> {
  const organization = await existingCompanyOf(manager, organizationId);
  return {
    country: organization.country,
    taxId: organization.taxId ?? null,
    taxpayerKind: organization.taxpayerKind ?? null,
    legalName: organization.legalName,
    fiscalProfile: organization.fiscalProfile ?? {},
    timeZone: organization.timezone,
  };
}

/** What the company's own fiscal documents state of it: the issuer's block, in any market. */
export interface OrganizationIssuerParticulars {
  /** The company's market (`FK_organizations_country`). */
  country: string;
  taxId?: string | null;
  legalName: string;
  commercialName?: string | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  fiscalProfile?: Readonly<Record<string, string>> | null;
  /** The IANA zone the company's documents are dated in (`organizations.timezone`, NOT NULL). */
  timezone: string;
}

/**
 * The company as its documents present it, read inside the caller's transaction.
 * @throws NotFoundError when the company does not exist, or the caller may not see it.
 */
export async function organizationIssuerParticulars(
  manager: EntityManager,
  organizationId: string,
): Promise<OrganizationIssuerParticulars> {
  return existingCompanyOf(manager, organizationId);
}

/**
 * What an issued document declares to its authority (`fiscal_attributes`), frozen on it: what was
 * stated for it, else what the document it modifies declared, else the company's own answer
 * (audit 2026-12-13, F-06). One rule for every origin — a document screen, a till — so a receipt
 * and an invoice of the same company never declare by different rules.
 *
 * A required answer none of the sources gives refuses the issue inside the caller's transaction, so
 * the number drawn is given back: the authority's code is never invented for a document.
 */
export async function issuedDocumentFiscalAttributes(
  manager: EntityManager,
  organizationId: string,
  sources: { stated?: Readonly<Record<string, unknown>> | null; inherited?: Readonly<Record<string, unknown>> | null },
): Promise<Record<string, string>> {
  const { country, fiscalProfile } = await organizationFiscalIdentity(manager, organizationId);
  const { attributes, missing } = resolveDocumentFiscalAttributes(country, { ...sources, taxpayer: fiscalProfile });
  if (missing.length > 0) {
    throw new BadRequestError('invoices.document_fiscal_attributes_missing', {
      authority: fiscalAuthorityOf(country),
      fields: missing.map((field) => field.label).join(', '),
    });
  }
  return attributes;
}
