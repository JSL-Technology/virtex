import {
  ChecksumAlgorithm,
  DocumentAppliesTo,
  FiscalFieldOption,
  FiscalFieldSpec,
  IdentityDocumentTypeSpec,
  TaxpayerKind,
  StatedDocument,
  TaxpayerKindValue,
} from '../contracts';
import { FOREIGN_TAX_ID, SUPRANATIONAL_COUNTRY, SUPRANATIONAL_DOCUMENTS } from '../kit/identity';
import { allMarkets, knownMarket, normalizeMarketCode } from '../registry';

/**
 * Identity documents across the catalogue: which a market issues, how a value is checked and
 * stored, and what a market asks a taxpayer at registration.
 *
 * Every answer is read from the markets' own `identity.ts`. Nothing here names a country: a market
 * added to the catalogue is validated, canonicalised and offered by the same code as every other.
 */

/**
 * The supranational documents, carrying the code each market's regime gives them. A passport is
 * `06` to one authority and `41` to another; the passport names neither, the markets do.
 */
function supranationalDocuments(): IdentityDocumentTypeSpec[] {
  return SUPRANATIONAL_DOCUMENTS.map((document) => {
    const regimeCodes: Record<string, string> = {};
    for (const market of allMarkets()) {
      Object.assign(regimeCodes, market.identity.supranationalRegimeCodes[document.code] ?? {});
    }
    return Object.keys(regimeCodes).length > 0 ? { ...document, regimeCodes } : { ...document };
  });
}

/** Every identity document type, the markets' own and the supranational ones, as the catalogue seeds them. */
export const IDENTITY_DOCUMENT_TYPES: readonly IdentityDocumentTypeSpec[] = Object.freeze([
  ...allMarkets().flatMap((market) =>
    market.identity.documents.map((document): IdentityDocumentTypeSpec => ({ countryCode: market.code, ...document })),
  ),
  ...supranationalDocuments(),
]);

/**
 * Every check a document may cite, by name. Names are persisted in
 * `identity_document_types.checksum`; `market-catalogue.spec.ts` asserts that every name a document
 * cites resolves here and that no two markets declare the same name.
 */
export const CHECKSUM_ALGORITHMS: Readonly<Record<string, ChecksumAlgorithm>> = Object.freeze(
  Object.assign({}, ...allMarkets().map((market) => market.identity.checksums)),
);

/** Every name the catalogue may cite. */
export const CHECKSUM_ALGORITHM_NAMES: readonly string[] = Object.freeze(Object.keys(CHECKSUM_ALGORITHMS));

/**
 * The registered checks that test structure only, not a check digit. The signup told a US company
 * "we verify the check digit" because its EIN row names a check; the EIN has no check digit. A form
 * may only claim what is actually checked.
 */
export const STRUCTURAL_CHECKS: ReadonlySet<string> = new Set(allMarkets().flatMap((market) => market.identity.structuralChecks));

/**
 * A check by name. Null for an unknown name, and the caller decides what that means: a document
 * citing a check that does not exist is a seeding defect, and accepting the value would silently
 * downgrade the check to its pattern.
 */
export function resolveChecksum(name: string | null | undefined): ChecksumAlgorithm | null {
  if (!name) return null;
  return CHECKSUM_ALGORITHMS[name] ?? null;
}

/**
 * Every document a country can offer: its own, plus the supranational ones. Used by the seeder and by
 * tests; runtime resolution goes through `identity_document_types`, so an operator who inserts a row
 * does not have to redeploy for it to appear.
 */
export function catalogueForCountry(countryCode: string): IdentityDocumentTypeSpec[] {
  const country = normalizeMarketCode(countryCode);
  return IDENTITY_DOCUMENT_TYPES.filter(
    (entry) => entry.countryCode === country || entry.countryCode === SUPRANATIONAL_COUNTRY,
  ).sort((a, b) => a.sortOrder - b.sortOrder);
}

/** The markets that must have at least one document: every market the product is sold in. */
export const MARKETS_REQUIRING_DOCUMENTS: readonly string[] = Object.freeze(allMarkets().map((market) => market.code));

/**
 * The stored form of a document value. Removes only what an authority prints as decoration and
 * upper-cases; nothing that carries information is removed. Stripping every non-digit once turned a
 * Mexican RFC into its date of incorporation and made a `J-` company and a `V-` person the same value.
 */
export function canonicalize(form: string, value: string): string {
  switch (form) {
    case 'digits':
      return value.replace(/\D/g, '');
    case 'segmented':
      return value
        .toUpperCase()
        .split('-')
        .map((segment) => segment.replace(/[^0-9A-Z]/g, ''))
        .filter(Boolean)
        .join('-');
    case 'alphanumeric':
    default:
      return value.toUpperCase().replace(/[^0-9A-ZÑ&]/g, '');
  }
}

/** The documents a country asks for at registration — its fiscal identifiers. */
function registrationDocsFor(country: string): IdentityDocumentTypeSpec[] {
  return IDENTITY_DOCUMENT_TYPES.filter(
    (entry) => entry.countryCode === country && entry.usedFor.includes('registration'),
  );
}

/**
 * The identifiers a taxpayer of this country can file under, as printed on their documents — the
 * authority's own label and a placeholder-shaped example. What a supplier's bill shows as its
 * issuer's identifier, so a reader knows what to look for.
 */
export function registrationDocumentsFor(countryCode: string): Array<{ label: string; example: string | null }> {
  return registrationDocsFor(normalizeMarketCode(countryCode))
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((doc) => ({ label: doc.labelVerbatim ?? doc.code, example: doc.example ?? null }));
}

/** Whether a document identifies the given taxpayer kind; `both` satisfies either. */
function documentServesKind(appliesTo: DocumentAppliesTo, kind: TaxpayerKindValue): boolean {
  return appliesTo === 'both' || appliesTo === kind;
}

/** A document's own rule: pattern, then the kind-specific check when known, else the base one. */
function documentAccepts(spec: IdentityDocumentTypeSpec, value: string, kind?: TaxpayerKindValue): boolean {
  if (!new RegExp(spec.pattern).test(value)) return false;
  const checksumName = (kind && spec.kindChecksums?.[kind]) || spec.checksum;
  if (!checksumName) return true; // the pattern is the whole check — a passport, an unconfirmed rule
  const algorithm = resolveChecksum(checksumName);
  // An unresolved name is a seeding defect; fail closed rather than silently drop to pattern-only.
  return algorithm ? algorithm(value) : false;
}

/**
 * Validate a fiscal identifier for a country, optionally narrowed to a taxpayer kind.
 *
 * Valid when it passes the rule of ANY registration document the country issues for that kind.
 * False for a country with no registration document.
 */
export function validateTaxId(countryCode: string, taxId: string, kind?: TaxpayerKindValue): boolean {
  const raw = taxId?.trim();
  if (!raw) return false;
  const docs = registrationDocsFor(normalizeMarketCode(countryCode));
  if (docs.length === 0) return false;
  const forKind = kind ? docs.filter((doc) => documentServesKind(doc.appliesTo, kind)) : docs;
  const pool = forKind.length > 0 ? forKind : docs;
  return pool.some((doc) => documentAccepts(doc, raw, kind));
}

/**
 * Whether a stated document is one `countryCode` issues to register a taxpayer (of `kind`, when
 * given), and its number passes that document's own rule. Which document the number is comes from
 * the record (L-8): the number is never tried against each document until one accepts it, so a
 * foreign number that happens to pass a home document's check digit is still not one.
 */
export function statedDocumentServes(countryCode: string, document: StatedDocument, kind?: TaxpayerKindValue): boolean {
  const country = normalizeMarketCode(countryCode);
  if ((document.country ?? '').trim().toUpperCase() !== country) return false;
  const code = (document.type ?? '').trim().toUpperCase();
  const spec = registrationDocsFor(country).find((doc) => doc.code === code);
  const raw = document.taxId?.trim();
  if (!spec || !raw || (kind && !documentServesKind(spec.appliesTo, kind))) return false;
  return documentAccepts(spec, raw, kind);
}

/** One declared document by its natural key, considering the supranational ones (a passport). */
export function findIdentityDocumentSpec(countryCode: string, code: string): IdentityDocumentTypeSpec | null {
  const country = normalizeMarketCode(countryCode);
  const wanted = (code ?? '').trim().toUpperCase();
  if (!wanted) return null;
  return (
    IDENTITY_DOCUMENT_TYPES.find((e) => e.countryCode === country && e.code === wanted) ??
    IDENTITY_DOCUMENT_TYPES.find((e) => e.countryCode === SUPRANATIONAL_COUNTRY && e.code === wanted) ??
    null
  );
}

/** The country's default invoicing document that identifies the given taxpayer kind. */
function invoicingDocumentForKind(country: string, kind: TaxpayerKindValue): IdentityDocumentTypeSpec | null {
  const docs = IDENTITY_DOCUMENT_TYPES.filter(
    (entry) =>
      entry.countryCode === country && entry.usedFor.includes('invoicing') && documentServesKind(entry.appliesTo, kind),
  );
  return docs.find((doc) => doc.isDefault) ?? docs[0] ?? null;
}

/** A party's document by the catalogue's key: the code and the country that issued it. */
export interface PartyDocumentKey {
  code: string;
  country: string;
}

/** A party's document as an e-invoicing regime names it. */
export interface RegimePartyDocument {
  /** The authority's code for it. */
  code: string;
  /** The catalogue's entry for the document the party holds. */
  spec: IdentityDocumentTypeSpec;
}

/**
 * A party's document as `regime`, the e-invoicing of `market`, names it — read from the catalogue
 * entry of the very document recorded, never from the party's kind or the number's shape (L-8b2).
 *
 * - the document's own code for the regime, when it declares one;
 * - otherwise, a document another served market issues as a tax identifier (a Dominican RNC on a
 *   Colombian invoice) is, to this regime, a tax identifier issued abroad: the code the market
 *   declares for {@link FOREIGN_TAX_ID}, which is what that entry means;
 * - otherwise null: the regime names no such document, and the caller refuses it rather than send
 *   it as something it is not.
 *
 * Until L-8b2 a party with no document fell back to its kind's default document, and a document
 * with no code to the caller's «unidentified» code: a passport went to the AFIP as `99` consumidor
 * final, to the SUNAT as `0` (a non-domiciled taxpayer's document), to the SRI and the DIAN a
 * Dominican RNC as `07` consumidor final and `31` NIT.
 */
export function regimePartyDocument(regime: string, market: string, document: PartyDocumentKey): RegimePartyDocument | null {
  const spec = findIdentityDocumentSpec(document.country, document.code);
  if (!spec || spec.countryCode !== normalizeMarketCode(document.country)) return null;
  const own = spec.regimeCodes?.[regime];
  if (own) return { code: own, spec };
  const issuedAbroad = spec.countryCode !== SUPRANATIONAL_COUNTRY && spec.countryCode !== normalizeMarketCode(market);
  if (issuedAbroad && spec.usedFor.includes('invoicing')) {
    const foreign = findIdentityDocumentSpec(SUPRANATIONAL_COUNTRY, FOREIGN_TAX_ID.code)?.regimeCodes?.[regime];
    if (foreign) return { code: foreign, spec };
  }
  return null;
}

/** What a party's kind is, or why it cannot be said. */
export type PartyKindVerdict =
  | { ok: true; kind: TaxpayerKindValue | null }
  | { ok: false; reason: 'kind_required' | 'contradicts_document' | 'contradicts_classification'; serves?: DocumentAppliesTo };

/**
 * Whether a party is a company or a natural person, from what is recorded about it (L-8b2):
 *
 * - a document issued to one kind says it: an RNC is a company's, a passport a person's;
 * - otherwise the kind the party stated;
 * - otherwise the one its withholding classification implies (`taxpayerKindImpliedBy`);
 * - otherwise, for a party named by a document issued to both kinds — a NIT, a RUC, a foreign tax
 *   number — it is not known, and the party must say it.
 *
 * A stated kind, or a classification, against the document or against each other is refused.
 * `serves` is null when the party has no document: then the kind is only what was stated or implied.
 * `known` is a kind recorded for the same party before — the customer's, or a document's buyer
 * whose number is being corrected — which answers for a document issued to both kinds when nothing
 * is stated, and never against a document issued to one. A classification that implies another
 * kind than the one recorded is refused rather than taken as a change of kind: changing the kind
 * is stating it.
 */
export function partyKind(input: {
  serves: DocumentAppliesTo | null;
  stated?: TaxpayerKindValue | null;
  implied?: TaxpayerKindValue | null;
  known?: TaxpayerKindValue | null;
}): PartyKindVerdict {
  const { serves } = input;
  const stated = input.stated ?? null;
  const implied = input.implied ?? null;
  if (stated && implied && stated !== implied) return { ok: false, reason: 'contradicts_classification' };
  const declared = stated ?? implied;
  if (serves && serves !== 'both') {
    if (declared && declared !== serves) {
      return { ok: false, reason: stated ? 'contradicts_document' : 'contradicts_classification', serves };
    }
    return { ok: true, kind: serves };
  }
  const known = input.known ?? null;
  if (!stated && implied && known && implied !== known) return { ok: false, reason: 'contradicts_classification' };
  const kind = declared ?? known;
  if (serves === 'both' && !kind) return { ok: false, reason: 'kind_required', serves };
  return { ok: true, kind };
}

/** The document that IS the tenant's fiscal identifier: the default company/both registration one. */
export function fiscalIdentifierFor(countryCode: string): IdentityDocumentTypeSpec | null {
  const docs = registrationDocsFor(normalizeMarketCode(countryCode)).filter(
    (doc) => doc.appliesTo === 'company' || doc.appliesTo === 'both',
  );
  return docs.find((doc) => doc.isDefault) ?? docs[0] ?? null;
}

/**
 * The canonical stored form of a country's fiscal identifier. Throws for a country with no
 * registration document rather than inventing a form.
 */
export function canonicalizeTaxId(countryCode: string, taxId: string): string {
  const spec = fiscalIdentifierFor(countryCode);
  if (!spec) {
    throw new Error(`No canonical tax-id form is defined for country "${countryCode}".`);
  }
  return canonicalize(spec.canonicalForm, taxId.trim());
}

/** The tenant's fiscal-identifier label: the authority's own term, untranslated. */
export function fiscalIdentifierLabel(countryCode: string): string {
  const spec = fiscalIdentifierFor(countryCode);
  return spec?.labelVerbatim ?? spec?.code ?? 'ID';
}

/** The name of the document that identifies a taxpayer of this kind in this country, as the authority writes it. */
export function identityDocumentLabel(countryCode: string, kind: TaxpayerKindValue): string {
  const country = normalizeMarketCode(countryCode);
  if (kind === TaxpayerKind.COMPANY) return fiscalIdentifierLabel(country);
  const docs = registrationDocsFor(country).filter((doc) => documentServesKind(doc.appliesTo, kind));
  const spec = docs.find((doc) => doc.isDefault) ?? docs[0] ?? invoicingDocumentForKind(country, kind);
  return spec?.labelVerbatim ?? spec?.code ?? 'ID';
}

/**
 * Whether the signup form must ask company-versus-natural-person for this country: it issues distinct
 * registration documents to each kind, or a single one whose check refines by kind.
 */
export function taxpayerKindAffectsValidation(countryCode: string): boolean {
  const docs = registrationDocsFor(normalizeMarketCode(countryCode));
  const hasIndividual = docs.some((doc) => doc.appliesTo === 'individual');
  const hasCompany = docs.some((doc) => doc.appliesTo === 'company');
  const hasKindChecksum = docs.some((doc) => Boolean(doc.kindChecksums));
  return (hasIndividual && hasCompany) || hasKindChecksum;
}

/** True when the country has a registration document at all — i.e. the product can be sold there. */
export function isSupportedFiscalCountry(countryCode: string): boolean {
  return registrationDocsFor(normalizeMarketCode(countryCode)).length > 0;
}

/** A validator per market that has a registration document, derived from the catalogue. */
export const TAX_ID_VALIDATORS: Readonly<Record<string, (value: string) => boolean>> = Object.freeze(
  Object.fromEntries(
    allMarkets()
      .filter((market) => isSupportedFiscalCountry(market.code))
      .map((market) => [market.code, (value: string): boolean => validateTaxId(market.code, value)]),
  ),
);

// ── Registration data the authority requires ───────────────────────────────────────────────────

/** The fiscal fields that apply to one country and one kind of taxpayer. */
export function fiscalFieldsFor(countryCode: string, kind?: TaxpayerKindValue): readonly FiscalFieldSpec[] {
  const fields = knownMarket(countryCode)?.identity.fiscalFields ?? [];
  return fields.filter((field) => !field.appliesTo || !kind || field.appliesTo.includes(kind));
}

/**
 * The options of a select field that apply to one kind of taxpayer and, for a catalogue of places,
 * to the division of the company's address (`FiscalFieldOption.division`).
 */
export function fiscalFieldOptionsFor(
  field: FiscalFieldSpec,
  kind?: TaxpayerKindValue,
  place: FiscalPlace = {},
): readonly FiscalFieldOption[] {
  if (!field.options) return [];
  const division = place.division?.trim().toUpperCase() || null;
  return field.options.filter(
    (option) =>
      (!option.appliesTo || !kind || option.appliesTo.includes(kind)) &&
      (option.division === undefined || option.division === division),
  );
}

/** Where the company is, for the fields whose answers are places within it. */
export interface FiscalPlace {
  /** The first-level division of its address, as stored (`organizations.state`). */
  division?: string | null;
}

/** One rejected fiscal field, in a shape the API can turn into a validation message. */
export interface FiscalFieldError {
  key: string;
  label: string;
  /**
   * `not_applicable`: answered where another answer of the profile rules it out
   * (`FiscalFieldSpec.dependsOn`), or an option that answer rules out
   * (`FiscalFieldOption.onlyWith`) — an answer the authority refuses on the document.
   * `not_combinable`: a multi-valued answer naming an option that stands alone
   * (`FiscalFieldOption.exclusive`) beside another one.
   */
  reason: 'required' | 'unknown_option' | 'bad_format' | 'unexpected' | 'not_applicable' | 'not_combinable';
}

/**
 * Check a country's fiscal answers. Total and synchronous, like the identifier checks: a rule that
 * can pass because a lookup returned nothing is not a rule. Unknown keys are rejected rather than
 * ignored, so a client cannot smuggle arbitrary data into `organizations.fiscal_profile`.
 */
export function validateFiscalFields(
  countryCode: string,
  kind: TaxpayerKindValue | undefined,
  values: Readonly<Record<string, unknown>> = {},
  place: FiscalPlace = {},
): FiscalFieldError[] {
  return validateFiscalValues(fiscalFieldsFor(countryCode, kind), kind, values, place);
}

/**
 * The same check over any set of fiscal fields a market declares — the registration data an
 * authority requires, and what it asks of a purchase (`MarketPurchases.fiscalAttributes`). One
 * validator, so a market that adds a field gets it checked wherever the field is answered.
 */
export function validateFiscalValues(
  expected: readonly FiscalFieldSpec[],
  kind: TaxpayerKindValue | undefined,
  values: Readonly<Record<string, unknown>> = {},
  place: FiscalPlace = {},
): FiscalFieldError[] {
  const errors: FiscalFieldError[] = [];
  const known = new Set(expected.map((field) => field.key));

  for (const key of Object.keys(values)) {
    if (!known.has(key)) {
      errors.push({ key, label: key, reason: 'unexpected' });
    }
  }

  for (const field of expected) {
    const raw = values[field.key];
    const binding = bindingOf(field, values);

    // A multi-valued field accepts an array or a comma-separated string, and every entry has to be a
    // published code — a list where one member is wrong produces a document the authority rejects —
    // and an answer that stands alone (`exclusive`) is the only one.
    if (field.multiple) {
      const selected = parseMultiValue(raw);
      if (selected.length === 0) {
        if (binding === 'required') errors.push({ key: field.key, label: field.label, reason: 'required' });
        continue;
      }
      if (binding === 'refused') {
        errors.push({ key: field.key, label: field.label, reason: 'not_applicable' });
        continue;
      }
      const allowed = fiscalFieldOptionsFor(field, kind, place);
      const chosen = selected.map((code) => allowed.find((option) => option.code === code));
      if (chosen.some((option) => !option)) {
        errors.push({ key: field.key, label: field.label, reason: 'unknown_option' });
      } else if (selected.length > 1 && chosen.some((option) => option?.exclusive)) {
        errors.push({ key: field.key, label: field.label, reason: 'not_combinable' });
      } else if (chosen.some((option) => option && ruledOut(option, values))) {
        errors.push({ key: field.key, label: field.label, reason: 'not_applicable' });
      }
      continue;
    }

    const value = typeof raw === 'string' ? raw.trim() : '';

    if (!value) {
      if (binding === 'required') errors.push({ key: field.key, label: field.label, reason: 'required' });
      continue;
    }
    if (binding === 'refused') {
      errors.push({ key: field.key, label: field.label, reason: 'not_applicable' });
      continue;
    }

    if (field.type === 'select') {
      const option = fiscalFieldOptionsFor(field, kind, place).find((candidate) => candidate.code === value);
      if (!option) {
        errors.push({ key: field.key, label: field.label, reason: 'unknown_option' });
      } else if (ruledOut(option, values)) {
        errors.push({ key: field.key, label: field.label, reason: 'not_applicable' });
      }
      continue;
    }

    if (field.pattern && !new RegExp(`^(?:${field.pattern.replace(/^\^|\$$/g, '')})$`).test(value)) {
      errors.push({ key: field.key, label: field.label, reason: 'bad_format' });
    }
  }

  return errors;
}

/**
 * Whether an option is ruled out by another answer of its profile (`FiscalFieldOption.onlyWith`):
 * answered, and not one of the answers it is offered beside. An option whose deciding field is
 * unanswered is not ruled out here: the deciding field reports its own absence.
 */
function ruledOut(option: FiscalFieldOption, values: Readonly<Record<string, unknown>>): boolean {
  if (!option.onlyWith) return false;
  const raw = values[option.onlyWith.key];
  const decided = typeof raw === 'string' ? raw.trim() : '';
  return decided !== '' && !option.onlyWith.codes.includes(decided);
}

/**
 * Whether a field must be answered, may be, or must not be, given the other answers of its profile:
 * its own `required`, or — for a field that follows another (`dependsOn`) — that other answer. A
 * field whose deciding answer is missing or is neither listed is optional: the deciding field
 * reports its own absence.
 */
function bindingOf(field: FiscalFieldSpec, values: Readonly<Record<string, unknown>>): 'required' | 'optional' | 'refused' {
  if (!field.dependsOn) return field.required ? 'required' : 'optional';
  const raw = values[field.dependsOn.key];
  const decided = typeof raw === 'string' ? raw.trim() : '';
  if (field.dependsOn.requiredFor.includes(decided)) return 'required';
  if (field.dependsOn.refusedFor.includes(decided)) return 'refused';
  return 'optional';
}

// ── What the authority asks of each issued document ───────────────────────────────────────────

/** The fiscal fields a market asks of every document it issues (`FiscalFieldSpec.documentLevel`). */
export function documentFiscalFieldsFor(countryCode: string | null | undefined): readonly FiscalFieldSpec[] {
  return (knownMarket(countryCode)?.identity.fiscalFields ?? []).filter((field) => field.documentLevel === true);
}

/**
 * Check what a document STATES of its fiscal fields: only keys its market asks of a document, only
 * the authority's published codes. A field left unstated is not an error here: the document then
 * takes the answer {@link resolveDocumentFiscalAttributes} gives it when it is issued.
 */
export function validateDocumentFiscalAttributes(
  countryCode: string | null | undefined,
  values: Readonly<Record<string, unknown>> = {},
): FiscalFieldError[] {
  return validateFiscalValues(documentFiscalFieldsFor(countryCode), undefined, values).filter((error) => error.reason !== 'required');
}

/** Where a document's fiscal answers come from, in the order they win. */
export interface DocumentFiscalAttributeSources {
  /** What whoever issued the document chose for it, already validated. */
  stated?: Readonly<Record<string, unknown>> | null;
  /** What the document it modifies was issued with: a note declares what its original declared. */
  inherited?: Readonly<Record<string, unknown>> | null;
  /** The taxpayer's own answer (`organizations.fiscal_profile`), the default a document starts with. */
  taxpayer?: Readonly<Record<string, unknown>> | null;
}

/**
 * The answers a document is issued with, frozen on it: what was stated for it, else what the
 * document it modifies declared, else the taxpayer's own answer. A value that is not one of the
 * authority's codes is never taken from any source, and a required field none of them answers is
 * returned in `missing`, for the caller to refuse the issue: a code is never invented for it.
 */
export function resolveDocumentFiscalAttributes(
  countryCode: string | null | undefined,
  sources: DocumentFiscalAttributeSources,
): { attributes: Record<string, string>; missing: FiscalFieldSpec[] } {
  const attributes: Record<string, string> = {};
  const missing: FiscalFieldSpec[] = [];
  for (const field of documentFiscalFieldsFor(countryCode)) {
    const value = [sources.stated, sources.inherited, sources.taxpayer]
      .map((source) => source?.[field.key])
      .map((raw) => (typeof raw === 'string' ? raw.trim() : ''))
      .find((candidate) => candidate && validateFiscalValues([field], undefined, { [field.key]: candidate }).length === 0);
    if (value) attributes[field.key] = value;
    else if (field.required) missing.push(field);
  }
  return { attributes, missing };
}

/** Keep only the answers the country actually asks for, trimmed. Never store what was not asked. */
export function normalizeFiscalFields(
  countryCode: string,
  kind: TaxpayerKindValue | undefined,
  values: Readonly<Record<string, unknown>> = {},
): Record<string, string> {
  return normalizeFiscalValues(fiscalFieldsFor(countryCode, kind), values);
}

// ── What the authority asks the issuer to state about its buyer ─────────────────────────────────

/**
 * The buyer fields of the issuer's market (`MarketIdentity.buyerFiscalFields`) that apply to a buyer
 * of one kind. A buyer of no stated kind — a consumer with no number — is asked every field.
 */
export function buyerFiscalFieldsFor(countryCode: string | null | undefined, kind?: TaxpayerKindValue | null): readonly FiscalFieldSpec[] {
  const fields = knownMarket(countryCode)?.identity.buyerFiscalFields ?? [];
  return fields.filter((field) => !field.appliesTo || !kind || field.appliesTo.includes(kind));
}

/** A question some market asks of a buyer, with every market that asks it under that key. */
export interface BuyerFiscalQuestion {
  key: string;
  askedBy: ReadonlyArray<{ market: string; authority: string; field: FiscalFieldSpec }>;
}

/**
 * Every question any market asks of a buyer, by key, in a stable order: what a contract that serves
 * every market describes (the public API's `BuyerFiscalProfile`). Read off the markets' own
 * declarations, so a market that starts asking something changes the contract with it.
 */
export function buyerFiscalQuestions(): BuyerFiscalQuestion[] {
  const byKey = new Map<string, Array<BuyerFiscalQuestion['askedBy'][number]>>();
  for (const market of allMarkets()) {
    for (const field of market.identity.buyerFiscalFields) {
      const asked = byKey.get(field.key) ?? [];
      asked.push({ market: market.code, authority: market.profile.fiscalAuthority, field });
      byKey.set(field.key, asked);
    }
  }
  return [...byKey]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, askedBy]) => ({ key, askedBy: askedBy.sort((a, b) => a.market.localeCompare(b.market)) }));
}

/**
 * Who a buyer is to its market's questions: the kind of person it is, for the fields asked of one
 * kind only, and the tax ID it states, for the fields required only of a buyer that states one
 * (`FiscalFieldSpec.requiredOf`). Every caller says both: neither is ever assumed.
 */
export interface BuyerStanding {
  kind: TaxpayerKindValue | null | undefined;
  taxId: string | null | undefined;
}

/** The buyer fields as they bind one buyer: a field required only of an identified buyer is optional to one with no tax ID. */
function buyerFieldsBinding(countryCode: string | null | undefined, buyer: BuyerStanding): FiscalFieldSpec[] {
  const identified = !!buyer.taxId?.trim();
  return buyerFiscalFieldsFor(countryCode, buyer.kind).map((field) =>
    field.requiredOf === 'identified' && !identified ? { ...field, required: false } : field,
  );
}

/**
 * Check what a customer answers of its company's market's buyer fields: only those keys, only the
 * authority's codes, every required one answered. The same validator as the company's own.
 */
export function validateBuyerFiscalFields(
  countryCode: string | null | undefined,
  buyer: BuyerStanding,
  values: Readonly<Record<string, unknown>> = {},
): FiscalFieldError[] {
  return validateFiscalValues(buyerFieldsBinding(countryCode, buyer), buyer.kind ?? undefined, values);
}

/** The buyer's answers worth storing: the fields asked, trimmed. */
export function normalizeBuyerFiscalFields(
  countryCode: string | null | undefined,
  kind: TaxpayerKindValue | null | undefined,
  values: Readonly<Record<string, unknown>> = {},
): Record<string, string> {
  return normalizeFiscalValues(buyerFiscalFieldsFor(countryCode, kind), values);
}

/**
 * What a document's frozen buyer lacks or states wrongly of the fields its market asks, at the
 * moment it is issued. A key the market no longer asks is not an error here: the document states
 * what it was drafted with, and the authority reads only what it asks.
 */
export function buyerFiscalFieldProblems(
  countryCode: string | null | undefined,
  buyer: BuyerStanding,
  values: Readonly<Record<string, unknown>> = {},
): FiscalFieldError[] {
  return validateBuyerFiscalFields(countryCode, buyer, values).filter((error) => error.reason !== 'unexpected');
}

/** The answers to a set of fields worth storing: only those fields, trimmed, multi-valued ones sorted. */
function normalizeFiscalValues(fields: readonly FiscalFieldSpec[], values: Readonly<Record<string, unknown>>): Record<string, string> {
  const result: Record<string, string> = {};
  for (const field of fields) {
    const raw = values[field.key];
    if (field.multiple) {
      const selected = parseMultiValue(raw);
      // Stored comma-separated, de-duplicated and in a stable order, so two tenants that chose the
      // same answers in a different order hold the same value.
      if (selected.length) result[field.key] = [...new Set(selected)].sort().join(',');
      continue;
    }
    if (typeof raw === 'string' && raw.trim()) result[field.key] = raw.trim();
  }
  return result;
}

/** A multi-valued answer from whatever shape it arrived in: an array (a form), a comma list (a row). */
function parseMultiValue(raw: unknown): string[] {
  const parts = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : [];
  return parts.map((part) => (typeof part === 'string' ? part.trim() : '')).filter((part) => part.length > 0);
}
