import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { DataSource, EntityManager, In } from 'typeorm';
import { FiscalSubmissionStatus, UnreceivedCause } from '@virtex/shared/types';
import {
  SelfIssuedCorrection,
  SelfIssuedDocument,
  SelfIssuedNumber,
  SelfIssuedPurchaseIssuer,
  SelfIssuedPurchaseRegistry,
  SelfIssuedRequest,
  SelfIssuedStanding,
} from '../../contracts/fiscal-records/self-issued-purchase.contract';
import { attemptsOfDocument, FiscalSubmission } from '../entities/fiscal-submission.entity';
import { BadRequestError, ConflictError } from '../../i18n/localized.exception';
import { authorityMessagesOf, fiscalAuthorityOf, selfIssuedDocumentFor } from '../../markets';
import { organizationToday } from '../../organizations/contracts/fiscal-today.contract';
import { runAsTenantJob } from '../../shared/tenancy/tenant-job';
import { FiscalContingencyService } from './fiscal-contingency.service';
import { FiscalRangeService } from './fiscal-range.service';
import { FiscalRejectionService } from './fiscal-rejection.service';
import { FiscalSubmissionService } from './fiscal-submission.service';
import { SigningReadinessService } from './signing-readiness.service';

/** A document the authority has given its verdict on, and keeps: corrected with a note, never voided. */
const RECEIVED_FOR_GOOD: ReadonlySet<FiscalSubmissionStatus> = new Set([
  FiscalSubmissionStatus.ACCEPTED,
  FiscalSubmissionStatus.ACCEPTED_WITH_OBSERVATIONS,
]);

/** Thrown to undo a rehearsal once it has passed; never leaves this service. */
class RehearsalOver extends Error {}

/**
 * The documents the company issues ITSELF to back a purchase — the Dominican E41 (purchase from an
 * informal supplier), E43 (minor expenses) and E47 (payment abroad) — issued like any document of
 * its own (QA-01, R-02): numbered from the company's authorised range in the transaction that posts
 * the purchase, checked against the regime's rules and schema before that transaction commits,
 * signed and sent after it, followed up by the same outbox and reconciler as an invoice, and
 * corrected or withdrawn by the same rules when the authority rejects it.
 *
 * Before this the product had nowhere to issue them: QA found a company that bought from an informal
 * supplier typing an «E41» number into the supplier's document field of the bill. Nothing was
 * signed, nothing reached the DGII, and the 606 reported, as backed, a purchase with no valid
 * document — a deduction the DGII refuses, and an e-NCF the company never issued.
 *
 * Purchasing does not import this module, nor this module Purchasing: they meet through
 * {@link SelfIssuedPurchaseRegistry}, where this registers as the issuer and Purchasing registers the
 * source that reads its bills.
 */
@Injectable()
export class SelfIssuedPurchaseDocumentsService implements SelfIssuedPurchaseIssuer, OnModuleInit {
  private readonly logger = new Logger(SelfIssuedPurchaseDocumentsService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly registry: SelfIssuedPurchaseRegistry,
    private readonly ranges: FiscalRangeService,
    private readonly signing: SigningReadinessService,
    private readonly submissions: FiscalSubmissionService,
    private readonly rejections: FiscalRejectionService,
    private readonly contingencies: FiscalContingencyService,
  ) {}

  onModuleInit(): void {
    this.registry.registerIssuer(this);
  }

  electronicOwedFor(manager: EntityManager, request: SelfIssuedRequest): Promise<string | null> {
    return this.contingencies.electronicOwedOn(manager, request.organizationId, request.documentType, request.date);
  }

  async rehearse(
    manager: EntityManager,
    request: SelfIssuedRequest & { purchaseId: string },
    record: (issued: SelfIssuedNumber) => Promise<void>,
  ): Promise<void> {
    // Inside the caller's transaction this is a savepoint: issued for real, then rolled back to it.
    // The same code checks a rehearsal and an issue, so one cannot pass what the other refuses.
    const rehearsed = new RehearsalOver();
    try {
      await manager.transaction(async (rehearsal) => {
        await this.issue(rehearsal, request, record);
        throw rehearsed;
      });
    } catch (error) {
      if (error !== rehearsed) throw error;
    }
  }

  private async assertReady(manager: EntityManager, request: SelfIssuedRequest): Promise<void> {
    const { organizationId, documentType } = request;
    const countryCode = request.countryCode.toUpperCase();
    this.assertOffered(countryCode, documentType);
    const today = await organizationToday(manager, organizationId);
    // A document is signed when it is issued, and its date cannot be later than its signature.
    if (request.date > today) {
      throw new BadRequestError('einvoicing.self_issued_document_dated_ahead', { type: documentType, date: request.date, today });
    }
    // The same two conditions as an invoice's: a number spent on a document that cannot be signed,
    // or that nobody can transmit, is a document the authority never receives.
    await this.signing.assertReadyToSign(organizationId, manager);
    if (!(await this.submissions.canTransmit(organizationId, countryCode, manager))) {
      throw new BadRequestError('invoices.transmission_not_configured', { country: countryCode });
    }
    const live = await this.ranges.liveDocumentTypes(manager, { organizationId, countryCode, documentTypes: [documentType], today });
    if (!live.has(documentType)) {
      throw new BadRequestError('einvoicing.no_active_authorized_range_document_type', { country: countryCode, type: documentType });
    }
  }

  async issue(
    manager: EntityManager,
    request: SelfIssuedRequest & { purchaseId: string },
    record: (issued: SelfIssuedNumber) => Promise<void>,
  ): Promise<SelfIssuedNumber> {
    const { organizationId, purchaseId, documentType } = request;
    const countryCode = request.countryCode.toUpperCase();
    await this.assertReady(manager, { ...request, countryCode });
    const drawn = await this.rejections.redraw(manager, organizationId, countryCode, documentType, null, await organizationToday(manager, organizationId));
    const issued: SelfIssuedNumber = {
      fiscalNumber: drawn.fiscalNumber,
      documentType: drawn.documentType,
      sequence: drawn.sequence,
      series: drawn.series,
      expiresOn: drawn.expiresAt,
    };
    // On the purchase first: the pre-flight below reads the document back from it, as the outbox will.
    await record(issued);
    await this.submissions.registerPendingPurchase(manager, {
      organizationId,
      purchaseId,
      countryCode,
      fiscalNumber: issued.fiscalNumber,
      documentType: issued.documentType,
      expiresOn: issued.expiresOn,
    });
    await this.submissions.assertPurchaseIssuable(manager, organizationId, purchaseId);
    this.logger.log(`Compra ${purchaseId}: ${issued.fiscalNumber} emitido por la empresa; se transmite al confirmarse.`);
    return issued;
  }

  transmit(organizationId: string, purchaseId: string): void {
    // On its own connection and tenant context, once the purchase is committed: an authority's outage
    // never undoes a purchase already in the books, and the reconciler finishes what this does not.
    runAsTenantJob(this.dataSource, organizationId, () => this.submissions.processPurchase(purchaseId, organizationId)).catch((error) =>
      this.logger.error(`Fiscal transmission for the document of purchase ${purchaseId} failed: ${(error as Error).message}`),
    );
  }

  async standings(organizationId: string, purchaseIds: readonly string[]): Promise<Map<string, SelfIssuedStanding>> {
    const unique = [...new Set(purchaseIds)];
    const out = new Map<string, SelfIssuedStanding>();
    if (!unique.length) return out;
    const manager = this.dataSource.manager;
    const rows = await manager.find(FiscalSubmission, { where: { organizationId, vendorBillId: In(unique) } });
    if (!rows.length) return out;
    const today = await organizationToday(manager, organizationId);
    for (const row of rows) out.set(row.vendorBillId as string, await this.standingOf(manager, row, today));
    return out;
  }

  async document(organizationId: string, purchaseId: string): Promise<SelfIssuedDocument | null> {
    const manager = this.dataSource.manager;
    const row = await manager.findOne(FiscalSubmission, { where: { organizationId, vendorBillId: purchaseId } });
    if (!row) return null;
    const standing = await this.standingOf(manager, row, await organizationToday(manager, organizationId));
    const history = await this.rejections.history(organizationId, { vendorBillId: purchaseId }, manager);
    return {
      ...standing,
      rejections: history.map((rejection) => ({
        fiscalNumber: rejection.fiscalNumber ?? null,
        cause: rejection.cause,
        messages: rejection.messages ?? [],
        authorityMessages: rejection.authorityMessages,
        refusal: rejection.refusal ? { issues: rejection.refusal.issues } : null,
        rejectedAt: rejection.rejectedAt,
        resolution: rejection.resolution ?? null,
        resolvedFiscalNumber: rejection.resolvedFiscalNumber ?? null,
      })),
    };
  }

  async reissue(
    manager: EntityManager,
    request: SelfIssuedCorrection & { current: SelfIssuedNumber },
    record: (issued: SelfIssuedNumber) => Promise<void>,
  ): Promise<SelfIssuedNumber> {
    const { organizationId, purchaseId, current } = request;
    const { submission, cause } = await this.rejections.lockUnreceived(manager, organizationId, { vendorBillId: purchaseId });
    await this.signing.assertReadyToSign(organizationId, manager);
    if (!(await this.submissions.canTransmit(organizationId, submission.countryCode, manager))) {
      throw new BadRequestError('invoices.transmission_not_configured', { country: submission.countryCode });
    }
    const today = await organizationToday(manager, organizationId);
    const rejection = await this.rejections.archive(manager, submission, cause);
    let issued = current;
    if (!this.rejections.mayReuseNumber(submission, cause, current.expiresOn, today)) {
      const next = await this.rejections.redraw(manager, organizationId, submission.countryCode, current.documentType, current.series, today);
      issued = { fiscalNumber: next.fiscalNumber, documentType: next.documentType, sequence: next.sequence, series: next.series, expiresOn: next.expiresAt };
      await record(issued);
    }
    await this.rejections.reissue(manager, submission, rejection, {
      fiscalNumber: issued.fiscalNumber,
      documentType: issued.documentType,
      sequenceExpiresOn: issued.expiresOn,
      actorUserId: request.actorUserId,
      reason: request.reason,
    });
    await this.submissions.assertPurchaseIssuable(manager, organizationId, purchaseId);
    return issued;
  }

  async withdrawForVoid(manager: EntityManager, request: SelfIssuedCorrection): Promise<boolean> {
    const { organizationId, purchaseId, current } = request;
    const rows: Array<{ id: string }> = await manager.query(
      `SELECT "id" FROM "fiscal_submissions" WHERE "organization_id" = $1 AND "vendor_bill_id" = $2 FOR UPDATE`,
      [organizationId, purchaseId],
    );
    if (!rows[0]) return false;
    const submission = await manager.findOneOrFail(FiscalSubmission, { where: { id: rows[0].id, organizationId } });
    // Withdrawn already (a void that rolled back after this ran, then asked again): nothing to undo.
    if (submission.status === FiscalSubmissionStatus.WITHDRAWN) return true;
    const cause = await this.rejections.causeOf(manager, submission);
    if (!cause) {
      const authority = fiscalAuthorityOf(submission.countryCode);
      throw new ConflictError(
        RECEIVED_FOR_GOOD.has(submission.status) ? 'einvoicing.self_issued_document_received' : 'einvoicing.self_issued_document_in_transit',
        { number: submission.fiscalNumber ?? current?.fiscalNumber ?? '—', authority },
      );
    }
    const today = await organizationToday(manager, organizationId);
    if (submission.replacesFiscalNumber || !current) {
      await this.rejections.annulReplacement(manager, organizationId, { submission, cause }, { today, actorUserId: request.actorUserId, reason: request.reason });
      return true;
    }
    const rejection = await this.rejections.archive(manager, submission, cause);
    const reusable = this.rejections.mayReuseNumber(submission, cause, current.expiresOn, today);
    await this.rejections.annul(manager, { submission, cause }, rejection, {
      actorUserId: request.actorUserId,
      organizationId,
      reason: request.reason,
      release: reusable
        ? {
            countryCode: submission.countryCode,
            documentType: current.documentType,
            series: current.series,
            sequence: current.sequence,
            fiscalNumber: current.fiscalNumber,
            validUntil: current.expiresOn,
          }
        : null,
    });
    return true;
  }

  /** The market offers the type as a document the buyer issues; refused otherwise. */
  private assertOffered(countryCode: string, documentType: string): void {
    if (!selfIssuedDocumentFor(countryCode, documentType) || !this.submissions.handles(countryCode)) {
      throw new BadRequestError('einvoicing.self_issued_document_not_offered', { type: documentType, authority: fiscalAuthorityOf(countryCode) });
    }
  }

  private async standingOf(manager: EntityManager, row: FiscalSubmission, today: string): Promise<SelfIssuedStanding> {
    const cause = await this.rejections.causeOf(manager, row);
    return {
      documentType: row.documentType ?? null,
      fiscalNumber: row.fiscalNumber ?? null,
      status: row.status,
      replaces: row.replacesFiscalNumber ?? null,
      trackingId: row.trackingId ?? null,
      securityCode: row.documentKey ?? null,
      verificationUrl: row.verificationUrl ?? null,
      messages: row.messages ?? [],
      authorityMessages: authorityMessagesOf(row.countryCode, row.messages ?? [], row.messageCodes ?? {}),
      notice: row.notice ? { messageKey: row.notice.messageKey, params: row.notice.params ?? {} } : null,
      cause: cause === UnreceivedCause.REJECTED ? 'REJECTED' : cause === UnreceivedCause.NEVER_DELIVERED ? 'NEVER_DELIVERED' : null,
      numberReusable: cause ? this.rejections.mayReuseNumber(row, cause, row.sequenceExpiresOn ?? null, today) : false,
      attempts: attemptsOfDocument(row),
      nextAttemptAt: row.nextAttemptAt ?? null,
      reviewRequiredAt: row.reviewRequiredAt ?? null,
      sentAt: row.sentAt ?? null,
      respondedAt: row.respondedAt ?? null,
    };
  }
}
