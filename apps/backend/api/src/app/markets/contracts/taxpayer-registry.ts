import type { RegisteredTaxpayerKind, TaxpayerStatus } from '@virtex/shared/types';

export { TAXPAYER_STATUSES, type RegisteredTaxpayerKind, type TaxpayerStatus } from '@virtex/shared/types';

/**
 * The registry of taxpayers a market's authority publishes, as the product reads it (ADR-0034).
 *
 * A market declares what it publishes and how a row is read; the core receives the file, compares
 * it, keeps it and answers from it (`taxpayer-registry/`), the same for every market. So a second
 * country that publishes one adds a reader here and nothing else.
 */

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

/** How the lines of a file are written. One with no header is told by its first row. */
export type RegistryLayout =
  | { readonly kind: 'quoted'; /** The header, exactly as published. It also settles the encoding: it has to match in one of them. */ readonly header: readonly string[] }
  | { readonly kind: 'separated'; readonly separator: string };

/** One file an authority publishes its registry in: an authority may publish the same one in two. */
export interface RegistryPublication {
  /** Identifies the file in the log: `DGII_RNC`. */
  readonly code: string;
  readonly title: string;
  /** The file itself, for the collector and for whoever downloads it. */
  readonly url: string;
  readonly layout: RegistryLayout;
  readonly encodings: readonly RegistryEncoding[];
  /** The letters of an activity's name this file keeps, when it cuts them; null when it states them whole. */
  readonly activityWidth: number | null;
  /** One row's fields, in the file's order. Throws a `TaxpayerRegistryFormatError` naming the column. */
  read(fields: readonly string[]): PublishedTaxpayer;
}

export interface MarketTaxpayerRegistry {
  readonly authority: string;
  readonly publication: string;
  /** The page the authority publishes it on, for whoever downloads it. */
  readonly publishedAt: string;
  /** The files it comes in, the preferred one first: the next is read only where that one cannot be. */
  readonly files: readonly RegistryPublication[];
  /** Raised when what a row is read as changes, so a version says which reader produced it. */
  readonly readerVersion: number;
  /** Raised when the mechanical correction changes. */
  readonly rulesVersion: number;
  /** The documents of the market's catalogue whose numbers the registry lists, by their codes. */
  readonly documentTypes: readonly string[];
  /** The payment regimes the authority publishes, by its own codes, each with its message. */
  readonly regimes: Readonly<Record<string, string>>;
}
