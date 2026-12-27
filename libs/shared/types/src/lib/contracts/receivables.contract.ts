/** What an invoice, a receipt and a quote can be, and why one corrects another. */

/** What a sales document is: the invoice, or the note that corrects one. */
export enum InvoiceType {
  INVOICE = 'INVOICE',
  CREDIT_NOTE = 'CREDIT_NOTE',
  DEBIT_NOTE = 'DEBIT_NOTE',
}
export type InvoiceTypeValue = `${InvoiceType}`;

/** Where a sales document stands between its draft and its last receipt. */
export enum InvoiceStatus {
  /** Prepared but not issued. Carries NO fiscal number and is not posted to the ledger. */
  DRAFT = 'Draft',
  /** Issued: fiscal number assigned, posted, awaiting collection. */
  PENDING = 'Pending',
  PAID = 'Paid',
  PARTIALLY_PAID = 'Partially Paid',
  /** Annulled by a full credit note, or voided before issuance. */
  VOID = 'Void',
  /** The document itself is a credit note. */
  CREDIT_NOTE = 'Credit Note',
}
export type InvoiceStatusValue = `${InvoiceStatus}`;

/**
 * What the customer gives for what the document delivers.
 *
 * `GRATUITOUS` is a delivery free of charge — a sample, a gift — that the market's law still treats
 * as a transfer (`MarketDocuments.gratuitousTransfer`): the document states the goods' value and
 * the consumption tax owed on it, the company bears both, and nobody owes it anything. Not a sale
 * at price zero: a zero price states no value, and the tax the law charges on that value would be
 * left undeclared (audit 2026-12-13, F-07).
 */
export const INVOICE_CONSIDERATIONS = ['ONEROUS', 'GRATUITOUS'] as const;
export type InvoiceConsideration = (typeof INVOICE_CONSIDERATIONS)[number];

/**
 * Whether the authority holds a valid document for an invoice, as the list filters on it (QA-20).
 *
 * `NONE`: the authority rejected it, or never received it (`unreceivedCauseSql`), and it is still a
 * live document — not a draft, which has no number, nor annulled, which already left every book
 * the authority reads. `VALID`: every other one. The register shows the first as «Sin validez
 * fiscal» rather than by its stored status, so a filter on a stored status (Por cobrar, Pagada)
 * asks for `VALID` too and the rows it returns read what was asked for.
 */
export enum InvoiceFiscalValidity {
  NONE = 'none',
  VALID = 'valid',
}
export type InvoiceFiscalValidityValue = `${InvoiceFiscalValidity}`;

/**
 * Why a note modifies a document already issued, in the product's own terms.
 *
 * Every authority keeps its own catalogue for this — the DGII's `CodigoModificacion`, the SII's
 * código de referencia, SUNAT's catálogos 09 and 10, the DIAN's concepto de corrección — and no two
 * agree on the codes or on how finely they cut. The core stores the commercial fact, which is the
 * same everywhere; each market writes its authority's code for it (`MarketDocuments.adjustmentCodes`).
 * The invoice used to store the Dominican code itself, so a Chilean note carried a DGII number.
 *
 * A reason belongs to the kind of note it explains: a credit note reduces or reverses what was
 * invoiced, a debit note adds to it. `OTHER` carries both, with the words the issuer wrote.
 */
export const CREDIT_NOTE_REASONS = ['ANNULMENT', 'GOODS_RETURN', 'PRICE_REDUCTION', 'DETAIL_CORRECTION', 'OTHER'] as const;
export type CreditNoteReason = (typeof CREDIT_NOTE_REASONS)[number];

/** Why a debit note adds to the document it modifies. */
export const DEBIT_NOTE_REASONS = ['LATE_PAYMENT_INTEREST', 'ADDITIONAL_CHARGES', 'PRICE_INCREASE', 'PENALTY', 'OTHER'] as const;
export type DebitNoteReason = (typeof DEBIT_NOTE_REASONS)[number];

/** Signed and transmitted to the authority, or numbered from an authorised range and printed. */
export const EMISSION_KINDS = ['ELECTRONIC', 'TRADITIONAL'] as const;
export type EmissionKind = (typeof EMISSION_KINDS)[number];

/**
 * Which comprobantes a company issues where its market has two kinds — in the Dominican Republic,
 * traditional NCF (serie B) and electronic e-CF (serie E). See
 * `OrganizationSettings.fiscalEmissionMode`; invoicing reads it through this contract.
 */
export const FISCAL_EMISSION_MODES = ['BOTH', 'ELECTRONIC', 'TRADITIONAL'] as const;
export type FiscalEmissionMode = (typeof FISCAL_EMISSION_MODES)[number];

/** How a message to a customer sounds. */
export const MESSAGE_TONES = ['cordial', 'formal', 'firm'] as const;
export type MessageTone = (typeof MESSAGE_TONES)[number];

/** Where a quote stands between its draft and the invoice it became. */
export enum QuoteStatus {
  DRAFT = 'DRAFT',
  SENT = 'SENT',
  ACCEPTED = 'ACCEPTED',
  REJECTED = 'REJECTED',
  INVOICED = 'INVOICED',
  /** Withdrawn before the customer answered. Kept, numbered, never deleted. */
  CANCELLED = 'CANCELLED',
}
export type QuoteStatusValue = `${QuoteStatus}`;

/** Whether a customer's receipt counts or was voided. */
export enum CustomerPaymentStatus {
  POSTED = 'POSTED',
  /** Reversed — a bounced cheque, a returned transfer, a receipt issued in error. */
  VOID = 'VOID',
}
export type CustomerPaymentStatusValue = `${CustomerPaymentStatus}`;

/** Where the company stands with a customer. */
export enum CustomerStatus {
  LEAD = 'LEAD',
  ACTIVE = 'ACTIVE',
  INACTIVE = 'INACTIVE',
  ON_HOLD = 'ON_HOLD',
}
export type CustomerStatusValue = `${CustomerStatus}`;

/**
 * A party's fiscal classification — the fact that decides whether a buyer withholds and at what
 * rate. Assigned by the tax authority, not inferred by the product: a company is a designated
 * withholding agent because it appears on the authority's list, and nothing on the customer record
 * can establish that. Recorded on customers, suppliers and the tenant's own settings.
 */
export enum TaxpayerType {
  /** A company, ordinary regime. */
  COMPANY = 'COMPANY',
  /** A natural person, not registered as a business. */
  INDIVIDUAL = 'INDIVIDUAL',
  /**
   * A taxpayer the authority has designated a withholding agent. The designation is published; it is
   * not derived from size.
   */
  WITHHOLDING_AGENT = 'WITHHOLDING_AGENT',
  /** The State and its dependencies, which withhold on their own account. */
  GOVERNMENT = 'GOVERNMENT',
  /** A party outside the country. Exports are generally zero-rated and nothing is withheld here. */
  FOREIGN = 'FOREIGN',
}
export type TaxpayerTypeValue = `${TaxpayerType}`;

/**
 * Who to chase first, and how. Pure: the service gathers the facts, this ranks them, so the
 * ranking can be read and tested as the rules it is.
 *
 * ## The score
 *
 *     priority = balance × (1 − p₃₀) × age weight × history factor
 *
 * - **balance** in the base currency: a large debt matters more than a small one.
 * - **p₃₀**, the chance it is collected within 30 days without anyone doing anything, from the
 *   cash-flow projection (how this customer actually pays). An invoice that will most likely arrive
 *   this week on its own is not where an hour of collections goes. With no projection, p₃₀ is a
 *   plain estimate from how overdue the invoice is.
 * - **age weight**: 1 at the due date, rising to 3 at 180 days overdue. Money gets harder to
 *   collect the longer it waits.
 * - **history**: each promise broken multiplies by 1.5; a promise still in date by 0.3 (someone
 *   said when they would pay, and that day has not come); a contact in the last three days by 0.5
 *   (chasing again tomorrow is noise, not collections).
 *
 * ## The suggested action
 *
 * A broken promise or more than 60 days overdue: call. 31–60: a firm reminder. 1–30: a reminder.
 * Not yet due but unlikely to arrive in a week: a courteous heads-up. A promise in date, or a
 * contact in the last three days: wait.
 */
export const COLLECTION_ACTIONS = [
  'call',
  'firm_reminder',
  'reminder',
  'courtesy_reminder',
  'await_promise',
  'wait',
  'none',
] as const;
export type CollectionAction = (typeof COLLECTION_ACTIONS)[number];

/** Why a customer is on the list of whom to collect from, and why there. */
export const COLLECTION_REASONS = [
  'large_balance',
  'unlikely_soon',
  'doubtful',
  'long_overdue',
  'broken_promise',
  'promise_in_date',
  'recently_contacted',
  'due_soon',
] as const;
export type CollectionReason = (typeof COLLECTION_REASONS)[number];

/** Where how likely it is to be collected comes from: the AI's projection, or the age of the debt. */
export const LIKELIHOOD_SOURCES = ['projection', 'age'] as const;
export type LikelihoodSource = (typeof LIKELIHOOD_SOURCES)[number];

/** What a call achieved. A promise is recorded as its own activity, with its date. */
export const CALL_OUTCOMES = ['reached', 'no_answer', 'promised', 'disputed', 'wrong_contact', 'paid_already'] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];

/** What was done to collect a debt, or what the customer said about it. */
export const COLLECTION_ACTIVITY_KINDS = ['REMINDER', 'CALL', 'PROMISE', 'NOTE'] as const;
export type CollectionActivityKind = (typeof COLLECTION_ACTIVITY_KINDS)[number];

/** The ones a person writes down. A reminder is sent, or drafted, and writes itself. */
export const LOGGED_ACTIVITY_KINDS = ['CALL', 'PROMISE', 'NOTE'] as const satisfies readonly CollectionActivityKind[];
export type LoggedActivityKind = (typeof LOGGED_ACTIVITY_KINDS)[number];

/** Whether a collection activity is still being written, happened, or was withdrawn. */
export const COLLECTION_ACTIVITY_STATUSES = ['DRAFT', 'DONE', 'CANCELLED'] as const;
export type CollectionActivityStatus = (typeof COLLECTION_ACTIVITY_STATUSES)[number];
