import type { CoverageLine } from './coverage';

/**
 * Every setting a regime may ask of the company beyond the environment, by the name the API and
 * the screen use for it (`fiscal_regime_settings`). A market declares the ones its regime asks for
 * (`MarketEInvoicing.settingsFields`), and only those are stored for its companies: the service
 * refuses the others by name, and `CHK_fiscal_regime_settings_market_fields`, built from the same
 * declarations, refuses them in the database (F-62).
 */
export const FISCAL_SETTINGS_FIELDS = [
  'establishment',
  'emissionPoint',
  'numericCode',
  'stateCode',
  'municipalityCode',
  'resolutionNumber',
  'originCity',
  'issuerResolutionNumber',
  'issuerResolutionDate',
] as const;

/** One of the settings a market may declare. */
export type FiscalSettingsField = (typeof FISCAL_SETTINGS_FIELDS)[number];

/**
 * Whether a market's law requires electronic invoicing, and what the product does about it.
 */
export interface MarketEInvoicing {
  /** The market's law mandates electronic invoicing. A fact about the country, not the product. */
  required: boolean;
  /** The regime's own name, as the authority calls it, or null where there is none. */
  regime: string | null;
  /**
   * How the taxpayer authenticates to the regime.
   *
   * `CERTIFICATE`: the authority publishes its own endpoints and authenticates with the taxpayer's
   * signing certificate, so there is no channel to configure (the DGII, the SII). `ENDPOINT`: the company
   * contracts an endpoint and a credential — its authority's, or an authorised agent's — and
   * configures them (`fiscal_regime_settings`). Null where the market has no regime.
   */
  channel: 'CERTIFICATE' | 'ENDPOINT' | null;
  /**
   * What the regime needs from the company beyond the environment, by field name, for the screen
   * that asks for it: `establishment` and `emissionPoint` in Ecuador, `stateCode` and
   * `municipalityCode` in Brazil, the DIAN's `resolutionNumber`, the SII's `originCity`.
   *
   * The screen used to carry this list itself, keyed by country code, so a market that gained a
   * regime asked for nothing until the client was edited too.
   *
   * A field the market does not declare is not stored for its companies (F-62): a value a regime
   * never reads is one nobody can correct, and it used to survive the regime that stopped reading it
   * (Brazil's `numericCode`, F-53a).
   */
  settingsFields: readonly FiscalSettingsField[];
  /**
   * The company's electronic receptor may require its counterparties to authenticate first, where
   * the market's authority defines a receptor with such a service (the DGII's `autenticacion`).
   * Omitted where it does not: no company of the market may declare it (`inbound_authentication`).
   */
  inboundAuthentication?: true;
  /**
   * What the authority issues WITH an authorised range, where it issues anything: Chile's CAF file,
   * the DIAN's technical key. Null where a range is numbers alone.
   */
  rangeSecret: 'AUTHORISED_FOLIOS' | 'TECHNICAL_KEY' | null;
  /**
   * How this market's electronic documents are signed, where a certificate signs them.
   *
   * `regime` is the name the certificate is filed under, so the adapter finds the right one: a
   * Mexican CSD was filed as a Dominican e-CF certificate while one table held them all.
   * `representativeAllowed` says whether a certificate issued to a natural person — the
   * representative the company authorised — signs for the company: the DGII, the SII and the SRI
   * work that way; the SAT, the DIAN, SUNAT, the SEFAZ and AFIP want the taxpayer's own.
   *
   * Null where nothing is signed with a certificate.
   */
  signing: { regime: string; representativeAllowed: boolean } | null;
  /**
   * The authority environments a company of this market may transmit to, from the safest.
   *
   * Every regime has certification and production. Some also run a PRE-certification environment
   * apart from them, where a taxpayer tests its integration freely before applying and whenever
   * its certificate or its software changes (`TEST`: the DGII's TesteCF). Omitted, the market has
   * the two (`CERTIFICATION`, `PRODUCTION`).
   */
  environments?: readonly MarketFiscalEnvironment[];
  /**
   * What an environment does not exercise, by translation key, where the authority does not
   * publish there a service the product uses — so a company testing there learns it from the
   * screen, not from a delivery that silently never happens. The DGII publishes no receptor
   * directory in CerteCF, so no e-CF reaches its buyer there (audit 2026-12-13, A-04).
   */
  environmentLimitations?: Partial<Record<MarketFiscalEnvironment, readonly string[]>>;
  /**
   * The QR version the authority prescribes for the printed representation of a document, where it
   * prescribes one (the DGII: «se utilizará la versión 8 de código QR», *Descripción Técnica
   * Servicios*). Omitted: the smallest version that holds the verification URL. A URL that does not
   * fit the prescribed version is drawn at the smallest that holds it, never truncated (`fiscal-qr`).
   */
  printedQrVersion?: number;
  /** What the product does with the regime. */
  coverage: CoverageLine;
  /**
   * The messages the authority is known to send, so a reader in another language reads them in
   * theirs. Absent where the product has no regime for the market, or the authority answers in the
   * only language its companies read.
   */
  authorityMessages?: MarketAuthorityMessages;
}

/**
 * A message an authority is known to send in its answers, recognised by its words, and the
 * catalogue key that says it in the reader's language.
 *
 * Authorities answer in their own language: the DGII in Spanish, to a company that may work in
 * English or Portuguese. What the authority said is kept as it said it — it is the evidence of the
 * verdict — and a message the catalogue recognises is also shown in the reader's words. One it does
 * not recognise is shown as the authority wrote it, and said to be so: a guessed translation of a
 * fiscal verdict is worse than the original.
 */
export interface AuthorityMessagePattern {
  /** Stable, for tests and for whoever adds a translation: `signature_invalid`. */
  id: string;
  /**
   * The authority's wording, matched against its message as `comparableAuthorityText` leaves it
   * (accents removed, spaces collapsed) with letter case ignored. Written with `publishedWording`
   * from the published sentence wherever the authority publishes one. Named groups become the
   * key's parameters (an RNC, an e-NCF).
   */
  pattern: RegExp;
  messageKey: string;
  /**
   * Where the wording comes from: the authority's document and page, or — where it publishes none —
   * where it was observed. A pattern with no source is not admitted (`market-catalogue.spec.ts`).
   */
  source: string;
}

/** What a market's authority says in its answers, and in which language (see {@link AuthorityMessagePattern}). */
export interface MarketAuthorityMessages {
  /** BCP 47 tag of the language the authority answers in: `es`. */
  language: string;
  catalogue: readonly AuthorityMessagePattern[];
}

/** An authority environment, as `fiscal_regime_settings.environment` stores it. */
export type MarketFiscalEnvironment = 'TEST' | 'CERTIFICATION' | 'PRODUCTION';

/** The environments a market offers: its own list, or certification and production. */
export function marketEnvironments(
  einvoicing: Pick<MarketEInvoicing, 'environments' | 'channel'> | null | undefined,
): readonly MarketFiscalEnvironment[] {
  // A market whose regime the product does not operate sends nothing anywhere: no environment.
  if (!einvoicing?.channel) return [];
  return einvoicing.environments?.length ? einvoicing.environments : ['CERTIFICATION', 'PRODUCTION'];
}

/** What each offered environment does not exercise, by translation key; an empty list for none. */
export function marketEnvironmentLimitations(
  einvoicing: Pick<MarketEInvoicing, 'environments' | 'channel' | 'environmentLimitations'> | null | undefined,
): Partial<Record<MarketFiscalEnvironment, readonly string[]>> {
  const limitations: Partial<Record<MarketFiscalEnvironment, readonly string[]>> = {};
  for (const environment of marketEnvironments(einvoicing)) {
    limitations[environment] = einvoicing?.environmentLimitations?.[environment] ?? [];
  }
  return limitations;
}
