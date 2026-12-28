/** What identifies a person or a company in a market, and when it is asked for. */

/**
 * Whether the taxpayer is a legal entity or a natural person.
 *
 * Several markets issue a different identifier to each — an EIN versus an SSN/ITIN, a CNPJ versus a
 * CPF, an RNC versus a cédula — and several more encode the distinction inside one identifier (an
 * RFC's length, a CUIT's prefix, a RIF's type letter). Without it a validator has to accept the
 * union of both schemes, which is materially weaker.
 */
export enum TaxpayerKind {
  COMPANY = 'company',
  INDIVIDUAL = 'individual',
}
export type TaxpayerKindValue = `${TaxpayerKind}`;

/**
 * Where in the product a document is asked for. A Mexican employee is identified by a CURP and a
 * Mexican invoice by an RFC; neither substitutes for the other, and a catalogue with no notion of
 * context would offer the wrong one on each form.
 */
export const IDENTITY_DOCUMENT_USES = ['payroll', 'invoicing', 'registration'] as const;
export type IdentityDocumentUse = (typeof IDENTITY_DOCUMENT_USES)[number];

/** Who a document identifies. Ternary, not boolean: a Chilean RUT identifies both. */
export const IDENTITY_DOCUMENT_HOLDERS = ['individual', 'company', 'both'] as const;
export type IdentityDocumentHolder = (typeof IDENTITY_DOCUMENT_HOLDERS)[number];

/** Whether the market requires the document where it is used. Absence of a row means "not issued". */
export const IDENTITY_DOCUMENT_REQUIREMENTS = ['required', 'optional'] as const;
export type IdentityDocumentRequirement = (typeof IDENTITY_DOCUMENT_REQUIREMENTS)[number];
