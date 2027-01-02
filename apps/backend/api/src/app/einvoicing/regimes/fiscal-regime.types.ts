import { FiscalDelivery } from '../entities/fiscal-submission-attempt.entity';
import type { FiscalNotice } from '../entities/fiscal-submission.entity';
import { EntityManager } from 'typeorm';
import { BadRequestError } from '../../i18n/localized.exception';
import { citedAuthorityMessages } from '../../markets';
import { Invoice, PaymentMethod } from '../../invoices/entities/invoice.entity';
import { LoadedCertificate } from '../services/certificate-vault.service';
import type { NumberRangeVoidsPort, ReceivedAnswersPort } from './fiscal-document-events.port';
import type { OfflineIssuingPort } from './offline-issuing.port';

/**
 * One country's electronic invoicing regime, from the document to the authority's verdict.
 *
 * ## Why a second interface beside `FiscalAdapter`
 *
 * `FiscalAdapter` answers one question — what fiscal number does this document get — and the audit
 * found the interface adequate for it. It says nothing about the rest of the regime: building the
 * document in the authority's schema, sealing it with the taxpayer's certificate, transmitting it,
 * and reconciling the verdict that comes back hours later. The Dominican implementation does all
 * four, spread across `ecf-xml-builder`, `ecf-signer`, `dgii-transport` and `ecf-reconciler`, with
 * no shape naming what they collectively are. Six more regimes each reimplementing that shape
 * differently is how a module becomes unmaintainable.
 *
 * ## The honest boundary, stated once
 *
 * Every step this product controls is implemented and tested: the document, the seal, the shape of
 * the request. The last step — the exchange with the authority or its authorised agent — needs the
 * taxpayer's own certificate and, in several markets, a commercial contract and a homologation
 * process. Those are configured per tenant, and the transport calls the real endpoint when they
 * are present. No step is simulated, and no response is fabricated: a regime with no credentials
 * configured refuses to transmit and says so, which is what `GenericFiscalAdapter` has always done
 * for a market with no regime at all.
 */

/** A document built and sealed, ready to transmit. */
export interface SealedFiscalDocument {
  /** The serialised document, in whatever the regime's schema is. */
  payload: string;
  /** `application/xml`, `application/json` — what the transport must declare. */
  contentType: string;
  /**
   * The regime's own identifier for the document, computed at build time.
   *
   * The CUFE in Colombia, the clave de acceso in Ecuador, the chave de acesso in Brazil: a hash or
   * a check-digited string derived from the document's own fields, which the authority recomputes
   * and compares. Null in a regime that assigns the identifier itself on acceptance.
   *
   * A regime that derives it from the SEAL rather than from the document fills it in `seal`: the
   * Dominican código de seguridad is the first characters of the signature's own digest.
   */
  documentKey: string | null;
  /**
   * Where the authority's portal verifies this document, as printed on it — the Dominican QR of
   * the representación impresa, the NFC-e QR, the SRI's «consulta por clave de acceso». Absent in a
   * regime that prints no such link.
   */
  verificationUrl?: string | null;
  /**
   * When the document was signed, as the sealed document states it and as it must be printed: the
   * Dominican `FechaHoraFirma`. Filled in `seal`; absent in a regime that prints no signing time.
   */
  signedAt?: string | null;
  /**
   * The number the AUTHORITY settles when the document is transmitted, where its regime assigns it
   * then rather than from a range the taxpayer draws (`AUTHORITY_ON_TRANSMISSION`).
   *
   * AFIP is the case: the taxpayer asks for the next number of a punto de venta and AFIP authorises
   * that number together with the CAE, so the document HAS no number until the exchange succeeds.
   * The regime reports it here and the outbox records it on acceptance, which is what makes the
   * number available to the printed document and to the notes that later refer to it — without it,
   * the product never learns which number the authority authorised for its own document.
   */
  assignedNumber?: AuthorityAssignedNumber | null;
}

/** A number the authority itself assigned, in the three forms everything downstream needs. */
export interface AuthorityAssignedNumber {
  /** As a person reads it on the document: AFIP's `0004-00000123`. */
  fiscalNumber: string;
  /** The consecutive the authority counts, bare. */
  sequence: number;
  /** The series it belongs to: AFIP's punto de venta, an establishment's point. */
  series: string;
}

/** What the authority answered, or what stopped us asking. */
export interface FiscalTransmissionResult {
  /**
   * How the submission ended.
   *
   * `NOT_CONFIGURED` is not a failure of the document: it means the tenant has not supplied the
   * certificate or the endpoint credentials this regime needs. The document is valid and stored;
   * it simply has not been sent. Distinguishing it from `REJECTED` matters because one is fixed in
   * settings and the other by correcting the invoice.
   *
   * `ACCEPTED_WITH_OBSERVATIONS` is the authority's own third verdict where it has one — «Aceptado
   * Condicional» at the DGII, an accepted CDR carrying observations at SUNAT. The document stands;
   * the observations are the taxpayer's to read, and flattening them into `ACCEPTED` loses them.
   *
   * `CONTINGENCY` is the document issued while the authority could not be reached. The sale
   * happened and the number is spent, so it is owed to the authority and retried — never confused
   * with a document nobody tried to send (`PENDING`) or one we failed to build (`ERROR`).
   *
   * `UNKNOWN` is a document that may be at the authority and whose fate could not be established
   * (audit 2026-12-13, H-02): the send timed out after the request left, the connection dropped
   * while the answer was on its way, the authority answered «duplicate», or the authority could not
   * be asked what it holds. It is never a rejection, and never resent blind.
   */
  status: 'ACCEPTED' | 'ACCEPTED_WITH_OBSERVATIONS' | 'PENDING' | 'REJECTED' | 'NOT_CONFIGURED' | 'CONTINGENCY' | 'UNKNOWN';
  /**
   * Whether the document reached the authority in THIS exchange, as far as the regime can tell. The
   * outbox writes it on the attempt (`fiscal_submission_attempts.delivery`); absent, it is inferred
   * from the status (an answer is a delivery, a contingency is not, an unknown is unknown).
   */
  delivery?: FiscalDelivery;
  /** The HTTP status of the decisive exchange, where there was one. */
  httpStatus?: number | null;
  /**
   * What the regime based its decision on — the lookups it made and what they answered — kept on the
   * attempt as evidence. Never a credential, a token or the document itself.
   */
  evidence?: Record<string, unknown>;
  /**
   * The outcome cannot be resolved automatically: a person must look at it (an `UNKNOWN` where the
   * authority offers nothing to ask). The outbox marks it for review and stops retrying it.
   */
  requiresReview?: boolean;
  /** The authority's tracking handle: trackId, CAE, número de autorización, protocolo. */
  trackingId?: string | null;
  /** The stamp the authority returned, where it returns one to keep. */
  authorization?: string | null;
  /**
   * What the AUTHORITY said in this exchange, verbatim, and nothing else (QA-25). Never summarised:
   * they are the audit evidence. Empty where it said nothing or was not reached — what the regime
   * itself has to say goes in `notice`, which a screen labels as this application's, not the
   * authority's.
   */
  messages: string[];
  /**
   * The authority's own code beside each of its messages, by the message's text, where its answer
   * carried one (the DGII's `mensajes[].codigo`). Kept as it came: the authorities that send codes
   * do not all publish what they mean, so a screen shows the code beside the words, never instead.
   */
  messageCodes?: Record<string, string>;
  /**
   * The regime's own word on the outcome, where it has one: the authority could not be reached, a
   * lookup failed, the document was found already filed and adopted, communication is switched off
   * in this environment. A catalogue key and its data; never prose, and never the authority's words.
   */
  notice?: FiscalNotice | null;
  /**
   * Whether the authority counts the document's number as spent, where it says (the DGII's
   * `secuenciaUtilizada`). False on a rejection: the number may carry the corrected document.
   * Absent or null: the authority did not say, and the number is treated as spent.
   */
  sequenceConsumed?: boolean | null;
  /** The raw response, stored so a rejection can be diagnosed without re-sending. */
  raw?: unknown;
  /**
   * The authority refused the company's CREDENTIALS, not the document (with `NOT_CONFIGURED`): a
   * certificate not delegated for the taxpayer, a taxpayer not authorised as an electronic issuer.
   * The outbox then suspends the exchange for the company and environment instead of
   * authenticating again for every document (audit 2026-12-13, F-02).
   */
  credentialsRefused?: boolean;
}

/** What the outbox stored of a sealed document (`sealed_at` set), to send it again as it was sealed. */
export interface StoredSeal {
  payload: string;
  documentKey: string | null;
  verificationUrl: string | null;
  signedAt: string | null;
}

export interface FiscalRegimeContext {
  invoice: Invoice;
  organizationId: string;
  manager: EntityManager;
  /**
   * Which attempt this is, counting from 1.
   *
   * A regime that can ask the authority whether it already holds the document does so from the
   * second attempt onwards: a retry after a dropped connection must not transmit a second time
   * what the authority already accepted, which is how one sale ends with two fiscal documents.
   */
  attempt: number;
  /**
   * The authority's handles of earlier attempts it rejected, when the document went to it again
   * after a rejection (audit 2026-12-12, N-02). A regime that adopts a handle the authority already
   * holds for the number must never adopt one of these: under a number the authority did not
   * consume, the rejected attempt is still on its list, and adopting it would record the corrected
   * document as rejected without ever sending it.
   */
  rejectedTrackingIds?: readonly string[];
  /**
   * What is known of the earlier transmissions of this document (audit 2026-12-13, H-02), from the
   * outbox's ledger of attempts:
   *
   * - `NONE`: none was ever started;
   * - `NOT_DELIVERED`: every one certainly failed to reach the authority — sending cannot duplicate;
   * - `POSSIBLY_DELIVERED`: at least one may have reached it (an answer, a timeout after the request
   *   left, an attempt left open by a process that died). A regime that can ask the authority what
   *   it holds must ask before sending; one that cannot must not send unless a person authorized it.
   *
   * Absent (a regime called outside the outbox), it is derived from `attempt` as before: any attempt
   * after the first is treated as possibly delivered.
   */
  priorDelivery?: 'NONE' | 'NOT_DELIVERED' | 'POSSIBLY_DELIVERED';
  /**
   * A person explicitly authorized sending this document again although its fate could not be
   * established (`fiscal_submissions.retransmission_authorized_*`). Only then may a regime that
   * cannot ask the authority resend a possibly delivered document.
   */
  retransmissionAuthorized?: boolean;
  /**
   * How the document was settled, by method, where it was more than one: a till sale paid partly
   * in cash and partly by card. Absent, the invoice's single payment method settles its total.
   */
  settlement?: ReadonlyArray<{ method: PaymentMethod; amount: number }>;
  /**
   * The pre-printed document this electronic one replaces, issued while a declared contingency
   * kept the company from issuing electronically (DO: Decreto 587-24, art. 41). The invoice in the
   * context then carries the REPLACING document's number and type; this names the one it replaces,
   * the date it was issued on, and the market's reference code for a replacement. A replacement is
   * sent to the authority only, never to the buyer.
   */
  replaces?: { fiscalNumber: string; issuedOn: string; referenceCode: string };
  /**
   * The document a note modifies, when it is not an invoice of this product: a till sale, which a
   * return's credit note cites (DO: the E32 an E34 credits). Named with its fiscal number, the date
   * it was issued on, its total in the company's currency, and the market's code for why. A note of
   * an invoice reads its original from `invoice.originalInvoiceId` instead.
   */
  modifies?: { fiscalNumber: string; issuedOn: string; total: number; referenceCode: string; reason?: string };
  /**
   * The document as the outbox stored it when it was sealed: what the authority received. Given to
   * `checkStatus`, for a regime whose status question names the document by its data and not by a
   * handle alone — the SII's `QueryEstDte` asks by type, folio, date, total and buyer, and answers
   * whether they match what it holds, so they are read from the DTE sent, never rebuilt from the
   * invoice (F-48). Absent where the outbox holds no stored seal.
   */
  sealed?: SealedFiscalDocument;
}

/**
 * The four steps every regime performs, in order.
 *
 * Split rather than folded into one `submit()` because they fail differently and are diagnosed
 * differently: a build failure is a document the tenant must correct, a seal failure is a
 * certificate problem, a transmit failure is usually the authority being down, and a status check
 * is something a scheduler repeats for hours afterwards.
 */
/** A supplier's document to ask the authority about (H-04). */
export interface ReceivedDocumentQuery {
  issuerTaxId: string;
  documentNumber: string;
  buyerTaxId?: string | null;
  /** The document as received, signature included: some authorities ask for a code derived from it. */
  payload: string;
}

/** What the authority answered about it. */
export interface ReceivedDocumentVerdict {
  status: 'ACCEPTED' | 'CONDITIONAL' | 'REJECTED' | 'NOT_FOUND';
  /** The total the authority holds for it, when it says: a document altered after acceptance differs. */
  total: number | null;
  raw: unknown;
}

export interface FiscalRegimeAdapter {
  /** ISO 3166-1 alpha-2 of the market this implements. */
  readonly countryCode: string;
  /** The regime's own name, as the authority calls it: `DGII e-CF`, `CFDI 4.0`, `NFe 4.0`. */
  readonly regime: string;

  /** The document in the authority's schema, with its computed key. Unsigned. */
  build(context: FiscalRegimeContext): Promise<SealedFiscalDocument>;

  /**
   * Whether the document, as it is about to be issued, is one this regime will build: its rules and
   * its schema, checked inside the transaction that numbers it, with nothing signed or sent
   * (QA-05). Throws `FiscalDocumentRefusedError` for a document it refuses, so the issue is undone
   * before its number is spent. A regime that implements it promises that its `build` depends on
   * nothing the document does not already hold at issuance.
   */
  assertIssuable?(context: FiscalRegimeContext): Promise<void>;

  /**
   * The taxpayer's active certificate for this regime, decrypted for the length of one signature.
   *
   * Part of the interface rather than each adapter's private business because `seal` takes the
   * certificate as an argument, so whoever orchestrates the four steps has to obtain it — and the
   * only thing that knows which stored certificate belongs to this regime is the regime. Throws
   * `RegimeNotConfigured` when the tenant has not uploaded one, which is a settings problem and
   * not a defective document.
   */
  loadCertificate(context: FiscalRegimeContext): Promise<LoadedCertificate>;

  /**
   * Declaring authorised numbers that will never be used, and answering a document a counterparty
   * issued, where the regime has them. Absent in a regime whose authority receives neither, and the
   * door then says so instead of naming a country's service.
   */
  readonly rangeVoids?: NumberRangeVoidsPort;
  readonly receivedAnswers?: ReceivedAnswersPort;

  /**
   * Issuing documents at a till that cannot reach the server, where the authority allows it and the
   * seal needs nobody else (R-05). Absent, a till without the server hands pre-printed documents.
   */
  readonly offlineIssuing?: OfflineIssuingPort;

  /**
   * Whether a document a SUPPLIER issued to the company is valid before the authority. Optional: a
   * regime whose authority offers no such query has nothing to answer, and the caller says so.
   */
  verifyReceived?(organizationId: string, manager: EntityManager, query: ReceivedDocumentQuery): Promise<ReceivedDocumentVerdict>;

  /**
   * Whether the authority reports its services up right now: `false` when it says they are down,
   * `null` when it was not asked or did not say. Optional: the outbox waits instead of spending
   * retries on an authority that announced it is unavailable, and carries on when it is unknown.
   */
  authorityAvailable?(organizationId: string): Promise<boolean | null>;

  /**
   * The same document, sealed with the taxpayer's certificate.
   *
   * It takes the context, and may answer asynchronously, because sealing is where a regime learns
   * things that depend on the signature itself: the Dominican código de seguridad is derived from
   * it, and the QR printed on the document quotes both that code and the tenant's own timbre
   * endpoint. A regime whose seal needs neither simply ignores them.
   */
  seal(
    document: SealedFiscalDocument,
    certificate: LoadedCertificate,
    context: FiscalRegimeContext,
  ): SealedFiscalDocument | Promise<SealedFiscalDocument>;

  /**
   * Send it. Returns `NOT_CONFIGURED` rather than throwing when the tenant has not supplied
   * credentials, because that is a settings problem and not a defective document.
   */
  transmit(
    document: SealedFiscalDocument,
    context: FiscalRegimeContext,
  ): Promise<FiscalTransmissionResult>;

  /** Ask again about a document already sent. Regimes that answer synchronously return it as-is. */
  checkStatus(
    trackingId: string,
    context: FiscalRegimeContext,
  ): Promise<FiscalTransmissionResult>;

  /**
   * Whether this tenant can actually transmit — asked BEFORE a document is issued, because a
   * number spent on a document the authority never receives cannot be unspent.
   *
   * Optional, and what it means differs by regime: most need an endpoint and a credential the
   * tenant configures (`TransmissionConfigService`), which is what the caller falls back to. The
   * DGII publishes its own endpoints and authenticates with the taxpayer's certificate, so its
   * channel IS that certificate and asking for a configured endpoint would block every Dominican
   * e-CF.
   */
  isTransmissionConfigured?(context: Pick<FiscalRegimeContext, 'organizationId' | 'manager'>): Promise<boolean>;

  /**
   * The document sealed on an earlier attempt, ready to send again exactly as it was sealed (audit
   * 2026-12-13, F-10). A regime implements it when its seal is the final document — the Dominican
   * e-CF, whose security code and signing time are printed for the buyer the moment it is sealed —
   * so a retry sends what the buyer holds instead of sealing a different document. A regime whose
   * request depends on the exchange itself (AFIP's next number) leaves it out and seals each
   * attempt. Called only for a payload the outbox recorded as sealed (`sealed_at`).
   */
  restoreSealed?(stored: StoredSeal): SealedFiscalDocument;

  /**
   * Whether `handle` has the shape of the identifier this authority gives a submission — checked
   * before a person's hand-recorded handle is stored (audit 2026-12-13, H-02). A regime that does
   * not say accepts any non-empty handle; the authority is asked about it at once either way.
   */
  isAuthorityHandle?(handle: string): boolean;

  /**
   * The regime reconciles before it resends (audit 2026-12-13, H-02): handed a context whose
   * `priorDelivery` is `POSSIBLY_DELIVERED`, it asks the authority what it holds, adopts what it
   * finds, transmits only on a conclusive «nothing», and answers `UNKNOWN` otherwise. The outbox
   * relies on it: for a regime that does not, a possibly delivered document is resent as before,
   * which is safe only where the authority deduplicates by itself.
   */
  readonly reconcilesBeforeResend?: boolean;

  /**
   * The longest a `transmit` can take — every request it makes, at its timeout. The outbox holds the
   * claim at least this long past the moment the request may leave, so no other worker can claim the
   * document while an exchange is in flight.
   */
  maxExchangeMs?(): number;

  /**
   * The authority environment this process will actually talk to for the company — which may differ
   * from the company's setting where the process pins one (development, a simulator). The outbox
   * records this one on the document (audit 2026-12-13, T-02).
   */
  effectiveEnvironment?(organizationId: string): Promise<string>;

  /**
   * A person says the credentials the authority refused were fixed outside the product (F-02): a
   * regime that remembers refusals (the DGII's, per certificate) forgets them, so the next attempt
   * asks the authority again.
   */
  credentialsFixed?(organizationId: string): Promise<void>;
}

/** One reason a regime's rules or schema refuse a document, by the regime's own field name. */
export interface FiscalDocumentIssue {
  /** The element as the authority's format names it (`RNCComprador`): an identifier, not prose. */
  field: string;
  messageKey: string;
  /** Interpolation values. Data — an amount, a code, a line number — never prose. */
  params?: Record<string, unknown>;
}

/**
 * The document, as it stands, is refused by its regime's own rules or schema, before anything is
 * signed or sent (QA-05). A fault in the document's data: no retry changes it, only a correction
 * or an annulment does. The outbox therefore stops at it instead of retrying, and issuance refuses
 * it before its number is drawn for good.
 */
export class FiscalDocumentRefusedError extends Error {
  constructor(
    readonly issues: readonly FiscalDocumentIssue[],
    message = `document refused before transmission: ${issues.map((issue) => `${issue.field} (${issue.messageKey})`).join('; ')}`,
  ) {
    super(message);
    this.name = 'FiscalDocumentRefusedError';
  }
}

/**
 * The authority publishes no such service in the environment the company works in (R-21): the DGII
 * withdrew «Consulta de estado e-CF» and «Anulación de rangos» from its certification environment
 * (*Descripción Técnica Servicios DGII*, bitácora of 28-12-2020). An answer about the environment,
 * not a failure: nothing was sent, no retry changes it, and asking an address the authority does
 * not publish only ever answered 404. `messageKey` is the regime's own, worded for the reader.
 */
export class AuthorityServiceNotOfferedError extends Error {
  constructor(
    readonly messageKey: string,
    readonly environment: string,
  ) {
    super(`${messageKey}: not offered in the ${environment} environment`);
    this.name = 'AuthorityServiceNotOfferedError';
  }

  get params(): Record<string, unknown> {
    return { environment: this.environment };
  }
}

/** Thrown by a regime when the tenant has not configured what it needs. Never a 500. */
/**
 * The authority refused the company's CREDENTIALS, not a document: a certificate not delegated for
 * the taxpayer, not valid for it, a taxpayer not authorised as an electronic issuer (audit
 * 2026-12-13, F-02). Nothing about a document fixes it and retrying will not either, so the outbox
 * suspends the exchange for the company and environment instead of authenticating again for every
 * document. Each regime throws its own subclass, with the authority's words verbatim.
 */
export abstract class FiscalCredentialsRefusedError extends BadRequestError {
  protected constructor(
    messageKey: string,
    /** What the authority said, verbatim, as the outbox records it. */
    readonly authorityMessages: readonly string[],
    /** The market whose authority said it, so its words are cited in the reader's language. */
    readonly countryCode: string,
  ) {
    // Cited, not joined into one string: each message is worded in the reader's language where the
    // market's catalogue knows it, and quoted as the authority wrote it where it does not.
    super(messageKey, { detail: citedAuthorityMessages(countryCode, authorityMessages) });
  }
}

/**
 * The regime lacks something of the company's to build or send the document. `missing` is the
 * catalogue key naming what (`einvoicing.missing.*`), so the notice the outbox keeps is worded in the
 * reader's language (QA-25); the error's own message is for the logs.
 */
export class RegimeNotConfigured extends Error {
  readonly messageKey = 'einvoicing.regime_not_configured';
  constructor(
    readonly regime: string,
    readonly missing: string,
    readonly missingParams: Record<string, unknown> = {},
  ) {
    super(`${regime}: not configured (${missing})`);
  }

  /** The notice the outbox keeps: what is missing, as a cited message the reader's language words. */
  get notice(): FiscalNotice {
    return { messageKey: this.messageKey, params: { regime: this.regime, missing: { messageKey: this.missing, params: this.missingParams } } };
  }
}
