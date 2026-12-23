/**
 * The registry of taxpayers a market's authority publishes, as the product reads it (ADR-0034).
 *
 * A market declares what it publishes and how a row is read; the core receives the file, compares
 * it, keeps it and answers from it (`taxpayer-registry/`), the same for every market. So a second
 * country that publishes one adds a reader here and nothing else.
 */

/** Where a registered number stands, in the product's words. Each market maps its authority's own. */
export const TAXPAYER_STATUSES = [
  'ACTIVE',
  'SUSPENDED',
  'TEMPORARY_CLOSURE',
  'DEREGISTERED',
  'ANNULLED',
  'REJECTED',
] as const;
export type TaxpayerStatus = (typeof TAXPAYER_STATUSES)[number];

/** Whether the number belongs to a legal entity or to a person, whose data is protected as such. */
export type RegisteredTaxpayerKind = 'COMPANY' | 'INDIVIDUAL';

/** One row of the registry, read and corrected mechanically; `sourceName` keeps what was published. */
export interface PublishedTaxpayer {
  /** The number, digits as the market stores it. */
  readonly taxId: string;
  readonly kind: RegisteredTaxpayerKind;
  /** False for a number the authority issued whose check digit does not follow its own rule. */
  readonly checkDigitValid: boolean;
  readonly legalName: string;
  /** The name exactly as published, when the mechanical rule changed it. */
  readonly sourceName: string | null;
  /** The name holds characters no name has, and no mechanical rule can tell which were meant. */
  readonly nameInDoubt: boolean;
  readonly activity: string | null;
  /** Calendar day operations started; null when the authority published none, or not a real day. */
  readonly startedOn: string | null;
  /** The day exactly as published, when `startedOn` could not be read from it. */
  readonly startedRaw: string | null;
  readonly status: TaxpayerStatus;
  /** The authority's own code for the payment regime (`regimes`). */
  readonly regime: string;
}

/** The ways the text of a published registry may be encoded. */
export const REGISTRY_ENCODINGS = ['iso-8859-1', 'utf-8'] as const;
export type RegistryEncoding = (typeof REGISTRY_ENCODINGS)[number];

/** Why a registry file is refused. Each has its message in the catalogue (`taxpayer_registry.refusal.*`). */
export const REGISTRY_REFUSALS = [
  'not_an_archive',
  'several_files',
  'unpacks_too_large',
  'corrupt_archive',
  'altered_file',
  'unknown_header',
  'invalid_encoding',
  'unquoted_field',
  'unclosed_quote',
  'wrong_separator',
  'wrong_column_count',
  'cut_off',
  'empty_file',
  'invalid_number',
  'missing_name',
  'value_too_long',
  'unknown_status',
  'unknown_regime',
  'repeated_number',
  'older_than_current',
] as const;
export type RegistryRefusal = (typeof REGISTRY_REFUSALS)[number];

/** A file that is not the registry the market declares. Nothing of it is kept. */
export class TaxpayerRegistryFormatError extends Error {
  constructor(
    readonly reason: RegistryRefusal,
    /** Line of the file, counted from 1 with its header; column of the field, from 1. */
    readonly at: { readonly line?: number; readonly column?: number } = {},
  ) {
    super(`${reason}${at.line ? ` at line ${at.line}` : ''}${at.column ? `, column ${at.column}` : ''}`);
    this.name = 'TaxpayerRegistryFormatError';
  }
}

export interface MarketTaxpayerRegistry {
  /** Identifies the publication in the log: `DGII_RNC`. */
  readonly code: string;
  readonly authority: string;
  readonly publication: string;
  /** Where the authority publishes it, for whoever downloads it. */
  readonly publishedAt: string;
  /** Raised when what a row is read as changes, so a version says which reader produced it. */
  readonly readerVersion: number;
  /** Raised when the mechanical correction changes. */
  readonly rulesVersion: number;
  /** The documents of the market's catalogue whose numbers the registry lists, by their codes. */
  readonly documentTypes: readonly string[];
  /** The header, exactly as published. It also settles the encoding: it has to match in one of them. */
  readonly columns: readonly string[];
  readonly encodings: readonly RegistryEncoding[];
  /** The payment regimes the authority publishes, by its own codes, each with its message. */
  readonly regimes: Readonly<Record<string, string>>;
  /** One row's fields, in the order of `columns`. Throws a `TaxpayerRegistryFormatError` naming the column. */
  read(fields: readonly string[]): PublishedTaxpayer;
}
