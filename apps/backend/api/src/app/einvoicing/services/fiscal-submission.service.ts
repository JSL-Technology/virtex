import { fiscalQrDataUri } from '@virtex/shared/fiscal-qr';
import { Injectable, Logger } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { attemptsOfDocument, FiscalNotice, FiscalSubmission, FiscalSubmissionStatus, noticeAfter, receivedByAuthority } from '../entities/fiscal-submission.entity';
import { Invoice, InvoiceType } from '../../invoices/entities/invoice.entity';
import { FiscalRegimeRegistry } from '../regimes/fiscal-regime.registry';
import {
  AuthorityAssignedNumber,
  FiscalRegimeAdapter,
  FiscalRegimeContext,
  FiscalTransmissionResult,
  RegimeNotConfigured,
  SealedFiscalDocument,
  FiscalCredentialsRefusedError,
  FiscalDocumentRefusedError,
} from '../regimes/fiscal-regime.types';
import { NotFoundError, ConflictError, BadRequestError, InternalServerError, UnprocessableEntityError, isLocalizedError } from '../../i18n/localized.exception';
import { HttpException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { FiscalAttemptKind, FiscalDelivery, FiscalSubmissionAttempt } from '../entities/fiscal-submission-attempt.entity';
import { FiscalSubmissionTransition } from '../entities/fiscal-submission-transition.entity';
import { I18nService } from '../../i18n/i18n.service';
import { currentLanguage } from '../../i18n/request-locale';
import { TransmissionConfigService } from './transmission-config.service';
import { PosSale } from '../../pos/entities/pos-sale.entity';
import { posReturnAsInvoice, posSaleAsInvoice, settlementOf } from '../../pos/pos-sale-fiscal-document';
import { PosSaleReturn } from '../../pos/entities/pos-sale-return.entity';
import { fiscalDate, organizationTimeZone } from '../../shared/fiscal-clock';
import { AuthorityMessageView, adjustmentCodeFor, authorityMessagesOf, citedAuthorityMessages, fiscalAuthorityOf, knownMarket } from '../../markets';
import { AuthorityConductService } from './authority-conduct.service';
import { FiscalEnvironment } from '../entities/fiscal-regime-settings.entity';
import { IssuerStanding, IssuerStandingPort } from '../../contracts/taxpayer-registry/taxpayer-registry.contract';
import { AUTHORITY_VERDICTS, OwedBacklog, PROBE_PATIENCE_MINUTES, QueuePosition } from './contingency-recovery';
import { SelfIssuedPurchaseRegistry, VENDOR_BILL_PURCHASES } from '../../contracts/fiscal-records/self-issued-purchase.contract';
import { purchaseAsInvoice } from '../self-issued-purchase-document';

/** How long a claimed submission is reserved for the worker that claimed it. */
const LEASE_MINUTES = 5;
/** A tenant that has not configured its regime is retried hourly, and at once when it saves settings. */
const NOT_CONFIGURED_RETRY_MINUTES = 60;
/** The base interval of the contingency retries (see `contingencyRetryMinutes`). */
const POLL_MINUTES = 10;
/**
 * How often a note waiting for the document it modifies looks again (QA-03). A verdict on that
 * document makes it due at once (`releaseNotesAwaiting`): this is the fallback.
 */
const MODIFIED_DOCUMENT_WAIT_MINUTES = 15;
/** The key a note waiting for the document it modifies carries as its last error. */
export const NOTE_AWAITS_MODIFIED_DOCUMENT = 'einvoicing.note_awaits_modified_document';
/** A document sealed and waiting behind others issued before it and owed from an outage (R-09). */
export const WAITS_FOR_EARLIER = 'einvoicing.submission_waits_for_earlier';
/**
 * The key a document its regime refused to build carries as its last error (QA-05): stopped, and
 * waiting for a person to correct or withdraw it, never retried on its own.
 */
export const DOCUMENT_REFUSED = 'einvoicing.document_refused_by_regime_rules';
/** The refusal of an issue whose document its regime would not build: nothing was issued. */
export const DOCUMENT_REFUSED_BEFORE_ISSUE = 'einvoicing.document_refused_before_numbering';

// What this application says of a document, as its notice (QA-25): keys, never prose.
/** The authority could not be reached; the document is owed and retried. */
const AUTHORITY_UNREACHABLE = 'einvoicing.transport.authority_unreachable';
/** The exchange with the authority is suspended for the company's credentials (F-02). */
const EXCHANGE_SUSPENDED = 'einvoicing.authority_exchange_suspended';
/** The authority does not list the company as an active taxpayer: its documents wait (ADR-0034). */
const ISSUER_NOT_ACTIVE = 'einvoicing.issuer_not_active';
/** An exchange broke off midway: the authority may hold the document, and is asked before any resend. */
const EXCHANGE_INTERRUPTED = 'einvoicing.submission_exchange_interrupted';
/** The authority gave no verdict within the budget of status queries (F-03). */
const VERDICT_OVERDUE = 'einvoicing.submission_verdict_overdue';
/** The document's fate has been unknown for a day (H-02). */
const OUTCOME_UNKNOWN_OVERDUE = 'einvoicing.submission_outcome_unknown_overdue';
/** A step on our side failed for a reason no catalogue key names. */
const STEP_FAILED = 'einvoicing.submission_step_failed';
/** The company's market has no regime this product can transmit to. */
const NO_REGIME_FOR_COUNTRY = 'einvoicing.no_regime_for_country';

/** Which document a submission carries, and of which market. */
type DocumentRef = Pick<FiscalSubmission, 'organizationId' | 'countryCode'> &
  Partial<Pick<FiscalSubmission, 'invoiceId' | 'posSaleId' | 'posSaleReturnId' | 'vendorBillId' | 'documentType' | 'replacesFiscalNumber'>>;
/**
 * Asking the authority for a verdict it has not given (audit 2026-12-13, F-03).
 *
 * The DGII's «Estándares de Comportamiento Esperado en la Integración» (consultas de estado) ask
 * for progressive backoff and an explicit stop — by definitive status, by a maximum number of
 * queries, or by total time — and, when a document stays without a verdict, a mark for manual
 * review and no further automatic queries. The interval doubles from two minutes up to four hours;
 * after `MAX_STATUS_POLLS` queries, or `STATUS_POLL_BUDGET_MS` since it was sent, the document is
 * marked for review and asked about again only when a person says so.
 */
const FIRST_STATUS_POLL_MINUTES = 2;
const MAX_STATUS_POLL_MINUTES = 4 * 60;
export const MAX_STATUS_POLLS = 20;
export const STATUS_POLL_BUDGET_MS = 72 * 60 * 60 * 1000;
/**
 * Failures on our side are retried with backoff; after this many attempts the document is marked for
 * review and retried only when a person asks (the standards: «si el error transitorio persiste tras
 * agotar los reintentos: suspender y escalar a revisión manual»). A contingency is not counted: the
 * authority being down is retried until it answers, because the document is owed to it.
 */
export const MAX_ERROR_ATTEMPTS = 12;

/** The wait before the next status query, after `polls` queries already made: 2, 4, 8 … 240 minutes. */
export function statusPollMinutes(polls: number): number {
  return Math.min(MAX_STATUS_POLL_MINUTES, FIRST_STATUS_POLL_MINUTES * 2 ** Math.max(0, Math.min(polls, 10)));
}

/** Whether the polling budget of a submission is spent: it is then left for a person to review. */
export function statusPollingExhausted(polls: number, sentAt: Date | null | undefined, now = Date.now()): boolean {
  if (polls >= MAX_STATUS_POLLS) return true;
  return Boolean(sentAt) && now - new Date(sentAt as Date).getTime() >= STATUS_POLL_BUDGET_MS;
}
/** Backoff for failures on our side: 2, 4, 8 … minutes, capped at six hours. */
const MAX_BACKOFF_MINUTES = 6 * 60;
/**
 * How long a contingency is retried quietly before it is surfaced as an error (still retried).
 *
 * Decreto 587-24 art. 40.1 gives the issuer 72 hours to transmit what it issued offline; an outage
 * that has lasted a day is told to the tenant with two days still left to act on it. Measured from
 * `contingencySince`, not by counting attempts, because the interval between attempts grows.
 */
const CONTINGENCY_SURFACED_AFTER_MS = 24 * 60 * 60 * 1000;
/**
 * The interval between attempts while the authority is unreachable: 10, 20, 40 minutes, then hourly.
 *
 * The DGII asks for progressive backoff and no bursts against a service that is down («Estándares de
 * Comportamiento Esperado en la Integración», §4 and §5.2); hourly still transmits well within the
 * 72 hours once it is back.
 */
export function contingencyRetryMinutes(attempts: number): number {
  return Math.min(60, POLL_MINUTES * 2 ** Math.max(0, Math.min(attempts - 1, 6)));
}

const RETRIABLE = [
  FiscalSubmissionStatus.PENDING,
  FiscalSubmissionStatus.ERROR,
  FiscalSubmissionStatus.NOT_CONFIGURED,
  FiscalSubmissionStatus.CONTINGENCY,
  // Claimed to be reconciled, never to be resent blind: the regime asks the authority first.
  FiscalSubmissionStatus.UNKNOWN,
];

/**
 * How long a document's fate may stay unknown before a person is asked to look, whatever the
 * automatic lookups say: well inside the 72 hours Decreto 587-24 art. 40.1 gives to transmit.
 */
export const UNKNOWN_SURFACED_AFTER_MS = 24 * 60 * 60 * 1000;

/** The wait before reconciling an unknown outcome again: 2, 4, 8 … 60 minutes. */
export function reconcileMinutes(attempts: number): number {
  return Math.min(60, 2 ** Math.max(1, Math.min(attempts, 6)));
}

/** A DGII Track ID, as the DGII issues it: a GUID. */

/**
 * The claim on a submission was lost: another worker claimed it after this one's lease ran out.
 * Whatever this worker was about to do is not done, and nothing it learnt is written over the other
 * worker's (audit 2026-12-13, H-02).
 */
export class LeaseLostError extends Error {
  constructor(readonly submissionId: string, readonly attempt: number) {
    super(`fiscal submission ${submissionId}: claim ${attempt} was lost`);
  }
}
const FINAL = [
  FiscalSubmissionStatus.ACCEPTED,
  FiscalSubmissionStatus.ACCEPTED_WITH_OBSERVATIONS,
  FiscalSubmissionStatus.REJECTED,
  // Annulled without being sent (QA-05): there is nothing left to transmit.
  FiscalSubmissionStatus.WITHDRAWN,
];
/** The verdicts under which a document stands: what a note on it waits for. */
const ACCEPTED_STATUSES: readonly FiscalSubmissionStatus[] = [
  FiscalSubmissionStatus.ACCEPTED,
  FiscalSubmissionStatus.ACCEPTED_WITH_OBSERVATIONS,
];

/** How far one claimed run goes. */
export interface RunOptions {
  /**
   * Stop once the document is sealed and stored, and hand the claim back: what a till waits for.
   * The exchange with the authority is left to a later run (audit 2026-12-14, P-04). Honoured only
   * where the regime can restore a stored seal (`restoreSealed`); elsewhere the run goes on.
   */
  sealOnly?: boolean;
  /**
   * The run takes the document in its place in the company's queue: what the reconciler's recovery
   * gate already decided (`services/contingency-recovery.ts`). Any other run — right after the
   * commit, a person's «send now», a replacement — seals the document and stops there when others
   * issued before it are still owed from an outage: the authority receives them in the order they
   * were issued (R-09; DGII, «Estándares de Comportamiento», §5.2), and this one is sent after them.
   */
  inQueueOrder?: boolean;
}

/**
 * The documents owed from an outage (R-09): not received because the authority could not be
 * reached — in contingency, or surfaced as an error once the outage outlived a day, which leaves no
 * error of ours — and not left for a person. What is issued after them goes after them. The same
 * predicate as `IDX_fiscal_submissions_owed_from_outage`, so the planner reads that small index.
 */
export function owedFromOutageSql(alias: string): string {
  const c = (column: string) => `${alias}."${column}"`;
  return `${c('contingency_since')} IS NOT NULL AND ${c('review_required_at')} IS NULL AND (${c('status')} = 'CONTINGENCY' OR (${c('status')} = 'ERROR' AND ${c('last_error')} IS NULL))`;
}

/** A document's place in its company's queue as text: UTC to the microsecond, fixed width (see `QueuePosition`). */
const QUEUED_AT = (alias: string) => `to_char(${alias}."created_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS.US')`;

/** A due document as the reconciler reads it, in queue order. */
export type DueSubmission = Pick<FiscalSubmission, 'id' | 'invoiceId' | 'posSaleId' | 'status' | 'countryCode'> & QueuePosition;

/** Where the last batch of due documents ended: the next batch starts after it. */
export interface DueCursor {
  poll: boolean;
  queuedAt: string;
  id: string;
}

/**
 * The electronic documents of every regime, from the issued invoice to the authority's verdict
 * (audit 2026-11-07, FAC-EINV-01; docs/ARQUITECTURA_MERCADOS.md fase 3).
 *
 * Six adapters (CFDI, DIAN, SUNAT, SRI, SII, NF-e, AFIP) could build, seal and transmit, and
 * nothing called them: an invoice in Mexico got a number and was never stamped. The Dominican
 * regime, meanwhile, had a second pipeline of its own around `ecf_submissions`. There is one now,
 * and the DGII is an adapter in it. Now:
 *
 *  1. `registerPending` writes the submission IN the issuing transaction (an outbox): the invoice
 *     and its obligation to be transmitted commit together, or neither does.
 *  2. After the commit, `process` claims the row — an atomic `UPDATE … RETURNING` that reserves it
 *     for `LEASE_MINUTES`, so two replicas never transmit the same document and no transaction is
 *     held open across an HTTP call — then builds, seals and transmits through the regime adapter.
 *  3. The reconciler (`FiscalSubmissionReconciler`) processes what is due and asks for verdicts.
 *
 * What a run can end in is stated, never invented: `NOT_CONFIGURED` (fixed in settings, retried),
 * `SENT` (asked again later, never resent blindly), `ACCEPTED`/`REJECTED` with the authority's
 * messages verbatim, or `ERROR` on our side with backoff.
 */
@Injectable()
export class FiscalSubmissionService {
  private readonly logger = new Logger(FiscalSubmissionService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly registry: FiscalRegimeRegistry,
    private readonly i18n: I18nService,
    private readonly transmission: TransmissionConfigService,
    private readonly conduct: AuthorityConductService,
    /** Purchasing's bills, read out for the documents the company issues itself for a purchase (QA-01). */
    private readonly purchases: SelfIssuedPurchaseRegistry,
    /** What the authority says of the company's own number. */
    private readonly issuers: IssuerStandingPort,
  ) {}

  /** Whether a market's documents go through this pipeline: every market with a regime. */
  handles(countryCode: string | null | undefined): boolean {
    return this.registry.forCountry(countryCode) !== null;
  }

  /**
   * Whether this tenant can transmit what its market's regime requires — asked before a document
   * is issued, because a number spent on a document the authority never receives cannot be unspent
   * (FAC-EINV-01, FAC-EINV-04).
   *
   * The regime answers where its channel is not the tenant-configured endpoint (the DGII's is the
   * taxpayer's own certificate); otherwise the endpoint and credential the tenant saved in settings
   * are what there is to check.
   */
  async canTransmit(organizationId: string, countryCode: string, manager: EntityManager): Promise<boolean> {
    const adapter = this.registry.forCountry(countryCode);
    if (!adapter) return false;
    if (adapter.isTransmissionConfigured) {
      return adapter.isTransmissionConfigured({ organizationId, manager });
    }
    return this.transmission.isConfigured(organizationId, countryCode, manager);
  }

  /** Record, inside the issuing transaction, that this invoice is owed to the authority. */
  async registerPending(invoice: Invoice, countryCode: string, manager: EntityManager): Promise<void> {
    const adapter = this.registry.forCountry(countryCode);
    if (!adapter) return;
    await manager.query(
      `INSERT INTO fiscal_submissions (organization_id, invoice_id, country_code, regime, fiscal_number, document_type, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'PENDING')
       ON CONFLICT (invoice_id) DO NOTHING`,
      [
        invoice.organizationId,
        invoice.id,
        adapter.countryCode,
        adapter.regime,
        invoice.fiscalNumber ?? null,
        invoice.fiscalDocumentType ?? null,
      ],
    );
  }

  /**
   * Record, inside the till's transaction, that this sale's e-CF is owed to the authority (audit
   * 2026-12-10, C-06). The sale is the document: nothing is copied into an invoice.
   */
  async registerPendingPosSale(sale: PosSale, countryCode: string, manager: EntityManager): Promise<void> {
    const adapter = this.registry.forCountry(countryCode);
    if (!adapter) return;
    await manager.query(
      `INSERT INTO fiscal_submissions (organization_id, pos_sale_id, country_code, regime, fiscal_number, document_type, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'PENDING')
       ON CONFLICT (pos_sale_id) DO NOTHING`,
      [sale.organizationId, sale.id, adapter.countryCode, adapter.regime, sale.fiscalNumber ?? null, sale.fiscalDocumentType ?? null],
    );
  }

  /**
   * Record that a sale's document, signed by its till while it had no connection, is owed to the
   * authority (R-05). It arrives sealed: the outbox restores that seal and sends the very document
   * the customer has. Owed since it was issued, so it goes out in its place among what an outage left
   * behind (R-09), and prints the contingency's legend until the authority has it.
   */
  async registerSealedPosSale(sale: PosSale, countryCode: string, sealed: SealedFiscalDocument, manager: EntityManager): Promise<void> {
    const adapter = this.registry.forCountry(countryCode);
    // Sealed again, it would no longer be the document handed over.
    if (!adapter?.restoreSealed) throw new InternalServerError('einvoicing.sealed_document_not_restorable', { country: countryCode });
    await manager.query(
      `INSERT INTO fiscal_submissions
         (organization_id, pos_sale_id, country_code, regime, fiscal_number, document_type, status,
          contingency_since, payload, document_key, verification_url, signature_time, sealed_at)
       VALUES ($1, $2, $3, $4, $5, $6, 'CONTINGENCY', $7, $8, $9, $10, $11, $7)
       ON CONFLICT (pos_sale_id) DO NOTHING`,
      [
        sale.organizationId,
        sale.id,
        adapter.countryCode,
        adapter.regime,
        sale.fiscalNumber ?? null,
        sale.fiscalDocumentType ?? null,
        sale.createdAt,
        sealed.payload,
        sealed.documentKey,
        sealed.verificationUrl ?? null,
        sealed.signedAt ?? null,
      ],
    );
  }

  /**
   * Record that a till return's credit note is owed to the authority, in the return's own
   * transaction: the return and the obligation to transmit its note commit or roll back together.
   */
  async registerPendingPosReturn(saleReturn: PosSaleReturn, countryCode: string, manager: EntityManager): Promise<void> {
    const adapter = this.registry.forCountry(countryCode);
    if (!adapter) return;
    await manager.query(
      `INSERT INTO fiscal_submissions (organization_id, pos_sale_return_id, country_code, regime, fiscal_number, document_type, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'PENDING')
       ON CONFLICT (pos_sale_return_id) DO NOTHING`,
      [
        saleReturn.organizationId,
        saleReturn.id,
        adapter.countryCode,
        adapter.regime,
        saleReturn.fiscalNumber ?? null,
        saleReturn.fiscalDocumentType ?? null,
      ],
    );
  }

  /**
   * Record, inside the transaction that posts a purchase, that the document the company issues
   * itself for it (a Dominican E41, E43 or E47) is owed to the authority (QA-01). The purchase is
   * the document: nothing is copied into an invoice.
   */
  async registerPendingPurchase(
    manager: EntityManager,
    purchase: { organizationId: string; purchaseId: string; countryCode: string; fiscalNumber: string; documentType: string; expiresOn: string | null },
  ): Promise<void> {
    const adapter = this.registry.forCountry(purchase.countryCode);
    if (!adapter) throw new BadRequestError(NO_REGIME_FOR_COUNTRY, { country: purchase.countryCode });
    await manager.query(
      `INSERT INTO fiscal_submissions (organization_id, vendor_bill_id, country_code, regime, fiscal_number, document_type, sequence_expires_on, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'PENDING')
       ON CONFLICT (vendor_bill_id) DO NOTHING`,
      [
        purchase.organizationId,
        purchase.purchaseId,
        adapter.countryCode,
        adapter.regime,
        purchase.fiscalNumber,
        purchase.documentType,
        purchase.expiresOn,
      ],
    );
  }

  /**
   * Refuse, inside the issuing transaction, a document its regime would refuse to build (QA-05).
   *
   * Called once the document holds its number and its submission is registered, before the
   * transaction commits: the regime builds exactly what the outbox will build — read back through
   * the caller's manager, as the outbox reads it, replacement included — and checks it against its
   * rules and its schema, with nothing signed or sent. A refusal undoes the whole issue, number
   * included, and names every reason; the preview runs the same code, so it shows the refusal
   * before the person confirms. A reissue after a rejection, or of a document never received, is
   * checked the same way.
   *
   * Only a refusal of the DOCUMENT blocks: a domain error (4xx) the build raises, or the regime's
   * `FiscalDocumentRefusedError`. Anything else — a query that failed, a schema that could not be
   * loaded — is not a verdict on the document, and issuing goes on as before: the outbox meets the
   * same failure and handles it with its retries. The check runs inside a savepoint, so a failed
   * query of its own does not abort the caller's transaction.
   */
  async assertIssuable(invoice: Pick<Invoice, 'id' | 'organizationId'>, manager: EntityManager): Promise<void> {
    await this.preflight(manager, invoice.organizationId, 'invoice_id', invoice.id);
  }

  /** The same, for a till sale, once it is saved with its number. */
  async assertPosSaleIssuable(sale: Pick<PosSale, 'id' | 'organizationId'>, manager: EntityManager): Promise<void> {
    await this.preflight(manager, sale.organizationId, 'pos_sale_id', sale.id);
  }

  /** The same, for a till return's credit note, once it is saved with its number. */
  async assertPosReturnIssuable(saleReturn: Pick<PosSaleReturn, 'id' | 'organizationId'>, manager: EntityManager): Promise<void> {
    await this.preflight(manager, saleReturn.organizationId, 'pos_sale_return_id', saleReturn.id);
  }

  /** The same, for the document a purchase carries, once the purchase holds its number. */
  async assertPurchaseIssuable(manager: EntityManager, organizationId: string, purchaseId: string): Promise<void> {
    await this.preflight(manager, organizationId, 'vendor_bill_id', purchaseId);
  }

  /** The same, by the submission itself: for one that replaces a pre-printed document, whichever it is. */
  async assertSubmissionIssuable(manager: EntityManager, organizationId: string, submissionId: string): Promise<void> {
    await this.preflight(manager, organizationId, 'id', submissionId);
  }

  private async preflight(
    manager: EntityManager,
    organizationId: string,
    column: 'id' | 'invoice_id' | 'pos_sale_id' | 'pos_sale_return_id' | 'vendor_bill_id',
    documentId: string,
  ): Promise<void> {
    const [row]: Array<{ id: string }> = await manager.query(
      `SELECT "id" FROM "fiscal_submissions" WHERE "organization_id" = $1 AND "${column}" = $2`,
      [organizationId, documentId],
    );
    if (!row) return;
    const submission = await manager.findOneOrFail(FiscalSubmission, { where: { id: row.id, organizationId } });
    const adapter = this.registry.forCountry(submission.countryCode);
    if (!adapter?.assertIssuable) return;
    const savepoint = manager.queryRunner?.isTransactionActive ? 'fiscal_preflight' : null;
    if (savepoint) await manager.query(`SAVEPOINT ${savepoint}`);
    try {
      const context = asReplacement(await this.documentContext(manager, submission, { attempt: 1, rejectedTrackingIds: [] }), submission);
      await adapter.assertIssuable(context);
      if (savepoint) await manager.query(`RELEASE SAVEPOINT ${savepoint}`);
    } catch (error) {
      if (savepoint) await manager.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
      if (error instanceof FiscalDocumentRefusedError) {
        throw new UnprocessableEntityError(DOCUMENT_REFUSED_BEFORE_ISSUE, {
          type: submission.documentType ?? '—',
          number: submission.fiscalNumber ?? '—',
          authority: fiscalAuthorityOf(submission.countryCode),
          issues: error.issues.map((issue) => ({ messageKey: issue.messageKey, params: { ...(issue.params ?? {}) } })),
          fields: error.issues.map((issue) => issue.field),
        });
      }
      if (isLocalizedError(error) && error.getStatus() < 500) throw error;
      this.logger.warn(
        { event: 'fiscal_preflight_inconclusive', regime: adapter.regime, submissionId: submission.id },
        `pre-flight of the document could not run; the outbox will meet the same: ${(error as Error)?.message ?? String(error)}`,
      );
    }
  }

  /**
   * Whether a till may seal a document of this market on its own connection and leave the exchange
   * to a later run (`RunOptions.sealOnly`): only where the regime can restore the stored seal.
   */
  sealsAhead(countryCode: string | null): boolean {
    return Boolean(this.registry.forCountry(countryCode ?? '')?.restoreSealed);
  }

  /** The same as `processPosSale`, for a till return's credit note. */
  async processPosReturn(returnId: string, organizationId: string, onSealed?: () => void, options: RunOptions = {}): Promise<FiscalSubmission | null> {
    const claimed = await this.claim(organizationId, `pos_sale_return_id = $2`, returnId, RETRIABLE);
    if (!claimed) {
      return this.dataSource.getRepository(FiscalSubmission).findOne({ where: { posSaleReturnId: returnId, organizationId } });
    }
    return this.run(claimed, onSealed, options);
  }

  /**
   * Build, seal and transmit one invoice's document, if it is due. Safe to call from several
   * places at once: only the caller that wins the claim does anything.
   */
  async process(invoiceId: string, organizationId: string, options: RunOptions = {}): Promise<FiscalSubmission | null> {
    const claimed = await this.claim(organizationId, `invoice_id = $2`, invoiceId, RETRIABLE);
    if (!claimed) return this.findByInvoice(invoiceId, organizationId);
    return this.run(claimed, undefined, options);
  }

  /** The same, for a till sale's document. */
  async processPosSale(saleId: string, organizationId: string, onSealed?: () => void, options: RunOptions = {}): Promise<FiscalSubmission | null> {
    const claimed = await this.claim(organizationId, `pos_sale_id = $2`, saleId, RETRIABLE);
    if (!claimed) return this.dataSource.getRepository(FiscalSubmission).findOne({ where: { posSaleId: saleId, organizationId } });
    return this.run(claimed, onSealed, options);
  }

  /** The same, for the document the company issued itself for a purchase. */
  async processPurchase(purchaseId: string, organizationId: string, options: RunOptions = {}): Promise<FiscalSubmission | null> {
    const claimed = await this.claim(organizationId, `vendor_bill_id = $2`, purchaseId, RETRIABLE);
    if (!claimed) return this.dataSource.getRepository(FiscalSubmission).findOne({ where: { vendorBillId: purchaseId, organizationId } });
    return this.run(claimed, undefined, options);
  }

  /** The same, by the submission's own id, whichever document it carries. */
  async processSubmission(submissionId: string, organizationId: string, options: RunOptions = {}): Promise<FiscalSubmission | null> {
    const claimed = await this.claim(organizationId, `id = $2`, submissionId, RETRIABLE);
    if (!claimed) return this.dataSource.getRepository(FiscalSubmission).findOne({ where: { id: submissionId, organizationId } });
    return this.run(claimed, undefined, options);
  }

  /**
   * Build, seal, store and transmit one claimed submission.
   *
   * `onSealed` is told as soon as the sealed document is stored, before the exchange with the
   * authority: what is printed for the buyer (the security code, the signing time, the QR) exists
   * from that moment, whatever the authority then answers, or however long it takes to.
   */
  private async run(claimed: FiscalSubmission, onSealed?: () => void, options: RunOptions = {}): Promise<FiscalSubmission | null> {
    try {
      const after = await this.runClaimed(claimed, onSealed, options);
      // The outage, recorded where every replica and the next pass read it (R-09).
      if (foundAuthorityUnreachable(after)) await this.noteReachability(() => this.conduct.markUnreachable(claimed.organizationId, claimed.countryCode));
      return after;
    } catch (error) {
      if (error instanceof LeaseLostError) {
        // Another worker owns the document now: nothing this one learnt is written over it.
        this.logger.warn({ event: 'fiscal_claim_lost', submissionId: claimed.id, attempt: claimed.attempts }, error.message);
        return this.dataSource.getRepository(FiscalSubmission).findOne({ where: { id: claimed.id, organizationId: claimed.organizationId } });
      }
      throw error;
    }
  }

  /**
   * One claimed attempt, in an order that only ever moves towards certainty (audit 2026-12-13,
   * H-02):
   *
   *  1. the environment the document belongs to (F-01), recorded as the one this process actually
   *     talks to (T-02);
   *  2. the document sealed — or the stored seal, checked against its digest — and `onSealed` told,
   *     whatever follows: what the buyer holds printed exists from here on (T-01: even while the
   *     exchange is suspended);
   *  3. a suspended exchange stops here (F-02), and so does a company its authority does not list as
   *     an active taxpayer;
   *  4. what is known of earlier transmissions, from the ledger, handed to the regime;
   *  5. the attempt opened in the ledger BEFORE anything can leave, by a fenced write that also
   *     extends the claim past the longest exchange — so no other worker can claim the document
   *     while a request is in flight, and a crash leaves an open attempt behind;
   *  6. the regime transmits (or reconciles), and the attempt is closed with what it learnt.
   */
  private async runClaimed(claimed: FiscalSubmission, onSealed?: () => void, options: RunOptions = {}): Promise<FiscalSubmission | null> {
    const organizationId = claimed.organizationId;
    const adapter = this.registry.forCountry(claimed.countryCode);
    if (!adapter) {
      return this.finish(
        claimed,
        { status: FiscalSubmissionStatus.ERROR, lastError: NO_REGIME_FOR_COUNTRY },
        { messageKey: NO_REGIME_FOR_COUNTRY, params: { country: claimed.countryCode } },
      );
    }

    // A document belongs to the environment it was first sent to (audit 2026-12-13, F-01): a test
    // document is never sent to production because the company moved there, nor the other way.
    const environment = await this.environmentFor(adapter, organizationId, claimed.countryCode);
    if (claimed.environment && claimed.environment !== environment) {
      return this.needsReview(claimed, 'einvoicing.submission_environment_changed', {
        sentTo: claimed.environment,
        current: environment,
      });
    }
    if (!claimed.environment) {
      await this.fencedPatch(claimed, { environment });
      claimed = { ...claimed, environment } as FiscalSubmission;
    }

    let context: FiscalRegimeContext;
    let sealed: SealedFiscalDocument;
    try {
      context = await this.contextFor(claimed);
      const stored = await this.storedSeal(claimed, adapter);
      if (stored && !this.sealIntact(claimed)) {
        this.logger.error({ event: 'fiscal_sealed_payload_tampered', submissionId: claimed.id }, 'stored sealed document does not match its digest');
        return this.needsReview(claimed, 'einvoicing.sealed_payload_tampered');
      }
      if (stored) {
        sealed = stored;
      } else {
        const sealing = await this.sealAndStore(claimed, adapter, context);
        sealed = sealing.sealed;
        // What every later write returns is the row as it now stands, sealed.
        claimed = { ...claimed, ...sealing.stored } as FiscalSubmission;
      }
    } catch (error) {
      if (error instanceof LeaseLostError) throw error;
      return this.failure(claimed, error, adapter);
    }
    onSealed?.();

    // Sealing only (P-04): the till has what it prints. The claim is handed back at once, so the
    // background exchange claims the document anew and finds the stored seal. Only where the regime
    // can restore that seal: one that cannot would seal again, and the document sent would not be
    // the one printed — that regime's run goes on to the exchange here.
    if (options.sealOnly && adapter.restoreSealed) {
      await this.fencedPatch(claimed, { nextAttemptAt: null });
      return { ...claimed, nextAttemptAt: null } as FiscalSubmission;
    }

    // The authority refused the company's credentials: nothing is SENT until that is fixed (F-02).
    // The document is sealed all the same (T-01): it is what the buyer was given.
    if (await this.conduct.activeSuspension(organizationId, claimed.countryCode)) {
      return this.waitForCompany(claimed, EXCHANGE_SUSPENDED, { environment });
    }
    // Real documents only: the authority's test environments have no taxpayers.
    const standing = environment === FiscalEnvironment.PRODUCTION ? await this.issuers.standingOf(organizationId) : null;
    if (standing?.stopped) return this.waitForCompany(claimed, ISSUER_NOT_ACTIVE, issuerNotice(standing));

    // A note goes to the authority after the document it modifies, never before (QA-03): it cites
    // that document by its number, and the authority validates a note against a document it holds.
    // Sealed all the same, like a suspended one: it is what the buyer was given.
    const modified = await this.modifiedDocumentStanding(claimed);
    if (modified?.status === FiscalSubmissionStatus.REJECTED) {
      return this.needsReview(claimed, 'einvoicing.note_modifies_rejected_document', { document: modified.fiscalNumber ?? '—' });
    }
    if (modified && !ACCEPTED_STATUSES.includes(modified.status)) {
      return this.awaitModified(claimed, modified.fiscalNumber);
    }

    // The authority receives what was owed from an outage in the order it was issued (R-09): a
    // document issued since waits behind it, sealed — printed, and in the queue in its place.
    if (!options.inQueueOrder) {
      const earlier = await this.owedBefore(claimed);
      if (earlier > 0) return this.waitForEarlier(claimed, earlier);
    }

    const prior = await this.priorDelivery(claimed);
    const authorized = Boolean(claimed.retransmissionAuthorizedAt);
    const opened = await this.openAttempt(claimed, adapter, FiscalAttemptKind.TRANSMIT, {
      environment,
      payloadSha256: digestOf(sealed.payload),
      authorizedBy: authorized ? claimed.retransmissionAuthorizedBy ?? null : null,
      evidence: { priorDelivery: prior },
    });
    const transmitContext: FiscalRegimeContext = { ...context, priorDelivery: prior, retransmissionAuthorized: authorized };
    let result: FiscalTransmissionResult;
    try {
      result = await adapter.transmit(sealed, transmitContext);
    } catch (error) {
      if (error instanceof LeaseLostError) throw error;
      return this.transmitThrew(claimed, opened, error, adapter, authorized);
    }
    await this.closeAttempt(opened, result);
    const consumed = authorized ? { retransmissionAuthorizedAt: null, retransmissionAuthorizedBy: null, retransmissionAuthorizationReason: null } : {};
    return this.record({ ...claimed, ...consumed } as FiscalSubmission, result, sealed.documentKey, sealed.assignedNumber ?? null, consumed);
  }

  /** The environment this process will reach for the company: the regime's say, where it has one (T-02). */
  private async environmentFor(adapter: FiscalRegimeAdapter, organizationId: string, countryCode: string): Promise<string> {
    return (await adapter.effectiveEnvironment?.(organizationId)) ?? (await this.conduct.environmentOf(organizationId, countryCode));
  }

  /** Whether the stored sealed payload is still the one the database fingerprinted when it was sealed. */
  private sealIntact(claimed: FiscalSubmission): boolean {
    if (!claimed.payload) return true;
    // A row sealed before the digest existed has one since the migration that backfilled it.
    return !claimed.payloadSha256 || claimed.payloadSha256 === digestOf(claimed.payload);
  }

  /**
   * What the ledger says of the earlier transmissions of this document (`FiscalRegimeContext.priorDelivery`).
   *
   * A document from before the ledger existed (its history starts with the migration's marker) and
   * claimed more than once is read as possibly delivered: nothing recorded whether its earlier
   * attempts left, and the safe reading is the one that asks first.
   */
  private async priorDelivery(claimed: FiscalSubmission): Promise<'NONE' | 'NOT_DELIVERED' | 'POSSIBLY_DELIVERED'> {
    const rows: Array<{ delivery: string | null; finished: boolean }> = await this.dataSource.query(
      // This document's only: what became of the rejected one it replaced is settled.
      `SELECT "delivery", "finished_at" IS NOT NULL AS finished FROM "fiscal_submission_attempts"
        WHERE "submission_id" = $1 AND "organization_id" = $2 AND "kind" = 'TRANSMIT' AND "attempt" > $4 AND "attempt" < $3`,
      [claimed.id, claimed.organizationId, claimed.attempts, claimed.attemptsBefore ?? 0],
    );
    if (rows.some((row) => !row.finished || row.delivery === FiscalDelivery.UNKNOWN || row.delivery === FiscalDelivery.DELIVERED)) {
      return 'POSSIBLY_DELIVERED';
    }
    if (rows.length > 0) return 'NOT_DELIVERED';
    if (attemptsOfDocument(claimed) > 1 || claimed.status === FiscalSubmissionStatus.UNKNOWN) {
      const legacy: unknown[] = await this.dataSource.query(
        `SELECT 1 FROM "fiscal_submission_transitions"
          WHERE "submission_id" = $1 AND "organization_id" = $2 AND "reason" = 'migration.history_starts_here' AND "attempt" > $3 LIMIT 1`,
        [claimed.id, claimed.organizationId, claimed.attemptsBefore ?? 0],
      );
      if (legacy.length > 0 || claimed.status === FiscalSubmissionStatus.UNKNOWN) return 'POSSIBLY_DELIVERED';
    }
    return 'NONE';
  }

  /**
   * Open an exchange in the ledger, fenced: only the worker still holding this claim can, and doing
   * it extends the claim past the longest exchange the regime can make. Refused, the claim is lost
   * and nothing is sent.
   */
  private async openAttempt(
    claimed: FiscalSubmission,
    adapter: FiscalRegimeAdapter,
    kind: FiscalAttemptKind,
    fields: { environment: string | null; payloadSha256: string | null; authorizedBy: string | null; evidence: Record<string, unknown> },
  ): Promise<{ id: string; submission: FiscalSubmission }> {
    const leaseMs = Math.max(LEASE_MINUTES * 60_000, (adapter.maxExchangeMs?.() ?? 0) + 60_000);
    let rows: Array<{ id: string }>;
    try {
      rows = returnedRows(
        await this.dataSource.query(
          `WITH held AS (
             UPDATE "fiscal_submissions"
                SET "next_attempt_at" = now() + ($4::int * interval '1 millisecond'), "updated_at" = now()
              WHERE "id" = $1 AND "organization_id" = $2 AND "attempts" = $3 AND "next_attempt_at" > now()
              RETURNING "id")
           INSERT INTO "fiscal_submission_attempts"
             ("organization_id", "submission_id", "attempt", "kind", "environment", "payload_sha256", "authorized_by", "evidence")
           SELECT $2, held."id", $3, $5, $6, $7, $8, $9::jsonb FROM held
           RETURNING "id"`,
          [
            claimed.id,
            claimed.organizationId,
            claimed.attempts,
            leaseMs,
            kind,
            fields.environment,
            fields.payloadSha256,
            fields.authorizedBy,
            JSON.stringify(fields.evidence),
          ],
        ),
      );
    } catch (error) {
      // The same claim opening the same kind twice: only a second worker on a stolen claim can.
      if ((error as { code?: string })?.code === '23505') throw new LeaseLostError(claimed.id, claimed.attempts);
      throw error;
    }
    if (!rows[0]?.id) throw new LeaseLostError(claimed.id, claimed.attempts);
    return { id: rows[0].id, submission: claimed };
  }

  /** Close an exchange with what the regime learnt of it. */
  private async closeAttempt(opened: { id: string; submission: FiscalSubmission }, result: FiscalTransmissionResult): Promise<void> {
    await this.dataSource.query(
      `UPDATE "fiscal_submission_attempts"
          SET "finished_at" = now(), "delivery" = $3, "outcome" = $4, "http_status" = $5, "tracking_id" = $6,
              "evidence" = COALESCE("evidence", '{}'::jsonb) || $7::jsonb,
              "messages" = $8::jsonb, "notice" = $9::jsonb, "message_codes" = $10::jsonb
        WHERE "id" = $1 AND "organization_id" = $2 AND "finished_at" IS NULL`,
      [
        opened.id,
        opened.submission.organizationId,
        result.delivery ?? deliveryFor(result.status),
        result.status,
        result.httpStatus ?? null,
        result.trackingId ?? null,
        JSON.stringify(result.evidence ?? {}),
        JSON.stringify(spoken(result).words),
        spoken(result).notice ? JSON.stringify(spoken(result).notice) : null,
        JSON.stringify(codesOf(spoken(result).words, result.messageCodes)),
      ],
    );
  }

  /**
   * The regime threw while an exchange was open. An error that says the request was refused before
   * it could leave (a 4xx of ours: the document failed validation, the regime is not configured)
   * certainly sent nothing. Anything else happened somewhere in the middle of the exchange: for a
   * regime that reconciles, the document's fate is unknown and it is asked about before any resend.
   */
  private async transmitThrew(
    claimed: FiscalSubmission,
    opened: { id: string; submission: FiscalSubmission },
    error: unknown,
    adapter: FiscalRegimeAdapter,
    authorized: boolean,
  ): Promise<FiscalSubmission> {
    const refusedBeforeSending = error instanceof RegimeNotConfigured || error instanceof FiscalCredentialsRefusedError ||
      (error instanceof HttpException && error.getStatus() < 500);
    const detail = { error: (error as { messageKey?: string })?.messageKey ?? (error as Error)?.message ?? String(error) };
    if (refusedBeforeSending || !adapter.reconcilesBeforeResend) {
      await this.closeAttempt(opened, {
        status: 'CONTINGENCY',
        messages: [],
        delivery: refusedBeforeSending ? FiscalDelivery.NOT_DELIVERED : FiscalDelivery.UNKNOWN,
        evidence: detail,
      });
      return this.failure(claimed, error, adapter);
    }
    const result: FiscalTransmissionResult = {
      status: 'UNKNOWN',
      // The exchange broke off: whatever the authority said, if anything, never arrived (QA-25).
      messages: [],
      notice: { messageKey: EXCHANGE_INTERRUPTED, params: { detail: citedOrText(String(detail.error)) } },
      delivery: FiscalDelivery.UNKNOWN,
      evidence: { ...detail, reason: 'transmit_threw' },
    };
    await this.closeAttempt(opened, result);
    const consumed = authorized ? { retransmissionAuthorizedAt: null, retransmissionAuthorizedBy: null, retransmissionAuthorizationReason: null } : {};
    return this.record({ ...claimed, ...consumed } as FiscalSubmission, result, claimed.documentKey ?? null, null, consumed);
  }

  /**
   * The document as it was sealed on an earlier attempt, where the regime can send it again as is
   * (audit 2026-12-13, F-10).
   *
   * Sealing again on every retry changed the Dominican código de seguridad and `FechaHoraFirma`
   * after the first attempt had already printed them for the buyer — on the till's ticket, in the
   * QR — so a contingency retried after the receipt was handed over transmitted a document other
   * than the one the buyer holds, and the RFCE carried a code the printed one did not. The document
   * sealed first is the one issued: it is what is retried. A rejection that is corrected clears the
   * stored payload (`FiscalRejectionService`), so the corrected document is sealed afresh.
   *
   * Only for a regime that says so (`restoreSealed`): one whose seal depends on the exchange itself
   * — AFIP asks for the next number inside the request — seals each attempt.
   */
  private async storedSeal(claimed: FiscalSubmission, adapter: FiscalRegimeAdapter): Promise<SealedFiscalDocument | null> {
    if (!claimed.sealedAt || !claimed.payload || !adapter.restoreSealed) return null;
    return adapter.restoreSealed({
      payload: claimed.payload,
      documentKey: claimed.documentKey ?? null,
      verificationUrl: claimed.verificationUrl ?? null,
      signedAt: claimed.signatureTime ?? null,
    });
  }

  private async sealAndStore(
    claimed: FiscalSubmission,
    adapter: FiscalRegimeAdapter,
    context: FiscalRegimeContext,
  ): Promise<{ sealed: SealedFiscalDocument; stored: Partial<FiscalSubmission> }> {
    const built = await adapter.build(context);
    const certificate = await adapter.loadCertificate(context);
    const sealed = await adapter.seal(built, certificate, context);
    // The sealed document is stored before it is sent: it is the evidence of what was declared,
    // whatever the exchange that follows does. Fenced: a worker that lost its claim does not seal.
    const stored: Partial<FiscalSubmission> = {
      payload: sealed.payload,
      documentKey: sealed.documentKey,
      verificationUrl: sealed.verificationUrl ?? null,
      signatureTime: sealed.signedAt ?? null,
      sealedAt: new Date(),
      // The regime built it: whatever it refused before is no longer so.
      refusal: null,
    };
    await this.fencedPatch(claimed, stored);
    return { sealed, stored };
  }

  /**
   * What the company has to put right before anything is sent: credentials the authority refused, or its
   * own standing as a taxpayer. The document waits as not configured, and is due again at once when that
   * is done (`resumeAuthority`, a new certificate, `IssuerStandingListener`).
   */
  private waitForCompany(claimed: FiscalSubmission, messageKey: string, params: Record<string, unknown>): Promise<FiscalSubmission> {
    return this.finish(
      claimed,
      {
        status: FiscalSubmissionStatus.NOT_CONFIGURED,
        lastError: messageKey,
        nextAttemptAt: minutesFromNow(NOT_CONFIGURED_RETRY_MINUTES),
      },
      { messageKey, params },
    );
  }

  /**
   * Where the document this one modifies stands with the authority, when this one is a note — an
   * invoice's credit or debit note, or a till return's credit note — and that document has an
   * electronic submission of its own. Null otherwise: a note on a paper comprobante cites a number
   * the authority already has, and waits for nothing — nor for the e-CF that replaces that
   * comprobante after a contingency, which is not the document the note cites.
   */
  private async modifiedDocumentStanding(
    claimed: FiscalSubmission,
  ): Promise<{ status: FiscalSubmissionStatus; fiscalNumber: string | null } | null> {
    if (claimed.replacesFiscalNumber) return null;
    let rows: Array<{ status: FiscalSubmissionStatus; fiscal_number: string | null }> = [];
    if (claimed.invoiceId) {
      rows = await this.dataSource.query(
        `SELECT fs.status, COALESCE(o.fiscal_number, fs.fiscal_number) AS fiscal_number
           FROM invoices n
           JOIN invoices o ON o.id = n.original_invoice_id AND o.organization_id = n.organization_id
           JOIN fiscal_submissions fs ON fs.invoice_id = o.id AND fs.organization_id = o.organization_id
          WHERE n.id = $1 AND n.organization_id = $2 AND n.type <> $3 AND fs.replaces_fiscal_number IS NULL`,
        [claimed.invoiceId, claimed.organizationId, InvoiceType.INVOICE],
      );
    } else if (claimed.posSaleReturnId) {
      rows = await this.dataSource.query(
        `SELECT fs.status, COALESCE(s.fiscal_number, fs.fiscal_number) AS fiscal_number
           FROM pos_sale_returns r
           JOIN pos_sales s ON s.id = r.pos_sale_id AND s.organization_id = r.organization_id
           JOIN fiscal_submissions fs ON fs.pos_sale_id = s.id AND fs.organization_id = s.organization_id
          WHERE r.id = $1 AND r.organization_id = $2 AND fs.replaces_fiscal_number IS NULL`,
        [claimed.posSaleReturnId, claimed.organizationId],
      );
    }
    const row = rows[0];
    return row ? { status: row.status, fiscalNumber: row.fiscal_number } : null;
  }

  /**
   * Hold a note until the authority accepts the document it modifies, and say so. Looked at again
   * every `MODIFIED_DOCUMENT_WAIT_MINUTES`, and at once on that document's verdict. A note that has
   * waited a day is surfaced to a person, as an unknown outcome is: the document it waits for is
   * stuck, and is theirs to unblock.
   */
  private awaitModified(claimed: FiscalSubmission, document: string | null): Promise<FiscalSubmission> {
    const waitedTooLong = claimed.createdAt && Date.now() - new Date(claimed.createdAt).getTime() >= UNKNOWN_SURFACED_AFTER_MS;
    return this.finish(
      claimed,
      {
        lastError: NOTE_AWAITS_MODIFIED_DOCUMENT,
        ...(waitedTooLong
          ? { reviewRequiredAt: new Date(), nextAttemptAt: null }
          : { nextAttemptAt: minutesFromNow(MODIFIED_DOCUMENT_WAIT_MINUTES) }),
      },
      { messageKey: NOTE_AWAITS_MODIFIED_DOCUMENT, params: { document: document ?? '—' } },
    );
  }

  /**
   * How many documents of the company and market, issued before this one, are still owed from an
   * outage (`owedFromOutageSql`). Compared in the database, where the creation times are exact.
   */
  private async owedBefore(claimed: FiscalSubmission): Promise<number> {
    const [row]: Array<{ n: number }> = await this.dataSource.query(
      `SELECT count(*)::int AS n FROM fiscal_submissions o
        WHERE o.organization_id = $1 AND o.country_code = $2 AND o.id <> $3 AND ${owedFromOutageSql('o')}
          AND (o.created_at, o.id) < (SELECT s.created_at, s.id FROM fiscal_submissions s WHERE s.id = $3 AND s.organization_id = $1)`,
      [claimed.organizationId, claimed.countryCode, claimed.id],
    );
    return row?.n ?? 0;
  }

  /**
   * Hand the claim back, sealed, and say why it waits (R-09). Not an attempt: the count goes back to
   * where it was, so the document's first transmission is still its first, and a regime that reads
   * a later attempt as «possibly delivered» does not ask the authority about a document never sent.
   * Due at once: the reconciler sends it in its place, after the ones owed before it.
   */
  private waitForEarlier(claimed: FiscalSubmission, earlier: number): Promise<FiscalSubmission> {
    return this.finish(
      claimed,
      { attempts: Math.max(claimed.attemptsBefore ?? 0, claimed.attempts - 1), nextAttemptAt: null },
      { messageKey: WAITS_FOR_EARLIER, params: { count: earlier } },
    );
  }

  /** Record what an exchange learnt of the authority's reachability; a failure to is logged, never the run's. */
  private async noteReachability(write: () => Promise<unknown>): Promise<void> {
    try {
      await write();
    } catch (error) {
      this.logger.warn({ event: 'fiscal_reachability_not_recorded' }, `the authority's reachability was not recorded: ${(error as Error)?.message ?? String(error)}`);
    }
  }

  /**
   * The authority gave its verdict on a document: the notes waiting for it are due now (QA-03). To
   * be sent where it accepted it, to be held for a person where it rejected it.
   */
  private async releaseNotesAwaiting(submission: FiscalSubmission): Promise<void> {
    if (submission.invoiceId) {
      await this.dataSource.query(
        `UPDATE fiscal_submissions fs
            SET next_attempt_at = NULL, review_required_at = NULL, updated_at = now()
           FROM invoices n
          WHERE fs.organization_id = $1 AND fs.last_error = $3
            AND fs.invoice_id = n.id AND n.organization_id = $1 AND n.original_invoice_id = $2`,
        [submission.organizationId, submission.invoiceId, NOTE_AWAITS_MODIFIED_DOCUMENT],
      );
    } else if (submission.posSaleId) {
      await this.dataSource.query(
        `UPDATE fiscal_submissions fs
            SET next_attempt_at = NULL, review_required_at = NULL, updated_at = now()
           FROM pos_sale_returns r
          WHERE fs.organization_id = $1 AND fs.last_error = $3
            AND fs.pos_sale_return_id = r.id AND r.organization_id = $1 AND r.pos_sale_id = $2`,
        [submission.organizationId, submission.posSaleId, NOTE_AWAITS_MODIFIED_DOCUMENT],
      );
    }
  }

  /** Stop retrying this document automatically, and say why: a person has to look at it. */
  private needsReview(claimed: FiscalSubmission, messageKey: string, params: Record<string, unknown> = {}): Promise<FiscalSubmission> {
    return this.finish(
      claimed,
      {
        status: claimed.status === FiscalSubmissionStatus.SENT ? FiscalSubmissionStatus.SENT : FiscalSubmissionStatus.ERROR,
        lastError: messageKey,
        reviewRequiredAt: new Date(),
        nextAttemptAt: null,
      },
      { messageKey, params },
    );
  }

  /**
   * Resume the exchange with the authority after a person fixed what it refused (F-02), and make
   * what waited for it due now.
   */
  async resumeAuthority(organizationId: string, countryCode: string): Promise<number> {
    await this.conduct.lift(organizationId, countryCode);
    await this.registry.forCountry(countryCode)?.credentialsFixed?.(organizationId);
    return this.requeueNotConfigured(organizationId, countryCode);
  }

  /** The suspension in force for the company, if any; see `AuthorityConductService`. */
  authoritySuspension(organizationId: string, countryCode: string) {
    return this.conduct.activeSuspension(organizationId, countryCode);
  }

  /**
   * What a till receipt prints of its electronic document (*Informe Técnico e-CF* §18.2.3): the
   * security code, the signing time as signed, the QR that verifies it against the authority, and
   * the market's contingency legend while the authority has not received it (Decreto 587-24, art.
   * 40.1). Null when the sale owes no electronic document; the fields are null until it is sealed.
   *
   * Null too for a receipt issued on paper under a contingency, once an e-CF replaces it: the
   * replacement goes to the authority only (art. 41), and the buyer's receipt is still the paper one.
   */
  async printedStamp(
    organizationId: string,
    document: { posSaleId: string } | { posSaleReturnId: string },
  ): Promise<PrintedFiscalStamp | null> {
    const submission = await this.dataSource
      .getRepository(FiscalSubmission)
      .findOne({
        where:
          'posSaleId' in document
            ? { posSaleId: document.posSaleId, organizationId }
            : { posSaleReturnId: document.posSaleReturnId, organizationId },
      });
    if (!submission || submission.replacesFiscalNumber) return null;
    const legendKey = knownMarket(submission.countryCode)?.documents.contingency?.offlineLegendKey ?? null;
    const qrDataUri = submission.verificationUrl ? await this.qrDataUri(submission.verificationUrl, submission.countryCode) : null;
    return {
      documentType: submission.documentType ?? null,
      status: submission.status,
      securityCode: submission.documentKey ?? null,
      signedAt: submission.signatureTime ?? null,
      verificationUrl: submission.verificationUrl ?? null,
      qrDataUri,
      contingencyLegend:
        legendKey && submission.contingencySince && !receivedByAuthority(submission.status)
          ? this.i18n.translate(legendKey, currentLanguage())
          : null,
    };
  }

  /** The QR as an image the ticket embeds, so printing needs no network. */
  private async qrDataUri(url: string, countryCode: string): Promise<string | null> {
    try {
      // Error correction Q: a thermal print is often smudged or folded where the buyer scans it.
      return await fiscalQrDataUri(url, { width: 264, errorCorrectionLevel: 'Q', version: knownMarket(countryCode)?.einvoicing.printedQrVersion });
    } catch (error) {
      // A missing QR must not stop the ticket from printing; the security code is still on it.
      this.logger.warn(`QR not drawn for a till receipt: ${(error as Error).message}`);
      return null;
    }
  }

  /** Ask the authority again about a document it received and has not decided on. */
  async poll(submissionId: string, organizationId: string): Promise<FiscalSubmission | null> {
    const claimed = await this.claim(organizationId, `id = $2`, submissionId, [FiscalSubmissionStatus.SENT]);
    if (!claimed) return null;
    const adapter = this.registry.forCountry(claimed.countryCode);
    const handle = claimed.trackingId ?? claimed.documentKey;
    if (!adapter || !handle) {
      return this.needsReview(claimed, 'einvoicing.submission_has_no_handle_to_query');
    }
    // The verdict is asked for in the environment the document went to, which the company may have
    // left since: asking another environment's authority about it would only ever answer «not found».
    const environment = await this.conduct.environmentOf(organizationId, claimed.countryCode);
    if (claimed.environment && claimed.environment !== environment) {
      return this.needsReview(claimed, 'einvoicing.submission_environment_changed', { sentTo: claimed.environment, current: environment });
    }
    if (await this.conduct.activeSuspension(organizationId, claimed.countryCode)) {
      return this.finish(claimed, { nextAttemptAt: minutesFromNow(NOT_CONFIGURED_RETRY_MINUTES) }, { messageKey: EXCHANGE_SUSPENDED, params: { environment } });
    }
    const counted = { ...claimed, statusPolls: (claimed.statusPolls ?? 0) + 1 } as FiscalSubmission;
    await this.patch(claimed.id, organizationId, { statusPolls: counted.statusPolls });
    let opened: { id: string; submission: FiscalSubmission };
    try {
      opened = await this.openAttempt(counted, adapter, FiscalAttemptKind.STATUS, {
        environment: claimed.environment ?? null,
        payloadSha256: claimed.payloadSha256 ?? null,
        authorizedBy: null,
        evidence: { handle },
      });
    } catch (error) {
      if (error instanceof LeaseLostError) return this.dataSource.getRepository(FiscalSubmission).findOne({ where: { id: claimed.id, organizationId } });
      throw error;
    }
    try {
      const result = await adapter.checkStatus(handle, await this.contextFor(counted));
      await this.closeAttempt(opened, { ...result, delivery: result.delivery ?? FiscalDelivery.DELIVERED });
      return this.record(counted, result, claimed.documentKey ?? null);
    } catch (error) {
      // A question that went unanswered is not an answer: the document stays where it was.
      await this.closeAttempt(opened, { status: 'PENDING', messages: [], delivery: FiscalDelivery.UNKNOWN, evidence: { error: (error as { messageKey?: string })?.messageKey ?? (error as Error)?.message } });
      return this.failure(counted, error, adapter, FiscalSubmissionStatus.SENT);
    }
  }

  // ── reconciliation by a person (audit 2026-12-13, H-02) ──────────────────────────────────────

  /**
   * A person authorizes sending again a document whose fate could not be established — the only way
   * an `UNKNOWN` document is resent where the authority offers nothing to ask. Who and why are kept
   * on the document, on the attempt that consumes the authorization and in the transition history.
   */
  async authorizeRetransmission(submissionId: string, organizationId: string, actorId: string, reason: string): Promise<FiscalSubmission> {
    const why = this.reasonOf(reason);
    const submission = await this.uncertain(submissionId, organizationId);
    await this.asActor(organizationId, actorId, `einvoicing.submission_retransmission_authorized: ${why}`, (manager) =>
      manager.getRepository(FiscalSubmission).update(
        { id: submission.id, organizationId, status: FiscalSubmissionStatus.UNKNOWN },
        {
          retransmissionAuthorizedAt: new Date(),
          retransmissionAuthorizedBy: actorId,
          retransmissionAuthorizationReason: why,
          reviewRequiredAt: null,
          nextAttemptAt: null,
          // A jsonb document, written whole: TypeORM's partial-entity typing would read into its params.
          notice: noticeAfter(submission.notice, { messageKey: 'einvoicing.submission_retransmission_authorized', params: { reason: why } }) as never,
        },
      ),
    );
    return (await this.processSubmission(submission.id, organizationId)) ?? submission;
  }

  /**
   * A person records the handle the authority gave the document, found at its portal. Never taken on
   * trust: the document becomes `SENT` with that handle and the authority is asked about it at once;
   * a handle it does not know comes back `UNKNOWN`, for review.
   */
  async recordAuthorityHandle(
    submissionId: string,
    organizationId: string,
    actorId: string,
    trackingId: string,
    reason: string,
  ): Promise<FiscalSubmission> {
    const why = this.reasonOf(reason);
    const handle = (trackingId ?? '').trim();
    const submission = await this.uncertain(submissionId, organizationId);
    // The regime knows what its authority's handles look like; one that does not say takes any.
    const adapter = this.registry.forCountry(submission.countryCode);
    if (!handle || handle.length > 100 || (adapter?.isAuthorityHandle && !adapter.isAuthorityHandle(handle))) {
      throw new BadRequestError('einvoicing.submission_tracking_id_invalid');
    }
    await this.asActor(organizationId, actorId, `einvoicing.submission_tracking_id_recorded: ${why}`, (manager) =>
      manager.getRepository(FiscalSubmission).update(
        { id: submission.id, organizationId, status: FiscalSubmissionStatus.UNKNOWN },
        {
          status: FiscalSubmissionStatus.SENT,
          trackingId: handle,
          sentAt: submission.sentAt ?? new Date(),
          reviewRequiredAt: null,
          nextAttemptAt: null,
          statusPolls: 0,
          notice: noticeAfter(submission.notice, { messageKey: 'einvoicing.submission_tracking_id_recorded', params: { trackingId: handle, reason: why } }) as never,
        },
      ),
    );
    return (await this.poll(submission.id, organizationId)) ?? submission;
  }

  /** Every exchange with the authority and every change of state, oldest first: the document's evidence. */
  async history(submissionId: string, organizationId: string): Promise<{ attempts: VisibleAttempt[]; transitions: FiscalSubmissionTransition[] }> {
    const submission = await this.dataSource
      .getRepository(FiscalSubmission)
      .findOne({ where: { id: submissionId, organizationId }, select: ['id', 'countryCode'] });
    if (!submission) throw new NotFoundError('einvoicing.submission_not_found');
    const [attempts, transitions] = await Promise.all([
      this.dataSource.getRepository(FiscalSubmissionAttempt).find({ where: { submissionId, organizationId }, order: { startedAt: 'ASC' } }),
      this.dataSource.getRepository(FiscalSubmissionTransition).find({ where: { submissionId, organizationId }, order: { createdAt: 'ASC' } }),
    ]);
    return {
      attempts: attempts.map((attempt) => ({
        ...attempt,
        authorityMessages: authorityMessagesOf(submission.countryCode, attempt.messages, attempt.messageCodes),
      })),
      transitions,
    };
  }

  private reasonOf(reason: string): string {
    const why = (reason ?? '').trim();
    if (why.length < 10) throw new BadRequestError('einvoicing.submission_reason_required');
    return why.slice(0, 1000);
  }

  private async uncertain(submissionId: string, organizationId: string): Promise<FiscalSubmission> {
    const submission = await this.dataSource.getRepository(FiscalSubmission).findOne({ where: { id: submissionId, organizationId } });
    if (!submission) throw new NotFoundError('einvoicing.submission_not_found');
    if (submission.status !== FiscalSubmissionStatus.UNKNOWN) {
      throw new ConflictError('einvoicing.submission_not_uncertain', { status: submission.status });
    }
    return submission;
  }

  /**
   * Run a change as a person, so the transition the database writes for it names who and why
   * (`virtex.fiscal_transition_actor` / `_reason`, local to the transaction).
   */
  private async asActor<T>(organizationId: string, actorId: string, reason: string, work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return this.dataSource.transaction(async (manager) => {
      await manager.query(`SELECT set_config('app.current_organization', $1, true)`, [organizationId]);
      await manager.query(`SELECT set_config('virtex.fiscal_transition_actor', $1, true), set_config('virtex.fiscal_transition_reason', $2, true)`, [
        actorId,
        reason.slice(0, 1000),
      ]);
      return work(manager);
    });
  }

  /**
   * What is due now in a tenant, in queue order (R-09): the questions about documents the authority
   * received first — how the first ones sent after an outage are verified — then the documents to
   * send, in the order they were issued. The old order, by next attempt time, sent what was owed in
   * whatever order its retries happened to fall.
   *
   * Read in batches: `after` is where the last one ended, so a batch never repeats a document the
   * pass already looked at, sent or not; `skipCountries` are the markets the pass is done with.
   */
  async findDue(organizationId: string, limit = 50, after?: DueCursor, skipCountries: readonly string[] = []): Promise<DueSubmission[]> {
    return this.dataSource.query(
      `SELECT s.id, s.invoice_id AS "invoiceId", s.pos_sale_id AS "posSaleId", s.status, s.country_code AS "countryCode",
              ${QUEUED_AT('s')} AS "queuedAt"
         FROM fiscal_submissions s
        WHERE s.organization_id = $1
          AND s.status IN ('PENDING', 'ERROR', 'NOT_CONFIGURED', 'CONTINGENCY', 'SENT', 'UNKNOWN')
          AND s.review_required_at IS NULL
          AND (s.next_attempt_at IS NULL OR s.next_attempt_at <= now())
          AND s.country_code <> ALL($3::varchar[])
          AND ($4::int IS NULL
               OR (CASE WHEN s.status = 'SENT' THEN 0 ELSE 1 END, s.created_at, s.id)
                  > ($4::int, ($5::timestamp AT TIME ZONE 'UTC'), $6::uuid))
        ORDER BY CASE WHEN s.status = 'SENT' THEN 0 ELSE 1 END, s.created_at, s.id
        LIMIT $2`,
      [organizationId, limit, [...skipCountries], after ? (after.poll ? 0 : 1) : null, after?.queuedAt ?? null, after?.id ?? null],
    );
  }

  /**
   * What the company owes each market's authority from an outage (R-09), for the reconciler's gate:
   * how many, the oldest of them not due yet, the outage, and the probes awaiting a verdict.
   * `countryCode` narrows it to one market.
   */
  async owedBacklogs(organizationId: string, countryCode?: string): Promise<OwedBacklog[]> {
    const rows: Array<{
      countryCode: string;
      owed: number;
      waitingAt: string | null;
      waitingId: string | null;
      unreachableAt: Date | null;
      probesInFlight: number;
    }> = await this.dataSource.query(
      `WITH owed AS (
         SELECT o.country_code, o.created_at, o.id, o.next_attempt_at FROM fiscal_submissions o
          WHERE o.organization_id = $1 AND ${owedFromOutageSql('o')} AND ($2::varchar IS NULL OR o.country_code = $2)
       ), markets AS (
         SELECT country_code, count(*)::int AS owed FROM owed GROUP BY country_code
       )
       SELECT m.country_code AS "countryCode", m.owed,
              w.queued_at AS "waitingAt", w.id AS "waitingId",
              r.unreachable_at AS "unreachableAt",
              (SELECT count(*)::int FROM fiscal_submissions f
                WHERE f.organization_id = $1 AND f.country_code = m.country_code AND f.status = 'SENT'
                  AND r.unreachable_at IS NOT NULL AND f.sent_at > r.unreachable_at
                  AND f.sent_at > now() - interval '${PROBE_PATIENCE_MINUTES} minutes') AS "probesInFlight"
         FROM markets m
         LEFT JOIN LATERAL (
           SELECT ${QUEUED_AT('w')} AS queued_at, w.id FROM owed w
            WHERE w.country_code = m.country_code AND w.next_attempt_at > now()
            ORDER BY w.created_at, w.id LIMIT 1
         ) w ON true
         LEFT JOIN fiscal_authority_reachability r ON r.organization_id = $1 AND r.country_code = m.country_code`,
      [organizationId, countryCode?.toUpperCase() ?? null],
    );
    return rows.map((row) => ({
      countryCode: row.countryCode,
      owed: row.owed,
      waiting: row.waitingAt && row.waitingId ? { queuedAt: row.waitingAt, id: row.waitingId } : null,
      unreachableAt: row.unreachableAt ? new Date(row.unreachableAt) : null,
      probesInFlight: row.probesInFlight,
    }));
  }

  /**
   * Make what is owed from an outage due now (R-09): all of it once the authority has decided on a
   * document sent since, or the oldest `limit` to probe it. Never a document in the middle of an
   * exchange (an attempt still open): that one is in flight, and making it due would only have it
   * asked about. A document claimed and still sealing may lose its claim to the reconciler; the
   * claim's fence stops the worker that lost it before anything leaves. Returns how many.
   */
  async rearmOwed(organizationId: string, countryCode: string, limit?: number): Promise<number> {
    const result = await this.dataSource.query(
      `UPDATE fiscal_submissions s SET next_attempt_at = NULL, updated_at = now()
        WHERE s.id IN (
          SELECT o.id FROM fiscal_submissions o
           WHERE o.organization_id = $1 AND o.country_code = $2 AND ${owedFromOutageSql('o')}
           ORDER BY o.created_at, o.id
           LIMIT $3
        )
          AND s.organization_id = $1
          AND s.next_attempt_at > now()
          AND NOT EXISTS (
            SELECT 1 FROM fiscal_submission_attempts a
             WHERE a.organization_id = s.organization_id AND a.submission_id = s.id AND a.finished_at IS NULL
          )
        RETURNING s.id`,
      [organizationId, countryCode.toUpperCase(), limit ?? null],
    );
    return returnedRows(result).length;
  }

  /**
   * What the market's authority says of its services for this tenant's environment: up, down, or
   * unknown (null) where it offers no status channel or it could not be read (L-11, R-09).
   */
  async authorityAvailability(organizationId: string, countryCode: string): Promise<boolean | null> {
    const adapter = this.registry.forCountry(countryCode);
    if (!adapter?.authorityAvailable) return null;
    try {
      return await adapter.authorityAvailable(organizationId);
    } catch {
      return null;
    }
  }

  /**
   * Whether the market's authority has said its services are down for this tenant's environment.
   * Unknown counts as up: only an explicit announcement holds the queue back (L-11).
   */
  async authorityAnnouncedDown(organizationId: string, countryCode: string): Promise<boolean> {
    return (await this.authorityAvailability(organizationId, countryCode)) === false;
  }

  /** Documents left for a person to review, oldest first (F-01, F-03). */
  async findNeedingReview(organizationId: string, limit = 100): Promise<FiscalSubmission[]> {
    return this.dataSource
      .getRepository(FiscalSubmission)
      .createQueryBuilder('s')
      .where('s.organization_id = :organizationId AND s.review_required_at IS NOT NULL', { organizationId })
      .orderBy('s.review_required_at', 'ASC')
      .limit(Math.min(Math.max(limit, 1), 500))
      .getMany();
  }

  async findByInvoice(invoiceId: string, organizationId: string): Promise<FiscalSubmission | null> {
    return this.dataSource.getRepository(FiscalSubmission).findOne({ where: { invoiceId, organizationId } });
  }

  /** A person asks for another attempt now. A verdict already given is not reopened. */
  async retryNow(submissionId: string, organizationId: string): Promise<FiscalSubmission> {
    const submission = await this.dataSource.getRepository(FiscalSubmission).findOne({ where: { id: submissionId, organizationId } });
    if (!submission) throw new NotFoundError('einvoicing.submission_not_found');
    if (FINAL.includes(submission.status)) {
      throw new ConflictError('einvoicing.submission_already_decided', { status: submission.status });
    }
    // A person looked at it: the review mark and the polling budget start over (F-03).
    await this.patch(submission.id, organizationId, { nextAttemptAt: null, reviewRequiredAt: null, statusPolls: 0 });
    return (submission.status === FiscalSubmissionStatus.SENT
      ? await this.poll(submission.id, organizationId)
      : await this.processSubmission(submission.id, organizationId)) ?? submission;
  }

  /** Settings were saved: what waited for them is due now, not in an hour. */
  async requeueNotConfigured(organizationId: string, countryCode: string): Promise<number> {
    const result = await this.dataSource.query(
      `UPDATE fiscal_submissions SET next_attempt_at = NULL, updated_at = now()
        WHERE organization_id = $1 AND country_code = $2 AND status = 'NOT_CONFIGURED'
        RETURNING id`,
      [organizationId, countryCode.toUpperCase()],
    );
    return returnedRows(result).length;
  }

  // ── internals ────────────────────────────────────────────────────────────────────────────────

  /**
   * Reserve one submission for this worker. The `UPDATE … WHERE (due) RETURNING` is atomic: of two
   * workers racing for the same row, exactly one gets it back.
   */
  private async claim(
    organizationId: string,
    match: string,
    value: string,
    statuses: FiscalSubmissionStatus[],
  ): Promise<FiscalSubmission | null> {
    const result = await this.dataSource.query(
      `UPDATE fiscal_submissions
          SET attempts = attempts + 1, next_attempt_at = now() + interval '${LEASE_MINUTES} minutes', updated_at = now()
        WHERE organization_id = $1 AND ${match}
          AND status = ANY($3::fiscal_submissions_status_enum[])
          AND review_required_at IS NULL
          AND (next_attempt_at IS NULL OR next_attempt_at <= now())
        RETURNING id`,
      [organizationId, value, statuses],
    );
    const id = returnedRows<{ id: string }>(result)[0]?.id;
    if (!id) return null;
    return this.dataSource.getRepository(FiscalSubmission).findOne({ where: { id, organizationId } });
  }

  private async contextFor(submission: FiscalSubmission): Promise<FiscalRegimeContext> {
    return asReplacement(await this.documentContextFor(submission), submission);
  }

  private async documentContextFor(submission: FiscalSubmission): Promise<FiscalRegimeContext> {
    const manager = this.dataSource.manager;
    // `claim` has already counted this run, so the document's attempts ARE the number of this one.
    const rejected: Array<{ tracking_id: string }> = await manager.query(
      `SELECT "tracking_id" FROM "fiscal_submission_rejections"
        WHERE "submission_id" = $1 AND "organization_id" = $2 AND "tracking_id" IS NOT NULL`,
      [submission.id, submission.organizationId],
    );
    return this.documentContext(manager, submission, {
      attempt: attemptsOfDocument(submission),
      rejectedTrackingIds: rejected.map((row) => row.tracking_id),
    });
  }

  /**
   * The document a regime builds, read through `manager`: the outbox's own connection when it
   * transmits, the issuing transaction when issuance checks it beforehand (QA-05). One reader for
   * both, so the document checked is the document sent.
   */
  private async documentContext(
    manager: EntityManager,
    document: DocumentRef,
    run: Pick<FiscalRegimeContext, 'attempt' | 'rejectedTrackingIds'>,
  ): Promise<FiscalRegimeContext> {
    const { organizationId } = document;
    const base = { organizationId, manager, ...run };
    if (document.vendorBillId) {
      // Read through Purchasing's own source: electronic invoicing does not import its tables.
      // One documented on paper during a contingency is read as the type of the e-CF that replaces it.
      const purchase = await this.purchases
        .requireSource(VENDOR_BILL_PURCHASES)
        .read(manager, organizationId, document.vendorBillId, document.replacesFiscalNumber ? document.documentType : null);
      if (!purchase?.fiscalNumber) throw new NotFoundError('einvoicing.invoice_not_found');
      return { ...base, invoice: purchaseAsInvoice(purchase, document.countryCode) };
    }
    if (document.posSaleId || document.posSaleReturnId) {
      const rows: Array<{ country: string | null; timezone: string | null }> = await manager.query(
        `SELECT "country", "timezone" FROM "organizations" WHERE "id" = $1`,
        [organizationId],
      );
      const timeZone = organizationTimeZone(rows[0]);
      if (document.posSaleReturnId) {
        const saleReturn = await manager.findOne(PosSaleReturn, {
          where: { id: document.posSaleReturnId, organizationId },
        });
        const sale = saleReturn
          ? await manager.findOne(PosSale, { where: { id: saleReturn.posSaleId, organizationId } })
          : null;
        if (!saleReturn || !sale?.fiscalNumber) throw new NotFoundError('einvoicing.invoice_not_found');
        const referenceCode = adjustmentCodeFor(
          document.countryCode,
          saleReturn.fullReturn && !saleReturn.late ? 'ANNULMENT' : 'GOODS_RETURN',
          'CREDIT_NOTE',
        );
        if (!referenceCode) throw new NotFoundError('einvoicing.invoice_not_found');
        return {
          ...base,
          invoice: posReturnAsInvoice(saleReturn, sale, timeZone),
          modifies: {
            fiscalNumber: sale.fiscalNumber,
            issuedOn: fiscalDate(timeZone, sale.createdAt),
            total: Number(sale.total),
            referenceCode,
            reason: saleReturn.reason,
          },
        };
      }
      const sale = await manager.findOne(PosSale, { where: { id: document.posSaleId as string, organizationId } });
      if (!sale) throw new NotFoundError('einvoicing.invoice_not_found');
      return { ...base, invoice: posSaleAsInvoice(sale, timeZone), settlement: settlementOf(sale) };
    }
    const invoice = await manager.findOne(Invoice, {
      where: { id: document.invoiceId as string, organizationId },
      // The customer too: the comprobante names the buyer's e-mail and contact, which the invoice
      // does not copy (audit 2026-12-13, I-04), and the RNC and name fall back to it.
      relations: ['lineItems', 'customer'],
    });
    if (!invoice) throw new NotFoundError('einvoicing.invoice_not_found');
    return { ...base, invoice };
  }

  private async record(
    submission: FiscalSubmission,
    result: FiscalTransmissionResult,
    documentKey: string | null,
    assigned: AuthorityAssignedNumber | null = null,
    extra: Partial<FiscalSubmission> = {},
  ): Promise<FiscalSubmission> {
    // The number the authority settled, recorded only once it accepted: a number it refused is a
    // number it considers unused, and writing it on the document would claim an authorisation that
    // does not exist.
    if (assigned && (result.status === 'ACCEPTED' || result.status === 'ACCEPTED_WITH_OBSERVATIONS')) {
      await this.settleNumber(submission, assigned);
    }
    const recorded = await this.recorded(submission, result, documentKey, assigned, extra);
    if (FINAL.includes(recorded.status)) await this.releaseNotesAwaiting(submission);
    // A verdict on a document sent after the authority was last found unreachable ends the outage:
    // what is owed from it may go now, oldest first (R-09).
    if (AUTHORITY_VERDICTS.includes(recorded.status)) {
      const sentAt = recorded.sentAt ? new Date(recorded.sentAt) : new Date();
      await this.noteReachability(() => this.conduct.markAnswered(submission.organizationId, submission.countryCode, sentAt));
    }
    return recorded;
  }

  /**
   * Write the authority's number onto the document it belongs to.
   *
   * Only where the document has none: an issued number is never overwritten, so a retry that finds
   * the document already authorised leaves the number the authority first granted.
   */
  private async settleNumber(submission: FiscalSubmission, assigned: AuthorityAssignedNumber): Promise<void> {
    // A till sale draws its number from the company's range before it is sent: there is none to settle.
    if (!submission.invoiceId) return;
    await this.dataSource
      .createQueryBuilder()
      .update(Invoice)
      .set({
        fiscalNumber: assigned.fiscalNumber,
        fiscalSequence: assigned.sequence,
        fiscalSeries: assigned.series,
      })
      .where('id = :id AND organization_id = :organizationId AND fiscal_number IS NULL', {
        id: submission.invoiceId,
        organizationId: submission.organizationId,
      })
      .execute();
  }

  private async recorded(
    submission: FiscalSubmission,
    result: FiscalTransmissionResult,
    documentKey: string | null,
    assigned: AuthorityAssignedNumber | null,
    extra: Partial<FiscalSubmission> = {},
  ): Promise<FiscalSubmission> {
    // A document whose fate is unknown stays so until the authority settles it: a later attempt that
    // could not even reach the authority (a contingency) does not make it «just owed» again.
    const stillUnknown = submission.status === FiscalSubmissionStatus.UNKNOWN;
    const said = spoken(result);
    const base = {
      ...extra,
      messages: authorityWordsAfter(submission, result),
      messageCodes: authorityCodesAfter(submission, result),
      response: result.raw ?? null,
      lastError: null,
      // What the authority said of the number, kept until it says otherwise (audit 2026-12-12, N-02).
      ...(typeof result.sequenceConsumed === 'boolean' ? { sequenceConsumed: result.sequenceConsumed } : {}),
    };
    switch (result.status) {
      case 'ACCEPTED':
      case 'ACCEPTED_WITH_OBSERVATIONS':
        return this.finish(submission, {
          ...base,
          // The submission carries the document's number as well, so the outbox is readable on its
          // own: it is the record of what was filed.
          ...(assigned ? { fiscalNumber: assigned.fiscalNumber } : {}),
          status:
            result.status === 'ACCEPTED'
              ? FiscalSubmissionStatus.ACCEPTED
              : FiscalSubmissionStatus.ACCEPTED_WITH_OBSERVATIONS,
          trackingId: result.trackingId ?? submission.trackingId ?? null,
          authorization: result.authorization ?? null,
          sentAt: submission.sentAt ?? new Date(),
          respondedAt: new Date(),
          nextAttemptAt: null,
          outcomeUnknownSince: null,
        }, said.notice);
      case 'CONTINGENCY': {
        // The document is issued and owed (Decreto 587-24, arts. 40.1 and 43): kept, retried with a
        // growing interval, and surfaced as an error once the outage has outlived a day.
        const since = submission.contingencySince ?? new Date();
        if (stillUnknown) return this.unknownOutcome(submission, { ...result, status: 'UNKNOWN' }, base);
        return this.finish(submission, {
          ...base,
          contingencySince: since,
          status:
            Date.now() - since.getTime() >= CONTINGENCY_SURFACED_AFTER_MS
              ? FiscalSubmissionStatus.ERROR
              : FiscalSubmissionStatus.CONTINGENCY,
          nextAttemptAt: minutesFromNow(contingencyRetryMinutes(attemptsOfDocument(submission))),
        }, said.notice ?? { messageKey: AUTHORITY_UNREACHABLE });
      }
      case 'UNKNOWN':
        return this.unknownOutcome(submission, result, base);
      case 'REJECTED':
        // The handle of the rejected submission is kept: it is how the rejection is archived when the
        // document is corrected, and how a later reconciliation tells that old rejection from the
        // corrected document's fate (`rejectedTrackingIds`).
        return this.finish(submission, {
          ...base,
          status: FiscalSubmissionStatus.REJECTED,
          trackingId: result.trackingId ?? submission.trackingId ?? null,
          sentAt: submission.sentAt ?? new Date(),
          respondedAt: new Date(),
          nextAttemptAt: null,
          outcomeUnknownSince: null,
        }, said.notice);
      case 'NOT_CONFIGURED':
        // Refused credentials stop the exchange for the whole company, not just this document: the
        // next authentication would be refused the same way (F-02).
        if (result.credentialsRefused) {
          await this.conduct.suspend(submission.organizationId, submission.countryCode, spoken(result).words);
        }
        // A document already received (SENT), or that may have been (UNKNOWN), keeps that status: the
        // settings problem stops the exchange, it does not make the document merely owed.
        return this.finish(submission, {
          ...base,
          status:
            submission.status === FiscalSubmissionStatus.SENT || stillUnknown ? submission.status : FiscalSubmissionStatus.NOT_CONFIGURED,
          nextAttemptAt: minutesFromNow(NOT_CONFIGURED_RETRY_MINUTES),
        }, said.notice);
      case 'PENDING':
      default: {
        const handle = result.trackingId ?? submission.trackingId ?? documentKey;
        const sentAt = submission.sentAt ?? new Date();
        // Received, or possibly received: ask, do not resend. Without any handle to ask by, the
        // authority assigns the identity on acceptance and a resend cannot duplicate it.
        if (handle && statusPollingExhausted(submission.statusPolls ?? 0, sentAt)) {
          this.logger.warn(`${submission.countryCode}: submission ${submission.id} has no verdict after ${submission.statusPolls} queries; left for review`);
          return this.finish(submission, {
            ...base,
            status: FiscalSubmissionStatus.SENT,
            trackingId: result.trackingId ?? submission.trackingId ?? null,
            sentAt,
            lastError: VERDICT_OVERDUE,
            reviewRequiredAt: new Date(),
            nextAttemptAt: null,
            outcomeUnknownSince: null,
          }, { messageKey: VERDICT_OVERDUE, params: { polls: submission.statusPolls ?? 0 } });
        }
        return this.finish(submission, {
          ...base,
          status: handle ? FiscalSubmissionStatus.SENT : FiscalSubmissionStatus.ERROR,
          trackingId: result.trackingId ?? submission.trackingId ?? null,
          sentAt,
          nextAttemptAt: minutesFromNow(handle ? statusPollMinutes(submission.statusPolls ?? 0) : backoffMinutes(attemptsOfDocument(submission))),
          // Received, with a handle to ask by: no longer of unknown fate.
          ...(handle ? { outcomeUnknownSince: null } : {}),
        }, said.notice);
      }
    }
  }

  /**
   * The document may be at the authority and nobody knows its fate (audit 2026-12-13, H-02). It is
   * owed until settled — the 72-hour term of Decreto 587-24 art. 40.1 runs from the first moment it
   * was not delivered for sure — and reconciled on a growing interval. It goes to a person when the
   * regime cannot settle it automatically (nothing to ask in the environment, a «duplicate» it cannot
   * trace), or once it has been unknown for a day.
   */
  private unknownOutcome(submission: FiscalSubmission, result: FiscalTransmissionResult, base: Partial<FiscalSubmission>): Promise<FiscalSubmission> {
    const since = submission.outcomeUnknownSince && submission.status === FiscalSubmissionStatus.UNKNOWN ? new Date(submission.outcomeUnknownSince) : new Date();
    const overdue = Date.now() - since.getTime() >= UNKNOWN_SURFACED_AFTER_MS;
    const reason = typeof result.evidence?.['reason'] === 'string' ? (result.evidence['reason'] as string) : 'einvoicing.do.send_outcome_unknown';
    const said = spoken(result).notice ?? (isCatalogueKey(reason) ? { messageKey: reason } : { messageKey: EXCHANGE_INTERRUPTED, params: { detail: reason } });
    const notice: FiscalNotice = overdue
      ? { messageKey: OUTCOME_UNKNOWN_OVERDUE, params: { hours: Math.floor((Date.now() - since.getTime()) / 3_600_000), cause: said } }
      : said;
    const review = Boolean(result.requiresReview) || overdue;
    this.logger.warn(
      { event: 'fiscal_outcome_unknown', submissionId: submission.id, country: submission.countryCode, reason, review },
      `${submission.countryCode}: submission ${submission.id} outcome unknown (${reason})${review ? '; left for review' : ''}`,
    );
    return this.finish(submission, {
      ...base,
      status: FiscalSubmissionStatus.UNKNOWN,
      lastError: reason,
      outcomeUnknownSince: since,
      contingencySince: submission.contingencySince ?? since,
      ...(review ? { reviewRequiredAt: new Date(), nextAttemptAt: null } : { nextAttemptAt: minutesFromNow(reconcileMinutes(attemptsOfDocument(submission))) }),
    }, notice);
  }

  private async failure(
    submission: FiscalSubmission,
    error: unknown,
    adapter: FiscalRegimeAdapter,
    keep?: FiscalSubmissionStatus,
  ): Promise<FiscalSubmission> {
    if (error instanceof FiscalCredentialsRefusedError) {
      const message = error.messageKey;
      const detail = [...error.authorityMessages];
      await this.conduct.suspend(submission.organizationId, submission.countryCode, detail);
      return this.finish(
        submission,
        {
          status: keep ?? FiscalSubmissionStatus.NOT_CONFIGURED,
          lastError: message,
          // The authority's answer to the authentication: its words, replacing an earlier answer's.
          messages: detail.length ? detail : submission.messages ?? [],
          // An authentication's answer carries no code; earlier words keep theirs.
          messageCodes: detail.length ? {} : submission.messageCodes ?? {},
          nextAttemptAt: minutesFromNow(NOT_CONFIGURED_RETRY_MINUTES),
        },
        // The authority's words cited, each worded in the reader's language where it is known.
        { messageKey: message, params: { detail: citedAuthorityMessages(submission.countryCode, detail) } },
      );
    }
    if (error instanceof RegimeNotConfigured) {
      return this.finish(
        submission,
        {
          status: keep ?? FiscalSubmissionStatus.NOT_CONFIGURED,
          lastError: error.messageKey,
          nextAttemptAt: minutesFromNow(NOT_CONFIGURED_RETRY_MINUTES),
        },
        error.notice,
      );
    }
    if (error instanceof FiscalDocumentRefusedError) return this.refused(submission, error, adapter, keep);
    const message = (error as { messageKey?: string; message?: string })?.messageKey ?? (error as Error)?.message ?? String(error);
    this.logger.warn(`${adapter.regime}: submission ${submission.id} failed — ${message}`);
    // Ours to say, never among the authority's words (QA-25): a catalogue key with its data, or an
    // unforeseen failure quoted as what it is.
    const notice: FiscalNotice = isCatalogueKey(message)
      ? { messageKey: message, params: { ...((error as { params?: Record<string, unknown> }).params ?? {}) } }
      : { messageKey: STEP_FAILED, params: { detail: message.slice(0, 300) } };
    // Retries are not endless (the standards: suspend and escalate once they are spent). A status
    // query counts against its own budget; a send, against the attempts.
    const exhausted =
      keep === FiscalSubmissionStatus.SENT
        ? statusPollingExhausted(submission.statusPolls ?? 0, submission.sentAt)
        : !submission.contingencySince && attemptsOfDocument(submission) >= MAX_ERROR_ATTEMPTS;
    return this.finish(submission, {
      // A failure on our side after the fate became unknown leaves it unknown (H-02).
      status: keep ?? (submission.status === FiscalSubmissionStatus.UNKNOWN ? FiscalSubmissionStatus.UNKNOWN : FiscalSubmissionStatus.ERROR),
      lastError: message,
      ...(exhausted
        ? { reviewRequiredAt: new Date(), nextAttemptAt: null }
        : {
            nextAttemptAt: minutesFromNow(
              keep === FiscalSubmissionStatus.SENT ? statusPollMinutes(submission.statusPolls ?? 0) : backoffMinutes(attemptsOfDocument(submission)),
            ),
          }),
    }, notice);
  }

  /**
   * The regime refused the document itself — its rules or its schema — before anything was signed
   * or sent (QA-05). No retry changes a document's data, so none is scheduled: it is handed to a
   * person at once, to be corrected and sent again, or withdrawn. Its reasons are kept as keys and
   * data (`refusal`), the last refusal's only, and not among `messages`: those are the authority's
   * words, and the authority never saw this document (QA-25). `lastError` carries the refusal's own
   * key, so a screen can tell this stop from a failure that is still retried.
   */
  private refused(
    submission: FiscalSubmission,
    error: FiscalDocumentRefusedError,
    adapter: FiscalRegimeAdapter,
    keep?: FiscalSubmissionStatus,
  ): Promise<FiscalSubmission> {
    this.logger.warn(
      { event: 'fiscal_document_refused', regime: adapter.regime, submissionId: submission.id, fields: error.issues.map((issue) => issue.field) },
      `${adapter.regime}: submission ${submission.id} refused before transmission`,
    );
    return this.finish(submission, {
      status: keep ?? (submission.status === FiscalSubmissionStatus.UNKNOWN ? FiscalSubmissionStatus.UNKNOWN : FiscalSubmissionStatus.ERROR),
      lastError: DOCUMENT_REFUSED,
      refusal: {
        issues: error.issues.map((issue) => ({ field: issue.field, messageKey: issue.messageKey, params: { ...(issue.params ?? {}) } })),
        at: new Date().toISOString(),
      },
      reviewRequiredAt: new Date(),
      nextAttemptAt: null,
      // The refusal is its own record, worded reason by reason: no notice repeats it.
    }, null);
  }

  /**
   * Write the outcome of a claimed attempt — fenced by the claim (`attempts`): a worker whose claim
   * was taken over writes nothing over the worker that holds it now, and is answered with the row as
   * that worker left it (audit 2026-12-13, H-02).
   */
  /**
   * The end of a step: what it learnt, written under the claim. `notice` is what this application has
   * to say of where the document now stands — required, so no step can end without deciding it: the
   * same cause as before counts another occurrence, another cause replaces it, none clears it (QA-25).
   */
  private async finish(submission: FiscalSubmission, outcome: Partial<FiscalSubmission>, notice: FiscalNotice | null | undefined): Promise<FiscalSubmission> {
    const changes: Partial<FiscalSubmission> = { ...outcome, notice: noticeAfter(submission.notice, notice) };
    const written = await this.writeFenced(submission, changes);
    if (!written) {
      this.logger.warn({ event: 'fiscal_claim_lost', submissionId: submission.id, attempt: submission.attempts }, 'outcome not written: the claim was lost');
      return (await this.dataSource.getRepository(FiscalSubmission).findOne({ where: { id: submission.id, organizationId: submission.organizationId } })) ?? submission;
    }
    return { ...submission, ...changes } as FiscalSubmission;
  }

  /** A fenced write in the middle of an attempt: a lost claim stops the attempt there. */
  private async fencedPatch(submission: FiscalSubmission, changes: Partial<FiscalSubmission>): Promise<void> {
    if (!(await this.writeFenced(submission, changes))) throw new LeaseLostError(submission.id, submission.attempts);
  }

  private async writeFenced(submission: FiscalSubmission, changes: Partial<FiscalSubmission>): Promise<boolean> {
    const result = await this.dataSource
      .createQueryBuilder()
      .update(FiscalSubmission)
      .set(changes as never)
      .where('id = :id AND organization_id = :organizationId AND attempts = :attempts', {
        id: submission.id,
        organizationId: submission.organizationId,
        attempts: submission.attempts,
      })
      .execute();
    return (result.affected ?? 0) > 0;
  }

  private async patch(id: string, organizationId: string, changes: Partial<FiscalSubmission>): Promise<void> {
    await this.dataSource.getRepository(FiscalSubmission).update({ id, organizationId }, changes as never);
  }
}

/**
 * The context of a submission that replaces a pre-printed document (Decreto 587-24, art. 41): the
 * document is described with the REPLACING e-CF's number, type and range expiry, which the
 * submission holds, and names what it replaces. The invoice itself keeps the paper number its buyer
 * holds; only this transmission carries the electronic one.
 */
export function asReplacement(context: FiscalRegimeContext, submission: FiscalSubmission): FiscalRegimeContext {
  if (!submission.replacesFiscalNumber || !submission.replacesIssuedOn) return context;
  const referenceCode = knownMarket(submission.countryCode)?.documents.contingency?.replacementReferenceCode;
  if (!referenceCode) return context;
  return {
    ...context,
    invoice: Object.assign(Object.create(Object.getPrototypeOf(context.invoice)), context.invoice, {
      fiscalNumber: submission.fiscalNumber ?? null,
      fiscalDocumentType: submission.documentType ?? null,
      fiscalNumberExpiresAt: submission.sequenceExpiresOn ?? null,
    }),
    replaces: { fiscalNumber: submission.replacesFiscalNumber, issuedOn: String(submission.replacesIssuedOn), referenceCode },
  };
}

/**
 * Whether an attempt ended because the authority could not be reached — the outcome after which
 * nothing more is sent to it in the same pass. An error on our side (`lastError`) is not one.
 */
export function foundAuthorityUnreachable(after: Pick<FiscalSubmission, 'status' | 'contingencySince' | 'lastError'> | null): boolean {
  if (!after?.contingencySince) return false;
  return (
    after.status === FiscalSubmissionStatus.CONTINGENCY ||
    (after.status === FiscalSubmissionStatus.ERROR && !after.lastError) ||
    // An exchange that timed out or a lookup that went unanswered (H-02): the authority is not
    // answering, and every further document sent now would only join the ones of unknown fate.
    (after.status === FiscalSubmissionStatus.UNKNOWN && AUTHORITY_SILENT.has(after.lastError ?? ''))
  );
}

/** The reasons for an `UNKNOWN` outcome that mean the authority did not answer, not something about the document. */
const AUTHORITY_SILENT = new Set(['einvoicing.do.send_outcome_unknown', 'einvoicing.do.lookup_failed', 'transmit_threw']);

/**
 * A submission as a screen may see it.
 *
 * The sealed payload and the authority's raw response stay on the server: both are large, neither
 * is for a screen, and the payload is the evidence of what was declared — it is downloaded from its
 * own route, as a file, by whoever may read the document.
 */
export function visibleSubmission(submission: FiscalSubmission): VisibleSubmission {
  const visible: Partial<FiscalSubmission> = { ...submission };
  delete visible.payload;
  delete visible.response;
  delete visible.attemptsBefore;
  return {
    ...(visible as Omit<FiscalSubmission, 'payload' | 'response' | 'attemptsBefore'>),
    // The document's own, as a reader counts them: not its rejected predecessor's.
    attempts: attemptsOfDocument(submission),
    authorityMessages: authorityMessagesOf(submission.countryCode, submission.messages, submission.messageCodes),
  };
}

/**
 * A submission as a screen sees it: without its payload and raw response, and with the authority's
 * words as a screen shows them — each kept as it was written, with its code, and the key that says
 * it in the reader's language where the market's catalogue recognises it.
 */
export type VisibleSubmission = Omit<FiscalSubmission, 'payload' | 'response' | 'attemptsBefore'> & { authorityMessages: AuthorityMessageView[] };

/** An exchange as a screen sees it, with the authority's words as `VisibleSubmission` has them. */
export type VisibleAttempt = FiscalSubmissionAttempt & { authorityMessages: AuthorityMessageView[] };

/** The rows of an `UPDATE … RETURNING`: the postgres driver answers `[rows, affectedCount]`. */
function returnedRows<T>(result: unknown): T[] {
  if (Array.isArray(result) && Array.isArray(result[0])) return result[0] as T[];
  return Array.isArray(result) ? (result as T[]) : [];
}

/** Whether a text is a catalogue key of this module, as opposed to anyone's prose. */
function isCatalogueKey(text: string): boolean {
  return /^einvoicing\.[a-z_.]+$/.test(text);
}

/** A key cited as a message of its own, worded by the reader; any other text quoted as it is. */
function citedOrText(text: string): string | { messageKey: string } {
  return isCatalogueKey(text) ? { messageKey: text } : text.slice(0, 300);
}

/**
 * What a result says, by who says it (QA-25): the authority's words, and the regime's own notice. A
 * catalogue key among the messages is the regime speaking, not the authority — a regime that put one
 * there has it taken as its notice, never shown as the authority's.
 */
export function spoken(result: FiscalTransmissionResult): { words: string[]; notice: FiscalNotice | null } {
  const messages = (result.messages ?? []).filter((message) => typeof message === 'string' && message.trim() !== '');
  const words = [...new Set(messages.filter((message) => !isCatalogueKey(message)))];
  const stray = messages.find(isCatalogueKey);
  return { words, notice: result.notice ?? (stray ? { messageKey: stray } : null) };
}

/**
 * The authority's words a document carries after an exchange (QA-25). An answer that says something
 * replaces what an earlier one said; a verdict replaces it even when it says nothing, because the
 * earlier words were about an exchange the verdict superseded. An exchange that did not reach the
 * authority, or in which it only said «still working», leaves what it last said.
 */
export function authorityWordsAfter(submission: Pick<FiscalSubmission, 'messages'>, result: FiscalTransmissionResult): string[] {
  const { words } = spoken(result);
  if (words.length) return words;
  const verdict = result.status === 'ACCEPTED' || result.status === 'ACCEPTED_WITH_OBSERVATIONS' || result.status === 'REJECTED';
  return verdict ? [] : submission.messages ?? [];
}

/**
 * The authority's codes a document carries after an exchange: those of the words it carries, by the
 * same rule (`authorityWordsAfter`) — a code never outlives its words, and never stands without them.
 */
export function authorityCodesAfter(
  submission: Pick<FiscalSubmission, 'messages' | 'messageCodes'>,
  result: FiscalTransmissionResult,
): Record<string, string> {
  const words = authorityWordsAfter(submission, result);
  return spoken(result).words.length ? codesOf(words, result.messageCodes) : codesOf(words, submission.messageCodes);
}

/** The codes of these words, and of no others. */
function codesOf(words: readonly string[], codes: Readonly<Record<string, string>> | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const word of words) {
    const code = codes?.[word];
    if (typeof code === 'string' && code !== '') out[word] = code;
  }
  return out;
}

/** SHA-256 of a sealed document, as the database computes `payload_sha256`. */
export function digestOf(payload: string): string {
  return createHash('sha256').update(payload, 'utf8').digest('hex');
}

/** What an outcome says of the delivery, where the regime did not say. */
function deliveryFor(status: FiscalTransmissionResult['status']): FiscalDelivery {
  switch (status) {
    case 'CONTINGENCY':
    case 'NOT_CONFIGURED':
      return FiscalDelivery.NOT_DELIVERED;
    case 'UNKNOWN':
      return FiscalDelivery.UNKNOWN;
    default:
      return FiscalDelivery.DELIVERED;
  }
}

function minutesFromNow(minutes: number): Date {
  return new Date(Date.now() + minutes * 60_000);
}

/** 2^attempts minutes, capped: a transient fault clears quickly, a persistent one stops hammering. */
export function backoffMinutes(attempts: number): number {
  return Math.min(MAX_BACKOFF_MINUTES, 2 ** Math.max(1, Math.min(attempts, 10)));
}

/** What a printed receipt carries of its electronic document; see `FiscalSubmissionService.printedStamp`. */
export interface PrintedFiscalStamp {
  documentType: string | null;
  status: FiscalSubmissionStatus;
  /** The Dominican código de seguridad: the first six characters of the signature's digest. */
  securityCode: string | null;
  /** The signing time as the signed document states it (`dd-MM-aaaa HH:mm:ss` in the DGII's case). */
  signedAt: string | null;
  verificationUrl: string | null;
  qrDataUri: string | null;
  contingencyLegend: string | null;
}

function issuerNotice({ source }: IssuerStanding): Record<string, unknown> {
  return { authority: source?.authority, date: source?.publishedOn };
}
