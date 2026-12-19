import { Injectable, Logger } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { FiscalSubmission, FiscalSubmissionStatus } from '../entities/fiscal-submission.entity';
import { FiscalRejectionResolution, FiscalSubmissionRejection } from '../entities/fiscal-submission-rejection.entity';
import { FiscalRangeService } from './fiscal-range.service';
import { BadRequestError, ConflictError, NotFoundError } from '../../i18n/localized.exception';
import { knownMarket, validateTaxId } from '../../markets';

/** Which document's rejection: an invoice's, a till sale's or a till return's. */
export type RejectedDocumentRef = { invoiceId: string } | { posSaleId: string } | { posSaleReturnId: string };

/** A number given back to the range's pool. */
export interface ReleasedNumber {
  countryCode: string;
  documentType: string;
  series: string | null;
  sequence: number | string | null;
  fiscalNumber: string;
  validUntil: string | null;
}

/** A number drawn to carry a corrected document. */
export interface RedrawnNumber {
  fiscalNumber: string;
  documentType: string;
  sequence: number;
  series: string;
  expiresAt: string | null;
}

/** A rejected attempt as a screen may see it: without the signed document and the raw answer. */
export type VisibleRejection = Omit<FiscalSubmissionRejection, 'payload' | 'response' | 'submission' | 'organization' | 'invoice' | 'posSale' | 'posSaleReturn'>;

/**
 * What happens to a document after its authority rejected it (audit 2026-12-12, N-02).
 *
 * A rejected electronic document is not valid, and the issuer must make a new one (*Informe Técnico
 * e-CF*, §4). The sale itself may well have happened — the goods left, the money came in — so the
 * product offers the two ways out a taxpayer has, each in the caller's transaction:
 *
 *  - **Reissue**: the same sale goes to the authority again as a new document, its error
 *    corrected. Under the same number where the authority said it did not spend it
 *    (`secuenciaUtilizada = false`) and it is still valid, under a new one otherwise.
 *  - **Annul**: the document is undone (the caller reverses its entries and its stock), and its
 *    number, where unspent, goes back to the range so the next document carries it.
 *
 * Either way the rejected attempt is archived as it was sent and answered
 * (`fiscal_submission_rejections`), and the submission is what carries the document from then on.
 * This service owns that record; the documents' own modules own the documents.
 */
@Injectable()
export class FiscalRejectionService {
  private readonly logger = new Logger(FiscalRejectionService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly ranges: FiscalRangeService,
  ) {}

  /**
   * The document's submission, locked for the caller's transaction, refused unless the authority's
   * last word on it was a rejection.
   */
  async lockRejected(manager: EntityManager, organizationId: string, ref: RejectedDocumentRef): Promise<FiscalSubmission> {
    const [column, id] = refColumn(ref);
    const rows: Array<{ id: string }> = await manager.query(
      `SELECT "id" FROM "fiscal_submissions" WHERE "organization_id" = $1 AND "${column}" = $2 FOR UPDATE`,
      [organizationId, id],
    );
    if (!rows[0]) throw new NotFoundError('einvoicing.rejection.no_submission');
    const submission = await manager.findOneOrFail(FiscalSubmission, { where: { id: rows[0].id, organizationId } });
    if (submission.status !== FiscalSubmissionStatus.REJECTED) {
      throw new ConflictError('einvoicing.rejection.not_rejected', { status: submission.status });
    }
    return submission;
  }

  /**
   * Whether the corrected document may carry the rejected number: only where the authority said it
   * did not consume it, and the authorisation it was drawn under has not expired by `today` (the
   * tenant's fiscal date). Anything else — the authority did not say, or the number expired — is
   * spent, and a new one is drawn.
   */
  mayReuseNumber(submission: Pick<FiscalSubmission, 'sequenceConsumed'>, expiresOn: string | Date | null | undefined, today: string): boolean {
    if (submission.sequenceConsumed !== false) return false;
    if (!expiresOn) return true;
    const expiry = typeof expiresOn === 'string' ? expiresOn.slice(0, 10) : expiresOn.toISOString().slice(0, 10);
    return expiry >= today;
  }

  /** The rejected attempt, kept as it was sent and answered, before the submission is reused. */
  async archive(manager: EntityManager, submission: FiscalSubmission): Promise<FiscalSubmissionRejection> {
    const rejection = manager.create(FiscalSubmissionRejection, {
      organizationId: submission.organizationId,
      submissionId: submission.id,
      invoiceId: submission.invoiceId ?? null,
      posSaleId: submission.posSaleId ?? null,
      posSaleReturnId: submission.posSaleReturnId ?? null,
      fiscalNumber: submission.fiscalNumber ?? null,
      documentType: submission.documentType ?? null,
      trackingId: submission.trackingId ?? null,
      documentKey: submission.documentKey ?? null,
      payload: submission.payload ?? null,
      messages: submission.messages ?? [],
      response: submission.response ?? null,
      sequenceConsumed: submission.sequenceConsumed ?? null,
      rejectedAt: submission.respondedAt ?? submission.updatedAt ?? new Date(),
      resolution: null,
      resolvedAt: null,
      resolvedFiscalNumber: null,
      resolvedBy: null,
      resolutionReason: null,
    });
    return manager.save(FiscalSubmissionRejection, rejection);
  }

  /**
   * The submission made ready to carry the corrected document: back to `PENDING`, with nothing of
   * the rejected attempt left on it (it is archived), under the number the document now carries.
   */
  async reissue(
    manager: EntityManager,
    submission: FiscalSubmission,
    rejection: FiscalSubmissionRejection,
    next: {
      fiscalNumber: string | null;
      documentType: string | null;
      sequenceExpiresOn?: string | null;
      actorUserId: string | null;
      reason?: string | null;
    },
  ): Promise<void> {
    await manager.update(
      FiscalSubmissionRejection,
      { id: rejection.id, organizationId: rejection.organizationId },
      {
        resolution: FiscalRejectionResolution.REISSUED,
        resolvedAt: new Date(),
        resolvedFiscalNumber: next.fiscalNumber,
        resolvedBy: next.actorUserId,
        resolutionReason: next.reason?.trim() || null,
      },
    );
    await manager.update(
      FiscalSubmission,
      { id: submission.id, organizationId: submission.organizationId },
      {
        status: FiscalSubmissionStatus.PENDING,
        fiscalNumber: next.fiscalNumber,
        documentType: next.documentType,
        ...(next.sequenceExpiresOn !== undefined ? { sequenceExpiresOn: next.sequenceExpiresOn } : {}),
        documentKey: null,
        trackingId: null,
        verificationUrl: null,
        signatureTime: null,
        authorization: null,
        payload: null,
        sealedAt: null,
        response: () => 'NULL',
        messages: [],
        attempts: 0,
        nextAttemptAt: null,
        lastError: null,
        sequenceConsumed: null,
        sentAt: null,
        respondedAt: null,
        // A corrected document is a new document: it is pinned to the environment it is sent to
        // now, and its status queries start a new budget (audit 2026-12-13, F-01 and F-03).
        environment: null,
        statusPolls: 0,
        reviewRequiredAt: null,
      },
    );
    this.logger.log(
      `Envío ${submission.id}: rechazo archivado (${rejection.fiscalNumber ?? '—'}); se reemite como ${next.fiscalNumber ?? '—'}.`,
    );
  }

  /**
   * The rejection resolved by annulling the document. Its number, where the authority did not
   * consume it and it has not expired, goes back to its range (`release`); the submission stays
   * rejected, which is what keeps the document out of every report.
   */
  async annul(
    manager: EntityManager,
    submission: FiscalSubmission,
    rejection: FiscalSubmissionRejection,
    options: { actorUserId: string | null; release: ReleasedNumber | null; organizationId: string; reason?: string | null },
  ): Promise<{ released: boolean }> {
    await manager.update(
      FiscalSubmissionRejection,
      { id: rejection.id, organizationId: rejection.organizationId },
      {
        resolution: FiscalRejectionResolution.ANNULLED,
        resolvedAt: new Date(),
        resolvedBy: options.actorUserId,
        resolutionReason: options.reason?.trim() || null,
      },
    );
    if (!options.release) return { released: false };
    return { released: await this.release(manager, options.organizationId, submission.id, options.release) };
  }

  /** An unspent number back to its range's pool; false when there is no number to give back. */
  async release(manager: EntityManager, organizationId: string, submissionId: string, released: ReleasedNumber): Promise<boolean> {
    if (released.sequence === null || released.sequence === undefined) return false;
    await this.ranges.releaseUnspent(manager, {
      organizationId,
      countryCode: released.countryCode,
      documentType: released.documentType,
      series: released.series,
      sequence: released.sequence,
      fiscalNumber: released.fiscalNumber,
      validUntil: released.validUntil,
      submissionId,
    });
    return true;
  }

  /**
   * A new number of the same type and series, for a document whose rejected number is spent: drawn
   * from the range (or its pool of unspent numbers) and written the way the market writes it.
   */
  async redraw(
    manager: EntityManager,
    organizationId: string,
    countryCode: string,
    documentType: string,
    series: string | null,
    today: string,
  ): Promise<RedrawnNumber> {
    const drawn = await this.ranges.drawNext(manager, {
      organizationId,
      countryCode,
      documentType,
      ...(series !== null ? { series } : {}),
      today,
    });
    const numbering = knownMarket(countryCode)?.documents.numbering;
    const sequence = { sequence: drawn.number, series: drawn.series, documentType: drawn.documentType };
    return {
      fiscalNumber: numbering?.format ? numbering.format(sequence, { establishment: null, emissionPoint: null }) : String(drawn.number),
      documentType: drawn.documentType,
      sequence: drawn.number,
      series: drawn.series,
      expiresAt: drawn.validUntil,
    };
  }

  /**
   * When the authorisation a number was drawn under expires, read from the range that holds it: a
   * till's receipt does not record it. Null where the range does not expire, or none holds it.
   */
  async expiryOfNumber(
    manager: EntityManager,
    organizationId: string,
    number: { countryCode: string; documentType: string | null; series: string | null; sequence: number | string | null },
  ): Promise<string | null> {
    if (!number.documentType || number.sequence === null || number.sequence === undefined) return null;
    const rows: Array<{ valid_until: string | null }> = await manager.query(
      `SELECT to_char("valid_until", 'YYYY-MM-DD') AS valid_until FROM "fiscal_document_ranges"
        WHERE "organization_id" = $1 AND "country_code" = $2 AND "document_type" = $3 AND "series" = $4
          AND $5::bigint BETWEEN "starts_at" AND "ends_at"
        ORDER BY "starts_at" DESC LIMIT 1`,
      [organizationId, number.countryCode.toUpperCase(), number.documentType, number.series ?? '', String(number.sequence)],
    );
    return rows[0]?.valid_until ?? null;
  }

  /** A type that names the buyer for their tax credit still needs one the market recognises. */
  assertBuyerQualifies(
    countryCode: string,
    documentType: string | null,
    buyerTaxId: string | null,
    buyerDocumentCountry: string | null = null,
  ): void {
    const type = knownMarket(countryCode)?.documents.types.find((candidate) => candidate.code === documentType);
    if (!type?.requiresBuyerTaxId) return;
    // A document of another state never qualifies the buyer for this market's tax credit (QA-04).
    const foreign = !!buyerDocumentCountry && buyerDocumentCountry.toUpperCase() !== countryCode.toUpperCase();
    if (foreign || !validateTaxId(countryCode, (buyerTaxId ?? '').replace(/\s+/g, ''))) {
      throw new BadRequestError('invoices.document_type_requires_buyer_tax_id', { type: type.code });
    }
  }

  /** Every rejected attempt of a document, newest first, as a screen may see it. */
  async history(organizationId: string, ref: RejectedDocumentRef, manager: EntityManager = this.dataSource.manager): Promise<VisibleRejection[]> {
    const [column, id] = refColumn(ref);
    const rows = await manager
      .getRepository(FiscalSubmissionRejection)
      .createQueryBuilder('rejection')
      .where('rejection.organizationId = :organizationId', { organizationId })
      .andWhere(`rejection.${camel(column)} = :id`, { id })
      .orderBy('rejection.rejectedAt', 'DESC')
      .getMany();
    return rows.map((row) => {
      const visible: Partial<FiscalSubmissionRejection> = { ...row };
      delete visible.payload;
      delete visible.response;
      return visible as VisibleRejection;
    });
  }
}

function refColumn(ref: RejectedDocumentRef): ['invoice_id' | 'pos_sale_id' | 'pos_sale_return_id', string] {
  if ('invoiceId' in ref) return ['invoice_id', ref.invoiceId];
  if ('posSaleId' in ref) return ['pos_sale_id', ref.posSaleId];
  return ['pos_sale_return_id', ref.posSaleReturnId];
}

function camel(column: string): string {
  return column.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
}
