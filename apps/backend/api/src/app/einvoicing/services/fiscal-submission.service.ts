import { fiscalQrDataUri } from '../fiscal-qr';
import { Injectable, Logger } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { FiscalSubmission, FiscalSubmissionStatus, receivedByAuthority } from '../entities/fiscal-submission.entity';
import { Invoice } from '../../invoices/entities/invoice.entity';
import { FiscalRegimeRegistry } from '../regimes/fiscal-regime.registry';
import {
  AuthorityAssignedNumber,
  FiscalRegimeAdapter,
  FiscalRegimeContext,
  FiscalTransmissionResult,
  RegimeNotConfigured,
  SealedFiscalDocument,
  FiscalCredentialsRefusedError,
} from '../regimes/fiscal-regime.types';
import { NotFoundError, ConflictError } from '../../i18n/localized.exception';
import { I18nService } from '../../i18n/i18n.service';
import { currentLanguage } from '../../i18n/request-locale';
import { TransmissionConfigService } from './transmission-config.service';
import { PosSale } from '../../pos/entities/pos-sale.entity';
import { posReturnAsInvoice, posSaleAsInvoice, settlementOf } from '../../pos/pos-sale-fiscal-document';
import { PosSaleReturn } from '../../pos/entities/pos-sale-return.entity';
import { fiscalDate, organizationTimeZone } from '../../shared/fiscal-clock';
import { adjustmentCodeFor, knownMarket } from '../../markets';
import { AuthorityConductService } from './authority-conduct.service';

/** How long a claimed submission is reserved for the worker that claimed it. */
const LEASE_MINUTES = 5;
/** A tenant that has not configured its regime is retried hourly, and at once when it saves settings. */
const NOT_CONFIGURED_RETRY_MINUTES = 60;
/** The base interval of the contingency retries (see `contingencyRetryMinutes`). */
const POLL_MINUTES = 10;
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
];
const FINAL = [
  FiscalSubmissionStatus.ACCEPTED,
  FiscalSubmissionStatus.ACCEPTED_WITH_OBSERVATIONS,
  FiscalSubmissionStatus.REJECTED,
];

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

  /** The same as `processPosSale`, for a till return's credit note. */
  async processPosReturn(returnId: string, organizationId: string, onSealed?: () => void): Promise<FiscalSubmission | null> {
    const claimed = await this.claim(organizationId, `pos_sale_return_id = $2`, returnId, RETRIABLE);
    if (!claimed) {
      return this.dataSource.getRepository(FiscalSubmission).findOne({ where: { posSaleReturnId: returnId, organizationId } });
    }
    return this.run(claimed, onSealed);
  }

  /**
   * Build, seal and transmit one invoice's document, if it is due. Safe to call from several
   * places at once: only the caller that wins the claim does anything.
   */
  async process(invoiceId: string, organizationId: string): Promise<FiscalSubmission | null> {
    const claimed = await this.claim(organizationId, `invoice_id = $2`, invoiceId, RETRIABLE);
    if (!claimed) return this.findByInvoice(invoiceId, organizationId);
    return this.run(claimed);
  }

  /** The same, for a till sale's document. */
  async processPosSale(saleId: string, organizationId: string, onSealed?: () => void): Promise<FiscalSubmission | null> {
    const claimed = await this.claim(organizationId, `pos_sale_id = $2`, saleId, RETRIABLE);
    if (!claimed) return this.dataSource.getRepository(FiscalSubmission).findOne({ where: { posSaleId: saleId, organizationId } });
    return this.run(claimed, onSealed);
  }

  /** The same, by the submission's own id, whichever document it carries. */
  async processSubmission(submissionId: string, organizationId: string): Promise<FiscalSubmission | null> {
    const claimed = await this.claim(organizationId, `id = $2`, submissionId, RETRIABLE);
    if (!claimed) return this.dataSource.getRepository(FiscalSubmission).findOne({ where: { id: submissionId, organizationId } });
    return this.run(claimed);
  }

  /**
   * Build, seal, store and transmit one claimed submission.
   *
   * `onSealed` is told as soon as the sealed document is stored, before the exchange with the
   * authority: what is printed for the buyer (the security code, the signing time, the QR) exists
   * from that moment, whatever the authority then answers, or however long it takes to.
   */
  private async run(claimed: FiscalSubmission, onSealed?: () => void): Promise<FiscalSubmission | null> {
    const organizationId = claimed.organizationId;
    const adapter = this.registry.forCountry(claimed.countryCode);
    if (!adapter) return this.finish(claimed, { status: FiscalSubmissionStatus.ERROR, lastError: `No regime for ${claimed.countryCode}` });

    // A document belongs to the environment it was first sent to (audit 2026-12-13, F-01): a test
    // document is never sent to production because the company moved there, nor the other way.
    const environment = await this.conduct.environmentOf(organizationId, claimed.countryCode);
    if (claimed.environment && claimed.environment !== environment) {
      return this.needsReview(claimed, 'einvoicing.submission_environment_changed', {
        sentTo: claimed.environment,
        current: environment,
      });
    }
    // The authority refused the company's credentials: nothing is sent until that is fixed (F-02).
    if (await this.conduct.activeSuspension(organizationId, claimed.countryCode)) {
      return this.suspended(claimed, environment);
    }
    if (!claimed.environment) {
      await this.patch(claimed.id, organizationId, { environment });
      claimed = { ...claimed, environment } as FiscalSubmission;
    }

    const context = await this.contextFor(claimed);
    try {
      const sealed = (await this.storedSeal(claimed, adapter)) ?? (await this.sealAndStore(claimed, adapter, context));
      onSealed?.();
      const result = await adapter.transmit(sealed, context);
      return this.record(claimed, result, sealed.documentKey, sealed.assignedNumber ?? null);
    } catch (error) {
      return this.failure(claimed, error, adapter);
    }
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
  ): Promise<SealedFiscalDocument> {
    const built = await adapter.build(context);
    const certificate = await adapter.loadCertificate(context);
    const sealed = await adapter.seal(built, certificate, context);
    // The sealed document is stored before it is sent: it is the evidence of what was declared,
    // whatever the exchange that follows does.
    await this.patch(claimed.id, claimed.organizationId, {
      payload: sealed.payload,
      documentKey: sealed.documentKey,
      verificationUrl: sealed.verificationUrl ?? null,
      signatureTime: sealed.signedAt ?? null,
      sealedAt: new Date(),
    });
    return sealed;
  }

  /**
   * The exchange is suspended for refused credentials: the document waits as not configured, and
   * is due again at once when the suspension is lifted (`resumeAuthority`, a new certificate).
   */
  private suspended(claimed: FiscalSubmission, environment: string): Promise<FiscalSubmission> {
    const message = this.i18n.t('einvoicing.authority_exchange_suspended', { environment });
    return this.finish(claimed, {
      status: FiscalSubmissionStatus.NOT_CONFIGURED,
      lastError: 'einvoicing.authority_exchange_suspended',
      messages: appendOnce(claimed.messages, message),
      nextAttemptAt: minutesFromNow(NOT_CONFIGURED_RETRY_MINUTES),
    });
  }

  /** Stop retrying this document automatically, and say why: a person has to look at it. */
  private needsReview(claimed: FiscalSubmission, messageKey: string, params: Record<string, unknown> = {}): Promise<FiscalSubmission> {
    return this.finish(claimed, {
      status: claimed.status === FiscalSubmissionStatus.SENT ? FiscalSubmissionStatus.SENT : FiscalSubmissionStatus.ERROR,
      lastError: messageKey,
      messages: appendOnce(claimed.messages, this.i18n.t(messageKey, params)),
      reviewRequiredAt: new Date(),
      nextAttemptAt: null,
    });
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
    if (!submission) return null;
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
      return this.finish(claimed, { nextAttemptAt: minutesFromNow(NOT_CONFIGURED_RETRY_MINUTES) });
    }
    const counted = { ...claimed, statusPolls: (claimed.statusPolls ?? 0) + 1 } as FiscalSubmission;
    await this.patch(claimed.id, organizationId, { statusPolls: counted.statusPolls });
    try {
      const result = await adapter.checkStatus(handle, await this.contextFor(counted));
      return this.record(counted, result, claimed.documentKey ?? null);
    } catch (error) {
      return this.failure(counted, error, adapter, FiscalSubmissionStatus.SENT);
    }
  }

  /** What is due now in a tenant: to transmit, and to ask about. */
  async findDue(
    organizationId: string,
    limit = 50,
  ): Promise<Array<Pick<FiscalSubmission, 'id' | 'invoiceId' | 'posSaleId' | 'status' | 'countryCode'>>> {
    return this.dataSource.query(
      `SELECT id, invoice_id AS "invoiceId", pos_sale_id AS "posSaleId", status, country_code AS "countryCode" FROM fiscal_submissions
        WHERE organization_id = $1
          AND status IN ('PENDING', 'ERROR', 'NOT_CONFIGURED', 'CONTINGENCY', 'SENT')
          AND review_required_at IS NULL
          AND (next_attempt_at IS NULL OR next_attempt_at <= now())
        ORDER BY next_attempt_at NULLS FIRST, created_at
        LIMIT $2`,
      [organizationId, limit],
    );
  }

  /**
   * Whether the market's authority has said its services are down for this tenant's environment.
   * Unknown counts as up: only an explicit announcement holds the queue back (L-11).
   */
  async authorityAnnouncedDown(organizationId: string, countryCode: string): Promise<boolean> {
    const adapter = this.registry.forCountry(countryCode);
    if (!adapter?.authorityAvailable) return false;
    try {
      return (await adapter.authorityAvailable(organizationId)) === false;
    } catch {
      return false;
    }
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
    // `claim` has already counted this run, so `attempts` IS the number of this attempt.
    const rejected: Array<{ tracking_id: string }> = await manager.query(
      `SELECT "tracking_id" FROM "fiscal_submission_rejections"
        WHERE "submission_id" = $1 AND "organization_id" = $2 AND "tracking_id" IS NOT NULL`,
      [submission.id, submission.organizationId],
    );
    const base = {
      organizationId: submission.organizationId,
      manager,
      attempt: submission.attempts,
      rejectedTrackingIds: rejected.map((row) => row.tracking_id),
    };
    if (submission.posSaleId || submission.posSaleReturnId) {
      const rows: Array<{ country: string | null; timezone: string | null }> = await manager.query(
        `SELECT "country", "timezone" FROM "organizations" WHERE "id" = $1`,
        [submission.organizationId],
      );
      const timeZone = organizationTimeZone(rows[0]);
      if (submission.posSaleReturnId) {
        const saleReturn = await manager.findOne(PosSaleReturn, {
          where: { id: submission.posSaleReturnId, organizationId: submission.organizationId },
        });
        const sale = saleReturn
          ? await manager.findOne(PosSale, { where: { id: saleReturn.posSaleId, organizationId: submission.organizationId } })
          : null;
        if (!saleReturn || !sale?.fiscalNumber) throw new NotFoundError('einvoicing.invoice_not_found');
        const referenceCode = adjustmentCodeFor(
          submission.countryCode,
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
            referenceCode,
            reason: saleReturn.reason,
          },
        };
      }
      const sale = await manager.findOne(PosSale, { where: { id: submission.posSaleId as string, organizationId: submission.organizationId } });
      if (!sale) throw new NotFoundError('einvoicing.invoice_not_found');
      return { ...base, invoice: posSaleAsInvoice(sale, timeZone), settlement: settlementOf(sale) };
    }
    const invoice = await manager.findOne(Invoice, {
      where: { id: submission.invoiceId as string, organizationId: submission.organizationId },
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
  ): Promise<FiscalSubmission> {
    // The number the authority settled, recorded only once it accepted: a number it refused is a
    // number it considers unused, and writing it on the document would claim an authorisation that
    // does not exist.
    if (assigned && (result.status === 'ACCEPTED' || result.status === 'ACCEPTED_WITH_OBSERVATIONS')) {
      await this.settleNumber(submission, assigned);
    }
    return this.recorded(submission, result, documentKey, assigned);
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
  ): Promise<FiscalSubmission> {
    const base = {
      messages: [...(submission.messages ?? []), ...result.messages],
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
        });
      case 'CONTINGENCY': {
        // The document is issued and owed (Decreto 587-24, arts. 40.1 and 43): kept, retried with a
        // growing interval, and surfaced as an error once the outage has outlived a day.
        const since = submission.contingencySince ?? new Date();
        return this.finish(submission, {
          ...base,
          contingencySince: since,
          status:
            Date.now() - since.getTime() >= CONTINGENCY_SURFACED_AFTER_MS
              ? FiscalSubmissionStatus.ERROR
              : FiscalSubmissionStatus.CONTINGENCY,
          nextAttemptAt: minutesFromNow(contingencyRetryMinutes(submission.attempts)),
        });
      }
      case 'REJECTED':
        return this.finish(submission, { ...base, status: FiscalSubmissionStatus.REJECTED, sentAt: submission.sentAt ?? new Date(), respondedAt: new Date(), nextAttemptAt: null });
      case 'NOT_CONFIGURED':
        // Refused credentials stop the exchange for the whole company, not just this document: the
        // next authentication would be refused the same way (F-02).
        if (result.credentialsRefused) {
          await this.conduct.suspend(submission.organizationId, submission.countryCode, result.messages.join(' · ') || 'credentials refused');
        }
        return this.finish(submission, {
          ...base,
          status: submission.status === FiscalSubmissionStatus.SENT ? FiscalSubmissionStatus.SENT : FiscalSubmissionStatus.NOT_CONFIGURED,
          nextAttemptAt: minutesFromNow(NOT_CONFIGURED_RETRY_MINUTES),
        });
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
            lastError: 'einvoicing.submission_verdict_overdue',
            messages: appendOnce(base.messages, this.i18n.t('einvoicing.submission_verdict_overdue', { polls: submission.statusPolls ?? 0 })),
            reviewRequiredAt: new Date(),
            nextAttemptAt: null,
          });
        }
        return this.finish(submission, {
          ...base,
          status: handle ? FiscalSubmissionStatus.SENT : FiscalSubmissionStatus.ERROR,
          trackingId: result.trackingId ?? submission.trackingId ?? null,
          sentAt,
          nextAttemptAt: minutesFromNow(handle ? statusPollMinutes(submission.statusPolls ?? 0) : backoffMinutes(submission.attempts)),
        });
      }
    }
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
      await this.conduct.suspend(submission.organizationId, submission.countryCode, detail.join(' · ') || message);
      return this.finish(submission, {
        status: keep ?? FiscalSubmissionStatus.NOT_CONFIGURED,
        lastError: message,
        messages: [...(submission.messages ?? []), ...detail],
        nextAttemptAt: minutesFromNow(NOT_CONFIGURED_RETRY_MINUTES),
      });
    }
    if (error instanceof RegimeNotConfigured) {
      return this.finish(submission, {
        status: keep ?? FiscalSubmissionStatus.NOT_CONFIGURED,
        lastError: error.message,
        messages: [...(submission.messages ?? []), error.message],
        nextAttemptAt: minutesFromNow(NOT_CONFIGURED_RETRY_MINUTES),
      });
    }
    const message = (error as { messageKey?: string; message?: string })?.messageKey ?? (error as Error)?.message ?? String(error);
    this.logger.warn(`${adapter.regime}: submission ${submission.id} failed — ${message}`);
    // A document refused by a pre-flight check is refused for named reasons, and the tenant has to
    // read every one of them to correct it: a list is kept as a list, not flattened into one line.
    const detail = (error as { issues?: Array<{ field: string; messageKey: string; params?: Record<string, unknown> }> }).issues;
    const messages = detail?.length
      ? [...(submission.messages ?? []), ...detail.map((issue) => `${issue.field}: ${this.i18n.t(issue.messageKey, issue.params ?? {})}`)]
      : submission.messages;
    // Retries are not endless (the standards: suspend and escalate once they are spent). A status
    // query counts against its own budget; a send, against the attempts.
    const exhausted =
      keep === FiscalSubmissionStatus.SENT
        ? statusPollingExhausted(submission.statusPolls ?? 0, submission.sentAt)
        : !submission.contingencySince && submission.attempts >= MAX_ERROR_ATTEMPTS;
    return this.finish(submission, {
      status: keep ?? FiscalSubmissionStatus.ERROR,
      lastError: message,
      messages,
      ...(exhausted
        ? { reviewRequiredAt: new Date(), nextAttemptAt: null }
        : {
            nextAttemptAt: minutesFromNow(
              keep === FiscalSubmissionStatus.SENT ? statusPollMinutes(submission.statusPolls ?? 0) : backoffMinutes(submission.attempts),
            ),
          }),
    });
  }

  private async finish(submission: FiscalSubmission, changes: Partial<FiscalSubmission>): Promise<FiscalSubmission> {
    await this.patch(submission.id, submission.organizationId, changes);
    return { ...submission, ...changes } as FiscalSubmission;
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
    (after.status === FiscalSubmissionStatus.ERROR && !after.lastError)
  );
}

/**
 * A submission as a screen may see it.
 *
 * The sealed payload and the authority's raw response stay on the server: both are large, neither
 * is for a screen, and the payload is the evidence of what was declared — it is downloaded from its
 * own route, as a file, by whoever may read the document.
 */
export function visibleSubmission(submission: FiscalSubmission): Omit<FiscalSubmission, 'payload' | 'response'> {
  const visible: Partial<FiscalSubmission> = { ...submission };
  delete visible.payload;
  delete visible.response;
  return visible as Omit<FiscalSubmission, 'payload' | 'response'>;
}

/** The rows of an `UPDATE … RETURNING`: the postgres driver answers `[rows, affectedCount]`. */
function returnedRows<T>(result: unknown): T[] {
  if (Array.isArray(result) && Array.isArray(result[0])) return result[0] as T[];
  return Array.isArray(result) ? (result as T[]) : [];
}

/** The messages with this one added, unless it is already the last: a retry does not repeat it. */
function appendOnce(messages: string[] | null | undefined, message: string): string[] {
  const list = messages ?? [];
  return list[list.length - 1] === message ? list : [...list, message];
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
