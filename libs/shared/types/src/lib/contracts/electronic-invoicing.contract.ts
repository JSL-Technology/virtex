/** What becomes of a document sent to its authority, for the server, the web client and the till. */

/** A fiscal number as it is printed on the document, whatever the market: capitals and digits, nineteen at most. */
export function isFiscalNumber(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Z0-9]{1,19}$/.test(value);
}

/**
 * Where one electronic document stands with its authority, in every market that has one — the
 * Dominican e-CF included, which kept its own table (`ecf_submissions`) until the regime became an
 * adapter like the others (docs/ARQUITECTURA_MERCADOS.md, fase 3).
 *
 *  - `PENDING`: committed with the invoice, not yet attempted.
 *  - `NOT_CONFIGURED`: built and sealed where possible, not sent — the tenant has no certificate
 *    or transmission configured, or this environment has fiscal-authority calls disabled. Fixed
 *    in settings, then retried; never confused with a rejection.
 *  - `SENT`: the authority received it and has not answered yet (or the exchange's outcome is
 *    unknown): the reconciler asks again. Never resent blindly — that is how one sale ends with two
 *    fiscal documents.
 *  - `CONTINGENCY`: issued while the authority could not be reached. The sale happened and the
 *    number is spent, so the document is owed and retried with a growing interval; an outage that
 *    outlives a day becomes an `ERROR` the tenant sees (and is still retried), well inside the
 *    72 hours Decreto 587-24 art. 40 gives to transmit it. `contingencySince` keeps the fact.
 *  - `ACCEPTED` / `ACCEPTED_WITH_OBSERVATIONS` / `REJECTED`: the authority's verdict, with its
 *    messages verbatim. The middle one is its own verdict where the authority has one («Aceptado
 *    Condicional»): the document stands and the observations are the taxpayer's to read.
 *  - `ERROR`: the step on our side failed (build, seal), or the document is one the tenant has to
 *    correct. A failure is retried with backoff; a document its regime refuses to build
 *    (`refusal`) is not — no retry changes its data — and waits for a person at once (QA-05).
 *  - `WITHDRAWN`: a document the authority never received — refused before it was sent, or held
 *    back for a person before anything left — that was annulled without being sent (QA-05): the
 *    sale is undone and its number, never received by the authority, goes back to its range for the
 *    next document. Final: nothing claims it again.
 *  - `UNKNOWN`: a transmission may have reached the authority and nobody knows its fate — a send
 *    that timed out after the request left, a reset connection, a worker that died between the POST
 *    and writing the answer down, an answer of «duplicate» (audit 2026-12-13, H-02). It is never
 *    sent again blind: the next attempt first asks the authority what it holds for the number, and
 *    where the authority offers nothing to ask (DGII certification), it waits for a person — who can
 *    record the handle found at the authority's portal, or authorize a resend explicitly.
 *
 * What is NOT a status: whether a person must look at the document (`reviewRequiredAt`, orthogonal
 * to the status), and whether a request is in flight right now (an open row of
 * `fiscal_submission_attempts`). Every change of status, handle or review mark is written to
 * `fiscal_submission_transitions` by a trigger, with the actor and reason it was made under.
 */
export enum FiscalSubmissionStatus {
  PENDING = 'PENDING',
  NOT_CONFIGURED = 'NOT_CONFIGURED',
  SENT = 'SENT',
  CONTINGENCY = 'CONTINGENCY',
  ACCEPTED = 'ACCEPTED',
  ACCEPTED_WITH_OBSERVATIONS = 'ACCEPTED_WITH_OBSERVATIONS',
  REJECTED = 'REJECTED',
  ERROR = 'ERROR',
  UNKNOWN = 'UNKNOWN',
  WITHDRAWN = 'WITHDRAWN',
}
export type FiscalSubmissionStatusValue = `${FiscalSubmissionStatus}`;

/**
 * The statuses in which the authority does not hold the document or has not decided on it: the outbox
 * may still move it, or stop at it and hand it to a person. The others are final.
 */
export const UNSETTLED_SUBMISSION_STATUSES = ['PENDING', 'NOT_CONFIGURED', 'SENT', 'CONTINGENCY', 'ERROR', 'UNKNOWN'] as const satisfies readonly FiscalSubmissionStatusValue[];

/**
 * Why the authority holds no valid document under the number (QA-05): it rejected it, or it never
 * received it — refused before it was sent, or held back for a person before anything left.
 */
export enum UnreceivedCause {
  REJECTED = 'REJECTED',
  NEVER_DELIVERED = 'NEVER_DELIVERED',
}
export type UnreceivedCauseValue = `${UnreceivedCause}`;

/** How a rejected document was dealt with. */
export enum FiscalRejectionResolution {
  /** The same sale went to the authority again, as a new e-CF (corrected, under a number it may carry). */
  REISSUED = 'REISSUED',
  /** The document was undone: its entries reversed, its stock returned, its number given back if unspent. */
  ANNULLED = 'ANNULLED',
}
export type FiscalRejectionResolutionValue = `${FiscalRejectionResolution}`;

/**
 * Which of the authority's two worlds the tenant is transmitting to.
 *
 * Every one of these regimes runs a certification environment alongside production, and a taxpayer
 * must pass it before their production traffic is accepted. Normalised here to two names because
 * the authorities cannot agree on the coding and each regime translates it: Colombia writes `1` for
 * production and `2` for tests; **Ecuador writes them the other way round**, `1` for tests and `2`
 * for production. A single stored digit reused across regimes would be right in one country and
 * silently wrong in the next — a document filed against the wrong environment is not a filing.
 */
export enum FiscalEnvironment {
  /** Real documents with legal effect. */
  PRODUCTION = 'PRODUCTION',
  /** The authority's certification environment: the formal test set. No fiscal effect. */
  CERTIFICATION = 'CERTIFICATION',
  /**
   * The authority's PRE-certification environment, where it runs one apart from certification
   * (the DGII's TesteCF): integration, load and certificate-change tests, before applying and
   * whenever something changes. No fiscal effect. Offered only where the market declares it
   * (`MarketEInvoicing.environments`); the DGII forbids testing in production and mixing
   * environments (*Estándares de Comportamiento Esperado en la Integración*, «Ambientes FE»).
   */
  TEST = 'TEST',
}
export type FiscalEnvironmentValue = `${FiscalEnvironment}`;

/** How the company identifies itself to the authority's service. */
export const CREDENTIAL_SCHEMES = ['BEARER', 'BASIC'] as const;
export type CredentialScheme = (typeof CREDENTIAL_SCHEMES)[number];

/**
 * Where a delivery to the counterparty's own electronic service stands: a filed document to its
 * buyer (audit 2026-12-12, N-01), or the company's verdict on a received one to its issuer (QA-16).
 *
 * | Status | Meaning |
 * |---|---|
 * | `PENDING` | Due to be sent, now or at `nextAttemptAt` |
 * | `DELIVERED` | The counterparty's service acknowledged it as received |
 * | `NOT_RECEIVED` | The counterparty's service answered that it did not receive it, with a reason code where it gives one |
 * | `NOT_ELECTRONIC` | The counterparty is not in the authority's directory: a buyer gets the printed representation |
 * | `SKIPPED` | Nothing to deliver to in this environment (no directory, no buyer identifier) |
 * | `FAILED` | Every attempt failed; surfaced for a person to look at, and retryable on demand |
 */
export enum CounterpartyDeliveryStatus {
  PENDING = 'PENDING',
  DELIVERED = 'DELIVERED',
  NOT_RECEIVED = 'NOT_RECEIVED',
  NOT_ELECTRONIC = 'NOT_ELECTRONIC',
  SKIPPED = 'SKIPPED',
  FAILED = 'FAILED',
}
export type CounterpartyDeliveryStatusValue = `${CounterpartyDeliveryStatus}`;

/** For the whole company, or for some of its branches (DGII, Instructivo de Contingencia de FE). */
export enum FiscalContingencyScope {
  TOTAL = 'TOTAL',
  PARTIAL = 'PARTIAL',
}
export type FiscalContingencyScopeValue = `${FiscalContingencyScope}`;

/** Where the replacement of a pre-printed document stands. */
export const REPLACEMENT_STATES = ['PENDING', 'IN_PROCESS', 'ATTENTION', 'REPLACED'] as const;
export type ReplacementState = (typeof REPLACEMENT_STATES)[number];

/** Where a company records a pre-printed document of its own. */
export const PAPER_DOCUMENT_KINDS = ['INVOICE', 'POS_SALE', 'POS_RETURN', 'PURCHASE'] as const;
export type PaperDocumentKind = (typeof PAPER_DOCUMENT_KINDS)[number];

/** Why a stretch of numbers is unused. */
export const UNUSED_NUMBERS_ORIGINS = [
  'UNISSUED',
  'RELEASED',
  'RECOVERED',
] as const;
export type UnusedNumbersOrigin = (typeof UNUSED_NUMBERS_ORIGINS)[number];

/**
 * What the range's secret material is, when it carries any.
 *
 * Two of the seven regimes hand the taxpayer a secret along with the numbers:
 *
 * - **`AUTHORISED_FOLIOS`** — Chile. The SII's *Código de Autorización de Folios* is an XML that contains the
 *   authorised range **and an RSA private key**. Every DTE drawn from that range carries a `TED`
 *   sealed with that key, and the SII verifies the seal against the public key it issued with the
 *   range. Losing it means the folios cannot be used; leaking it means someone else can stamp
 *   documents in the taxpayer's name.
 * - **`TECHNICAL_KEY`** — Colombia. The *ClaveTécnica* is issued with the invoicing resolution
 *   and is an input to the CUFE. It is not a signing key, but it is a shared secret, and a CUFE
 *   computed with someone else's is a forgery.
 *
 * Both are stored encrypted, never in a plain column. That is not caution for its own sake: a
 * database dump with these in the clear lets the reader issue fiscal documents as the taxpayer.
 */
export enum FiscalRangeSecretKind {
  AUTHORISED_FOLIOS = 'AUTHORISED_FOLIOS',
  TECHNICAL_KEY = 'TECHNICAL_KEY',
}
export type FiscalRangeSecretKindValue = `${FiscalRangeSecretKind}`;

/** Whom a signing certificate names. */
export const CERTIFICATE_HOLDER_KINDS = ['company', 'person'] as const;
export type CertificateHolderKind = (typeof CERTIFICATE_HOLDER_KINDS)[number];

/**
 * What the product does in a market, per capability, stated in the product.
 *
 * Every capability of every market has a declared level — the market's own file states it next to
 * the capability it describes — so the signup disclosure, the settings page and the engines read
 * one statement that cannot drift from what the code does.
 *
 * - `implemented` — built, tested, and reachable in the product.
 * - `needs-credentials` — built and tested; the last step needs something only the taxpayer can
 *   supply: their certificate, their PAC contract, their homologation with the authority.
 * - `needs-configuration` — built; it cannot run until the tenant's own data says something only
 *   they can decide.
 * - `not-implemented` — not built. Said plainly rather than dressed as a preview.
 * - `not-applicable` — the market has no such obligation: a US sales invoice carries no fiscal
 *   stamp and no withholding. Saying «implemented» would claim work that does not exist; saying «not
 *   implemented» would suggest something is missing that the law does not ask for.
 */
export const COVERAGE_LEVELS = [
  'implemented',
  'needs-credentials',
  'needs-configuration',
  'not-implemented',
  'not-applicable',
] as const;
export type CoverageLevel = (typeof COVERAGE_LEVELS)[number];

/** Which side of the ledger a document type belongs to. */
export const FISCAL_DOCUMENT_SIDES = ['sales', 'purchase', 'either'] as const;
export type FiscalDocumentSide = (typeof FISCAL_DOCUMENT_SIDES)[number];

/** What is being sold, which several regimes distinguish. */
export const WITHHOLDING_SCOPES = ['SERVICES', 'GOODS', 'ANY'] as const;
export type WithholdingScope = (typeof WITHHOLDING_SCOPES)[number];

/** What a withholding is levied on. */
export const WITHHOLDING_KINDS = [
  'VAT',
  'INCOME',
] as const;
export type WithholdingKind = (typeof WITHHOLDING_KINDS)[number];

/** The level a rate is levied at. Their sum is what a buyer pays. */
export enum JurisdictionLevel {
  STATE = 'STATE',
  COUNTY = 'COUNTY',
  CITY = 'CITY',
  /** Transit authorities, stadium districts, special purpose districts. */
  SPECIAL = 'SPECIAL',
}
export type JurisdictionLevelValue = `${JurisdictionLevel}`;

/**
 * Which address decides the rate.
 *
 * Most US states are destination-sourced: the rate is the buyer's. A minority are origin-sourced
 * for intrastate sales, where it is the seller's. Getting this wrong does not produce an error —
 * it produces a return that is wrong by the difference between two towns, every month.
 */
export enum SourcingRule {
  DESTINATION = 'DESTINATION',
  ORIGIN = 'ORIGIN',
}
export type SourcingRuleValue = `${SourcingRule}`;

/** Whether a till may sign sales with no connection: it asked, it was allowed, or it no longer is. */
export enum SigningDeviceStatus {
  /** It asked; nobody has authorised it yet. */
  PENDING = 'PENDING',
  AUTHORIZED = 'AUTHORIZED',
  /** Withdrawn, for good: the same key is never authorised again. */
  REVOKED = 'REVOKED',
}
export type SigningDeviceStatusValue = `${SigningDeviceStatus}`;
