import { EntityManager } from 'typeorm';
import { organizationTimeZone } from '../../shared/fiscal-clock';
import { fiscalAuthorityOf, resolveDocumentFiscalAttributes } from '../../markets';
import { BadRequestError } from '../../i18n/localized.exception';
import { companyOf } from './company.contract';

/** Who the company is before a tax authority: its market, its identifier and what kind of taxpayer. */
export interface OrganizationFiscalIdentity {
  /** ISO 3166-1 alpha-2, or null for a company that has not stated one. */
  country: string | null;
  /** The identifier as recorded (RNC, RFC, NIT, RUC, CUIT…), or null when it has none yet. */
  taxId: string | null;
  /** `company` or `individual`, where the market tells them apart. */
  taxpayerKind: string | null;
  legalName: string | null;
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
 */
export async function organizationFiscalIdentity(
  manager: EntityManager,
  organizationId: string,
): Promise<OrganizationFiscalIdentity | null> {
  const organization = await companyOf(manager, organizationId);
  if (!organization) return null;
  return {
    country: organization.country ? organization.country.toUpperCase() : null,
    taxId: organization.taxId ?? null,
    taxpayerKind: organization.taxpayerKind ?? null,
    legalName: organization.legalName ?? null,
    fiscalProfile: organization.fiscalProfile ?? {},
    timeZone: organizationTimeZone(organization),
  };
}

/** What the company's own fiscal documents state of it: the issuer's block, in any market. */
export interface OrganizationIssuerParticulars {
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
  timezone?: string | null;
}

/** The company as its documents present it, read inside the caller's transaction. */
export async function organizationIssuerParticulars(
  manager: EntityManager,
  organizationId: string,
): Promise<OrganizationIssuerParticulars | null> {
  return companyOf(manager, organizationId);
}

/**
 * What the company's authority asks every document to declare and the company has not answered
 * (audit 2026-12-13, F-06), as the authority names each field; empty when nothing is missing.
 *
 * For an issuer that states nothing per document — a till — this is exactly what
 * {@link issuedDocumentFiscalAttributes} would refuse, so it can be checked before a number is drawn
 * or reserved, and told to the cashier before the first sale rather than at the first charge.
 */
export function unansweredDocumentFiscalFields(
  identity: Pick<OrganizationFiscalIdentity, 'country' | 'fiscalProfile'> | null,
): string[] {
  const { missing } = resolveDocumentFiscalAttributes(identity?.country ?? null, { taxpayer: identity?.fiscalProfile });
  return missing.map((field) => field.label);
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
  const identity = await organizationFiscalIdentity(manager, organizationId);
  const country = identity?.country ?? null;
  const { attributes, missing } = resolveDocumentFiscalAttributes(country, { ...sources, taxpayer: identity?.fiscalProfile });
  if (missing.length > 0) {
    throw new BadRequestError('invoices.document_fiscal_attributes_missing', {
      authority: fiscalAuthorityOf(country),
      fields: missing.map((field) => field.label).join(', '),
    });
  }
  return attributes;
}
