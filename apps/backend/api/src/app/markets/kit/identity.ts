import type { IdentityDocumentTypeSpec } from '../contracts';

/** The pseudo-country under which documents with no single issuing state are filed. */
export const SUPRANATIONAL_COUNTRY = 'XX';

/**
 * A passport, issued by every state and identifying a natural person anywhere.
 *
 * Filed under `XX` rather than under every market: a passport's issuing jurisdiction is the
 * traveller's, not the employer's, and a foreign hire is exactly the case where a passport is the
 * document on hand. Resolution considers the tenant's country AND `XX`, so it is offered everywhere
 * without being claimed by anyone. The code each market's e-invoicing gives it is the market's to
 * declare (`MarketIdentity.supranationalRegimeCodes`), not the passport's.
 */
export const PASSPORT: Omit<IdentityDocumentTypeSpec, 'regimeCodes'> = {
  countryCode: SUPRANATIONAL_COUNTRY,
  code: 'PASSPORT',
  labelKey: 'identity_document.passport',
  // Deliberately wide. Passport numbers are issued by some 200 states under no common scheme; any
  // tighter pattern rejects somebody's real document, which is worse than accepting a typo.
  pattern: '^[A-Za-z0-9]{5,20}$',
  checksum: null,
  canonicalForm: 'alphanumeric',
  appliesTo: 'individual',
  requirement: 'optional',
  usedFor: ['payroll', 'invoicing'],
  sortOrder: 900,
};

/**
 * A tax identifier another state issued: a German Steuernummer, a US EIN, a Spanish NIF (QA-04).
 *
 * The catalogue holds the documents of the markets the product serves, so a customer abroad in any
 * other country had nothing to record but a passport, which a company does not hold. An exporter's
 * buyers are mostly such companies, and its export documents and returns must identify them: the
 * Dominican e-CF 46 as `IdentificadorExtranjero`, the 607 as «otro». Filed under `XX`, like the
 * passport, and never inferred from a number's shape: it is chosen.
 *
 * As wide as the passport and for the same reason: some two hundred schemes, no common rule, and a
 * tighter pattern refuses somebody's real number. Up to 20 letters and digits, the longest the
 * DGII's `IdentificadorExtranjero` holds.
 */
export const FOREIGN_TAX_ID: Omit<IdentityDocumentTypeSpec, 'regimeCodes'> = {
  countryCode: SUPRANATIONAL_COUNTRY,
  code: 'FOREIGN_TAX_ID',
  labelKey: 'identity_document.foreign_tax_id',
  // Letters and digits, with the separators people type them with (`12-3456789`, `B-1234567 8`);
  // three to twenty of them once the separators go, which is the stored form.
  pattern: '^(?=(?:[^A-Za-z0-9]*[A-Za-z0-9]){3,20}[^A-Za-z0-9]*$)[A-Za-z0-9][A-Za-z0-9 ./-]*[A-Za-z0-9]$',
  checksum: null,
  canonicalForm: 'alphanumeric',
  appliesTo: 'both',
  requirement: 'optional',
  usedFor: ['invoicing'],
  sortOrder: 910,
};

/** The documents no single state issues, before the markets add their regime codes. */
export const SUPRANATIONAL_DOCUMENTS: readonly Omit<IdentityDocumentTypeSpec, 'regimeCodes'>[] = [PASSPORT, FOREIGN_TAX_ID];
