import { EntityManager } from 'typeorm';
import { BadRequestError } from '../../i18n/localized.exception';
import { Invoice, PaymentMethod } from '../../invoices/entities/invoice.entity';
import { LoadedCertificate } from '../services/certificate-vault.service';
import type { FiscalDocumentEventsPort } from './fiscal-document-events.port';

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
   */
  status: 'ACCEPTED' | 'ACCEPTED_WITH_OBSERVATIONS' | 'PENDING' | 'REJECTED' | 'NOT_CONFIGURED' | 'CONTINGENCY';
  /** The authority's tracking handle: trackId, CAE, número de autorización, protocolo. */
  trackingId?: string | null;
  /** The stamp the authority returned, where it returns one to keep. */
  authorization?: string | null;
  /** Every message the authority sent, verbatim. Never summarised: they are the audit evidence. */
  messages: string[];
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
   * it was issued on, and the market's code for why. A note of an invoice reads its original from
   * `invoice.originalInvoiceId` instead.
   */
  modifies?: { fiscalNumber: string; issuedOn: string; referenceCode: string; reason?: string };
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
   * What this regime does with a declaration ABOUT documents — a counterparty's verdict, a void of
   * authorised numbers — where it has one. Absent in a regime whose authority receives none, and
   * the door then says so instead of naming a country's service.
   */
  readonly documentEvents?: FiscalDocumentEventsPort;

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
   * A person says the credentials the authority refused were fixed outside the product (F-02): a
   * regime that remembers refusals (the DGII's, per certificate) forgets them, so the next attempt
   * asks the authority again.
   */
  credentialsFixed?(organizationId: string): Promise<void>;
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
  ) {
    super(messageKey, { detail: authorityMessages.join(' · ') });
  }
}

export class RegimeNotConfigured extends Error {
  constructor(
    readonly regime: string,
    readonly missing: string,
  ) {
    super(`${regime}: falta configurar ${missing}`);
  }
}
