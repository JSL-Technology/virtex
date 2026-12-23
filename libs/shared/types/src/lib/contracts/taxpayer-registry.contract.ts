/**
 * What the registry of a market's authority says about a number (ADR-0034), as the server answers it
 * and the screens and the till read it.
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

/**
 * Four answers, and none of them is a guess:
 *
 *  - `REGISTERED`: the authority lists it. It counts whatever its check digit says.
 *  - `NOT_LISTED`: the check digit is right and the registry does not have it: newly registered, or
 *    mistyped into another number that happens to add up, which one in ten does. It is accepted and
 *    said to be unverified; the next version settles it on its own.
 *  - `INVALID`: neither listed nor right.
 *  - `UNAVAILABLE`: there is no registry to ask — the market publishes none the product reads, none
 *    is in force, or it could not be read. Never dressed up as «not found».
 */
export const TAXPAYER_OUTCOMES = ['REGISTERED', 'NOT_LISTED', 'INVALID', 'UNAVAILABLE'] as const;
export type TaxpayerOutcome = (typeof TAXPAYER_OUTCOMES)[number];

/** How much a state should worry whoever is about to do business: nothing, a notice, or a warning in full. */
export type TaxpayerConcern = 'none' | 'notice' | 'warning';

export interface RegisteredTaxpayer {
  readonly taxId: string;
  readonly kind: RegisteredTaxpayerKind;
  /** Null for a person where the deployment does not show people's names (`show_individual_names`). */
  readonly legalName: string | null;
  readonly status: TaxpayerStatus;
  readonly regime: string;
  /** The regime's message in the catalogue. */
  readonly regimeKey: string | null;
  readonly activity: string | null;
  readonly startedOn: string | null;
}

/** Which version answered: what makes an answer something one can go back to. */
export interface RegistrySource {
  readonly authority: string;
  readonly publication: string;
  readonly versionId: number;
  /** The day the authority wrote it. */
  readonly publishedOn: string;
}

export interface TaxpayerAnswer {
  readonly outcome: TaxpayerOutcome;
  readonly countryCode: string;
  /** The number asked about, in its canonical form. */
  readonly taxId: string;
  readonly concern: TaxpayerConcern;
  readonly taxpayer: RegisteredTaxpayer | null;
  readonly source: RegistrySource | null;
}

/** What is said of a number that is not an active taxpayer's, with `taxId`, `authority` and `date`. */
export const NOTICE_OF_STATE: Record<Exclude<TaxpayerStatus, 'ACTIVE'> | 'NOT_LISTED', string> = {
  NOT_LISTED: 'taxpayer_registry.notice.not_listed',
  SUSPENDED: 'taxpayer_registry.notice.suspended',
  TEMPORARY_CLOSURE: 'taxpayer_registry.notice.temporary_closure',
  DEREGISTERED: 'taxpayer_registry.notice.deregistered',
  ANNULLED: 'taxpayer_registry.notice.annulled',
  REJECTED: 'taxpayer_registry.notice.rejected',
};

/**
 * What a till keeps to say something of a buyer's number while it has no server to ask (ADR-0034):
 * two membership filters (`@virtex/shared/membership-filter`), base64, from which no number can be read.
 */
export interface OfflineTaxpayers {
  readonly versionId: number;
  readonly authority: string;
  readonly publishedOn: string;
  /** The numbers listed as active; one in 256 of the others passes for one of them. */
  readonly active: string;
  /** The numbers listed although their check digit is wrong; one in 65,536 of the others passes for one. */
  readonly despiteCheckDigit: string;
}

/** What the registry says of the number somebody signs up with, and never a person's name. */
export interface SignupTaxpayer {
  /** Of a person, nothing that says who they are. */
  readonly answer: TaxpayerAnswer;
  /** Of a person who gave a name: whether it is the registered one; null when it cannot be said. */
  readonly nameMatches: boolean | null;
}

/** What each state is worth to whoever deals with the taxpayer. */
export const CONCERN_OF_STATUS: Readonly<Record<TaxpayerStatus, TaxpayerConcern>> = {
  ACTIVE: 'none',
  SUSPENDED: 'notice',
  TEMPORARY_CLOSURE: 'notice',
  DEREGISTERED: 'warning',
  ANNULLED: 'warning',
  REJECTED: 'warning',
};
