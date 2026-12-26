import { Injectable, Logger } from '@nestjs/common';
import { EntityManager, In } from 'typeorm';
import { FiscalSubmission, FiscalSubmissionStatus } from '../entities/fiscal-submission.entity';
import { FiscalRejectionResolution, FiscalSubmissionRejection, UnreceivedCause } from '../entities/fiscal-submission-rejection.entity';
import { FiscalAttemptKind } from '../entities/fiscal-submission-attempt.entity';
import { FiscalRangeService } from './fiscal-range.service';
import { BadRequestError, ConflictError, NotFoundError } from '../../i18n/localized.exception';
import { AuthorityMessageView, authorityMessagesOf, fiscalNumberText, knownMarket, sequenceOfFiscalNumber, validateTaxId } from '../../markets';
import { TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';

export { UnreceivedCause };

/** A document's submission, locked, and why the authority holds no valid document for it. */
export interface LockedUnreceived {
  submission: FiscalSubmission;
  cause: UnreceivedCause;
}

/** Which document's rejection: an invoice's, a till sale's, a till return's or a self-issued purchase document's. */
export type RejectedDocumentRef = { invoiceId: string } | { posSaleId: string } | { posSaleReturnId: string } | { vendorBillId: string };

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
export type VisibleRejection = Omit<FiscalSubmissionRejection, 'payload' | 'response' | 'submission' | 'organization' | 'invoice' | 'posSale' | 'posSaleReturn' | 'vendorBill'> & {
  /** The authority's words on the attempt as a screen shows them, in the reader's language where known. */
  authorityMessages: AuthorityMessageView[];
};

/**
 * What happens to a document its authority holds no valid document for (audit 2026-12-12, N-02;
 * QA-05): one it rejected, or one it never received.
 *
 * A rejected electronic document is not valid, and the issuer must make a new one (*Informe Técnico
 * e-CF*, §4). One that never reached the authority — its regime refused to build it, or it was held
 * back for a person before anything was sent — is not valid either, and its number was never
 * received: QA found six such e-NCF, stuck in `ERROR` with no way out. The sale itself may well have
 * happened — the goods left, the money came in — so the product offers the two ways out a taxpayer
 * has, each in the caller's transaction:
 *
 *  - **Reissue**: the same sale goes to the authority again as a new document, its error
 *    corrected. Under the same number where the authority did not spend it — it said so
 *    (`secuenciaUtilizada = false`), or it never received it — and it is still valid; under a new
 *    one otherwise.
 *  - **Annul**: the document is undone (the caller reverses its entries and its stock), and its
 *    number, where unspent, goes back to the range so the next document carries it. One the
 *    authority never received is then `WITHDRAWN`: final, never claimed again.
 *
 * Either way the attempt is archived as it was sent and answered, or as it was refused
 * (`fiscal_submission_rejections`), and the submission is what carries the document from then on.
 * This service owns that record; the documents' own modules own the documents.
 */
@Injectable()
export class FiscalRejectionService {
  private readonly logger = new Logger(FiscalRejectionService.name);

  constructor(
    private readonly db: TenantUnitOfWork,
    private readonly ranges: FiscalRangeService,
  ) {}

  /** Why the authority holds no valid document for this submission (`unreceivedCauseOf`). */
  causeOf(manager: EntityManager, submission: FiscalSubmission): Promise<UnreceivedCause | null> {
    return unreceivedCauseOf(manager, submission);
  }

  /**
   * The document's submission, locked for the caller's transaction, refused unless the authority
   * holds no valid document for it (`causeOf`).
   */
  async lockUnreceived(manager: EntityManager, organizationId: string, ref: RejectedDocumentRef): Promise<LockedUnreceived> {
    const [column, id] = refColumn(ref);
    const rows: Array<{ id: string }> = await manager.query(
      `SELECT "id" FROM "fiscal_submissions" WHERE "organization_id" = $1 AND "${column}" = $2 FOR UPDATE`,
      [organizationId, id],
    );
    if (!rows[0]) throw new NotFoundError('einvoicing.rejection.no_submission');
    const submission = await manager.findOneOrFail(FiscalSubmission, { where: { id: rows[0].id, organizationId } });
    const cause = await this.causeOf(manager, submission);
    if (!cause) throw new ConflictError('einvoicing.rejection.not_rejected', { status: submission.status });
    return { submission, cause };
  }

  /**
   * Whether the corrected document may carry the number: only where the authority did not consume
   * it — it said so, or it never received it — and the authorisation it was drawn under has not
   * expired by `today` (the tenant's fiscal date). Anything else — a rejection that did not say, or
   * a number that expired — is spent, and a new one is drawn.
   */
  mayReuseNumber(
    submission: Pick<FiscalSubmission, 'sequenceConsumed'>,
    cause: UnreceivedCause,
    expiresOn: string | Date | null | undefined,
    today: string,
  ): boolean {
    if (cause === UnreceivedCause.REJECTED && submission.sequenceConsumed !== false) return false;
    if (!expiresOn) return true;
    const expiry = typeof expiresOn === 'string' ? expiresOn.slice(0, 10) : expiresOn.toISOString().slice(0, 10);
    return expiry >= today;
  }

  /** The attempt, kept as it was sent and answered — or refused — before the submission is reused. */
  async archive(manager: EntityManager, submission: FiscalSubmission, cause: UnreceivedCause): Promise<FiscalSubmissionRejection> {
    const rejection = manager.create(FiscalSubmissionRejection, {
      organizationId: submission.organizationId,
      cause,
      refusal: submission.refusal ?? null,
      submissionId: submission.id,
      invoiceId: submission.invoiceId ?? null,
      posSaleId: submission.posSaleId ?? null,
      posSaleReturnId: submission.posSaleReturnId ?? null,
      vendorBillId: submission.vendorBillId ?? null,
      fiscalNumber: submission.fiscalNumber ?? null,
      documentType: submission.documentType ?? null,
      trackingId: submission.trackingId ?? null,
      documentKey: submission.documentKey ?? null,
      payload: submission.payload ?? null,
      messages: submission.messages ?? [],
      messageCodes: submission.messageCodes ?? {},
      response: submission.response ?? null,
      sequenceConsumed: submission.sequenceConsumed ?? null,
      rejectedAt:
        cause === UnreceivedCause.REJECTED
          ? (submission.respondedAt ?? submission.updatedAt ?? new Date())
          : submission.refusal?.at
            ? new Date(submission.refusal.at)
            : (submission.reviewRequiredAt ?? submission.updatedAt ?? new Date()),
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
        messageCodes: {},
        refusal: null,
        notice: null,
        // A new document, with a budget of retries of its own; the count itself goes on, because it
        // numbers the claims, and a number used twice loses the attempt (`FiscalSubmission.attempts`).
        attemptsBefore: () => '"attempts"',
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
   * The e-CF that replaces a pre-printed document of a contingency (Decreto 587-24, art. 41),
   * rejected or never received, made ready to go again: the paper document keeps the number its
   * receiver holds, and only this submission is renumbered — under the same number where the
   * authority did not spend it, under a new one of the same type otherwise. Whoever holds the
   * document corrects it first; none of them writes the new number on it.
   */
  async reissueReplacement(
    manager: EntityManager,
    organizationId: string,
    { submission, cause }: LockedUnreceived,
    options: { today: string; actorUserId: string | null; reason?: string | null },
  ): Promise<void> {
    if (!submission.replacesFiscalNumber || !submission.documentType) throw new NotFoundError('einvoicing.replacement_not_found');
    const rejection = await this.archive(manager, submission, cause);
    const kept = this.mayReuseNumber(submission, cause, submission.sequenceExpiresOn, options.today);
    const next = kept
      ? { fiscalNumber: submission.fiscalNumber ?? null, expiresAt: submission.sequenceExpiresOn ?? null }
      : await this.redraw(manager, organizationId, submission.countryCode, submission.documentType, null, options.today);
    await this.reissue(manager, submission, rejection, {
      fiscalNumber: next.fiscalNumber,
      documentType: submission.documentType,
      sequenceExpiresOn: next.expiresAt,
      actorUserId: options.actorUserId,
      reason: options.reason,
    });
  }

  /**
   * The e-CF that replaces a pre-printed document, withdrawn because the document itself is voided:
   * there is nothing left to replace. Its number is the submission's own, and goes back to the range
   * it was drawn from where the authority did not spend it.
   */
  async annulReplacement(
    manager: EntityManager,
    organizationId: string,
    locked: LockedUnreceived,
    options: { today: string; actorUserId: string | null; reason?: string | null },
  ): Promise<{ released: boolean }> {
    const { submission, cause } = locked;
    const rejection = await this.archive(manager, submission, cause);
    const release = this.mayReuseNumber(submission, cause, submission.sequenceExpiresOn, options.today)
      ? await this.drawnNumberOf(manager, submission)
      : null;
    return this.annul(manager, locked, rejection, { organizationId, actorUserId: options.actorUserId, reason: options.reason, release });
  }

  /**
   * The number of a submission as its range counts it. A replacement's is written nowhere but on its
   * submission, as the authority prints it; null where no range of the company holds it.
   */
  private async drawnNumberOf(manager: EntityManager, submission: FiscalSubmission): Promise<ReleasedNumber | null> {
    const { organizationId, countryCode, documentType, fiscalNumber } = submission;
    const sequence = sequenceOfFiscalNumber(countryCode, documentType, fiscalNumber);
    if (!documentType || !fiscalNumber || sequence === null) return null;
    const [range]: Array<{ series: string | null }> = await manager.query(
      `SELECT "series" FROM "fiscal_document_ranges"
        WHERE "organization_id" = $1 AND "country_code" = $2 AND "document_type" = $3
          AND $4::bigint BETWEEN "starts_at" AND "ends_at"
        ORDER BY "starts_at" DESC LIMIT 1`,
      [organizationId, countryCode.toUpperCase(), documentType, String(sequence)],
    );
    if (!range) return null;
    const validUntil = submission.sequenceExpiresOn ? String(submission.sequenceExpiresOn).slice(0, 10) : null;
    return { countryCode, documentType, series: range.series ?? '', sequence, fiscalNumber, validUntil };
  }

  /**
   * The document annulled. Its number, where the authority did not consume it and it has not
   * expired, goes back to its range (`release`). A rejected submission stays rejected, which is what
   * keeps the document out of every report; one the authority never received is withdrawn — final,
   * never claimed again — and nothing is left for anyone to review.
   */
  async annul(
    manager: EntityManager,
    locked: LockedUnreceived,
    rejection: FiscalSubmissionRejection,
    options: { actorUserId: string | null; release: ReleasedNumber | null; organizationId: string; reason?: string | null },
  ): Promise<{ released: boolean }> {
    const { submission, cause } = locked;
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
    if (cause === UnreceivedCause.NEVER_DELIVERED) {
      await manager.update(
        FiscalSubmission,
        { id: submission.id, organizationId: submission.organizationId },
        { status: FiscalSubmissionStatus.WITHDRAWN, reviewRequiredAt: null, nextAttemptAt: null },
      );
      this.logger.log(`Envío ${submission.id}: ${submission.fiscalNumber ?? '—'} retirado sin enviarse.`);
    }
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
    return {
      fiscalNumber: fiscalNumberText(countryCode, { sequence: drawn.number, series: drawn.series, documentType: drawn.documentType }),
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
  async history(organizationId: string, ref: RejectedDocumentRef, manager: EntityManager = this.db.manager): Promise<VisibleRejection[]> {
    const [column, id] = refColumn(ref);
    const rows = await manager
      .getRepository(FiscalSubmissionRejection)
      .createQueryBuilder('rejection')
      .where('rejection.organizationId = :organizationId', { organizationId })
      .andWhere(`rejection.${camel(column)} = :id`, { id })
      .orderBy('rejection.rejectedAt', 'DESC')
      .getMany();
    // Whose authority answered: the market of the document the attempts were of.
    const countries = new Map<string, string>();
    const submissionIds = [...new Set(rows.map((row) => row.submissionId))];
    if (submissionIds.length > 0) {
      const owners = await manager
        .getRepository(FiscalSubmission)
        .find({ where: { id: In(submissionIds), organizationId }, select: ['id', 'countryCode'] });
      for (const owner of owners) countries.set(owner.id, owner.countryCode);
    }
    return rows.map((row) => {
      const visible: Partial<FiscalSubmissionRejection> = { ...row };
      delete visible.payload;
      delete visible.response;
      delete visible.submission;
      return {
        ...(visible as Omit<VisibleRejection, 'authorityMessages'>),
        authorityMessages: authorityMessagesOf(countries.get(row.submissionId), row.messages, row.messageCodes),
      };
    });
  }
}

/**
 * The SQL condition under which the authority holds no valid document for the `fiscal_submissions`
 * row aliased `fs`, as `UnreceivedCause` names it, or NULL where it may hold one. One definition,
 * read by `unreceivedCauseOf` for one document and by a list for a page of them.
 *
 * Rejected: its last word was a rejection. Never delivered — the only other way to know it holds
 * nothing — takes all of: an `ERROR` the outbox stopped retrying and handed to a person
 * (`review_required_at`), so no worker holds or will take a claim on it; the regime's own rules
 * refused to build it (`refusal`, recorded only by the outbox, which builds before it opens any
 * transmission); no handle and no send recorded on it; and no transmission opened in its delivery
 * ledger since it last became a new document (its last archived attempt), not even one whose fate
 * is unknown. Anything less — a submission from before the ledger that failed for another reason,
 * say — and the document may be in flight or at the authority, so it is not offered as withdrawable.
 */
export function unreceivedCauseSql(fs: string): string {
  return `CASE
    WHEN ${fs}."status" = 'REJECTED' THEN '${UnreceivedCause.REJECTED}'
    WHEN ${fs}."status" = 'ERROR' AND ${fs}."review_required_at" IS NOT NULL
         AND ${fs}."refusal" IS NOT NULL
         AND ${fs}."tracking_id" IS NULL AND ${fs}."sent_at" IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM "fiscal_submission_attempts" a
            WHERE a."submission_id" = ${fs}."id" AND a."organization_id" = ${fs}."organization_id"
              AND a."kind" = '${FiscalAttemptKind.TRANSMIT}'
              AND a."started_at" > COALESCE(
                    (SELECT max(r."created_at") FROM "fiscal_submission_rejections" r
                      WHERE r."submission_id" = ${fs}."id" AND r."organization_id" = ${fs}."organization_id"),
                    '-infinity'::timestamptz))
      THEN '${UnreceivedCause.NEVER_DELIVERED}'
  END`;
}

/** The columns of a submission the cause is read from, when the caller already holds them. */
type CauseColumns = Pick<FiscalSubmission, 'status' | 'reviewRequiredAt' | 'refusal' | 'trackingId' | 'sentAt'>;

/**
 * Why the authority holds no valid document for this submission, as it stands in the database now.
 *
 * Given the row itself (a loaded entity), what its own columns settle is answered from them — a
 * rejection, or anything that rules the document out — and only the delivery ledger, which no row
 * holds, is asked of the database: the conditions are those of `unreceivedCauseSql`, which stays
 * the one definition, read in full whenever the row could be never delivered.
 */
export async function unreceivedCauseOf(
  manager: EntityManager,
  submission: Pick<FiscalSubmission, 'id' | 'organizationId'> & Partial<CauseColumns>,
): Promise<UnreceivedCause | null> {
  if (submission.status !== undefined) {
    if (submission.status === FiscalSubmissionStatus.REJECTED) return UnreceivedCause.REJECTED;
    const mayBeNeverDelivered =
      submission.status === FiscalSubmissionStatus.ERROR &&
      submission.reviewRequiredAt != null &&
      submission.refusal != null &&
      submission.trackingId == null &&
      submission.sentAt == null;
    if (!mayBeNeverDelivered) return null;
  }
  const [row]: Array<{ cause: UnreceivedCause | null }> = await manager.query(
    `SELECT ${unreceivedCauseSql('fs')} AS cause FROM "fiscal_submissions" fs WHERE fs."id" = $1 AND fs."organization_id" = $2`,
    [submission.id, submission.organizationId],
  );
  return row?.cause ?? null;
}

function refColumn(ref: RejectedDocumentRef): ['invoice_id' | 'pos_sale_id' | 'pos_sale_return_id' | 'vendor_bill_id', string] {
  if ('invoiceId' in ref) return ['invoice_id', ref.invoiceId];
  if ('posSaleId' in ref) return ['pos_sale_id', ref.posSaleId];
  if ('vendorBillId' in ref) return ['vendor_bill_id', ref.vendorBillId];
  return ['pos_sale_return_id', ref.posSaleReturnId];
}

function camel(column: string): string {
  return column.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
}
