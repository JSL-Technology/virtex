import { Injectable, Logger } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { PosSale } from './entities/pos-sale.entity';
import { PosSaleReturn } from './entities/pos-sale-return.entity';
import { FiscalRejectionService, RejectedDocumentRef, UnreceivedCause, VisibleRejection } from '../einvoicing/services/fiscal-rejection.service';
import { FiscalRefusal, FiscalSubmission } from '../einvoicing/entities/fiscal-submission.entity';
import { FiscalSubmissionService } from '../einvoicing/services/fiscal-submission.service';
import { organizationToday } from '../organizations/contracts/fiscal-today.contract';
import { organizationFiscalIdentity } from '../organizations/contracts/fiscal-identity.contract';
import { PartyDocumentResolver } from '../localization/contracts/identity-document-catalogue.contract';
import { NO_TILL_BUYER, TillBuyerDocument, tillBuyerDocument } from './till-buyer';
import { NotFoundError } from '../i18n/localized.exception';
import { runAsTenantJob } from '../shared/tenancy/tenant-job';
import { ReissueRejectedPosDto } from './dto/pos-rejection.dto';
import { AuthorityMessageView, authorityMessagesOf } from '../markets';
import { TenantUnitOfWork } from '../shared/tenancy/tenant-unit-of-work';

/** What the till's screens offer for a document the authority rejected or never received. */
export interface PosRejectionState {
  /** Why the authority holds no valid document for it, or null where it may hold one. */
  cause: UnreceivedCause | null;
  numberReusable: boolean;
  messages: string[];
  /** The same words as a screen shows them: each in the reader's language where the catalogue knows it. */
  authorityMessages: AuthorityMessageView[];
  /** Why its regime refused to build it, for one it never received. */
  refusal: FiscalRefusal | null;
  history: VisibleRejection[];
}

/** A till document whose number the reissue keeps or replaces. */
type NumberedTillDocument = Pick<PosSale, 'fiscalNumber' | 'fiscalDocumentType' | 'fiscalSequence' | 'fiscalSeries' | 'fiscalNumberExpiresAt'>;

/**
 * A till sale or return its authority rejected or never received, sent again corrected (audit
 * 2026-12-12, N-02; QA-05).
 *
 * The sale happened at the counter — the goods left, the drawer holds the money — so what was wrong
 * is the document: it goes to the authority again, as a new e-CF, under the same e-NCF where the
 * DGII did not consume it — it said so, or it never received it — under a new one of the same type
 * otherwise. The corrected document is checked against the regime's rules before the reissue
 * commits. A sale whose amounts were wrong is voided while its shift is open (`PosService.voidSale`,
 * which also gives an unspent number back); a return is never annulled: its refund was handed
 * over, and its credit note is reissued instead.
 */
@Injectable()
export class PosRejectionService {
  private readonly logger = new Logger(PosRejectionService.name);

  constructor(
    private readonly db: TenantUnitOfWork,
    private readonly rejections: FiscalRejectionService,
    private readonly fiscalSubmissions: FiscalSubmissionService,
    /** Which document a corrected buyer identifier is, by the catalogue (L-8b). */
    private readonly buyerDocuments: PartyDocumentResolver,
  ) {}

  async state(organizationId: string, ref: { posSaleId: string } | { posSaleReturnId: string }): Promise<PosRejectionState> {
    const manager = this.db.manager;
    const submission = await manager.findOne(FiscalSubmission, { where: { organizationId, ...ref } });
    const history = await this.rejections.history(organizationId, ref, manager);
    const cause = submission ? await this.rejections.causeOf(manager, submission) : null;
    if (!submission || !cause) return { cause: null, numberReusable: false, messages: [], authorityMessages: [], refusal: null, history };
    const expiry = submission.replacesFiscalNumber
      ? (submission.sequenceExpiresOn ?? null)
      : await this.expiryOf(manager, organizationId, submission.countryCode, await this.documentOf(manager, organizationId, ref));
    return {
      cause,
      numberReusable: this.rejections.mayReuseNumber(submission, cause, expiry, await organizationToday(manager, organizationId)),
      messages: submission.messages ?? [],
      authorityMessages: authorityMessagesOf(submission.countryCode, submission.messages, submission.messageCodes),
      refusal: submission.refusal ?? null,
      history,
    };
  }

  /** A rejected till sale, corrected (the buyer it names) and sent again. */
  async reissueSale(organizationId: string, saleId: string, dto: ReissueRejectedPosDto, actorUserId: string | null): Promise<PosSale> {
    const saved = await this.db.transaction(async (manager) => {
      const sale = await this.lock(manager, PosSale, organizationId, saleId);
      // The corrected identifier, with the document it is (L-8b): the sale stores the two together.
      if (dto.customerTaxId !== undefined) {
        const { country } = await organizationFiscalIdentity(manager, organizationId);
        Object.assign(sale, await tillBuyerDocument(this.buyerDocuments, country, dto.customerTaxId, dto.customerTaxIdType));
      }
      if (dto.customerName !== undefined) sale.customerName = dto.customerName?.trim() || null;
      await this.renumber(manager, organizationId, { posSaleId: saleId }, sale, sale, actorUserId, dto.reason);
      const kept = await manager.save(PosSale, sale);
      await this.fiscalSubmissions.assertPosSaleIssuable(kept, manager);
      return kept;
    });
    this.transmit(organizationId, `POS sale ${saved.id}`, () => this.fiscalSubmissions.processPosSale(saved.id, organizationId));
    return saved;
  }

  /** A rejected till return's credit note, sent again. */
  async reissueReturn(organizationId: string, returnId: string, dto: ReissueRejectedPosDto, actorUserId: string | null): Promise<PosSaleReturn> {
    const saved = await this.db.transaction(async (manager) => {
      const saleReturn = await this.lock(manager, PosSaleReturn, organizationId, returnId);
      // The note names the buyer of the sale it credits; it is not corrected on its own.
      const sale = await manager.findOne(PosSale, {
        select: { id: true, customerTaxId: true, customerTaxIdType: true, customerTaxIdCountry: true },
        where: { id: saleReturn.posSaleId, organizationId },
      });
      await this.renumber(manager, organizationId, { posSaleReturnId: returnId }, saleReturn, sale ?? NO_TILL_BUYER, actorUserId, dto.reason);
      const kept = await manager.save(PosSaleReturn, saleReturn);
      await this.fiscalSubmissions.assertPosReturnIssuable(kept, manager);
      return kept;
    });
    this.transmit(organizationId, `POS return ${saved.id}`, () => this.fiscalSubmissions.processPosReturn(saved.id, organizationId));
    return saved;
  }

  /**
   * Archive the attempt, keep or replace the number, and hand the submission the corrected document.
   *
   * Of a ticket issued on paper during a contingency, what was rejected is the e-CF that replaces it
   * (Decreto 587-24, art. 41): that one is renumbered, and the ticket keeps the number printed on it.
   */
  private async renumber(
    manager: EntityManager,
    organizationId: string,
    ref: RejectedDocumentRef,
    document: NumberedTillDocument,
    buyer: TillBuyerDocument,
    actorUserId: string | null,
    reason: string,
  ): Promise<void> {
    const { submission, cause } = await this.rejections.lockUnreceived(manager, organizationId, ref);
    const today = await organizationToday(manager, organizationId);
    if (submission.replacesFiscalNumber) {
      this.rejections.assertBuyerQualifies(submission.countryCode, submission.documentType ?? null, buyer.customerTaxId, buyer.customerTaxIdCountry);
      return this.rejections.reissueReplacement(manager, organizationId, { submission, cause }, { today, actorUserId, reason });
    }
    const rejection = await this.rejections.archive(manager, submission, cause);
    const expiry = await this.expiryOf(manager, organizationId, submission.countryCode, document);
    this.rejections.assertBuyerQualifies(submission.countryCode, document.fiscalDocumentType, buyer.customerTaxId, buyer.customerTaxIdCountry);
    if (!this.rejections.mayReuseNumber(submission, cause, expiry, today)) {
      const next = await this.rejections.redraw(
        manager,
        organizationId,
        submission.countryCode,
        document.fiscalDocumentType as string,
        document.fiscalSeries ?? null,
        today,
      );
      document.fiscalNumber = next.fiscalNumber;
      document.fiscalDocumentType = next.documentType;
      document.fiscalSequence = next.sequence;
      document.fiscalSeries = next.series;
      document.fiscalNumberExpiresAt = next.expiresAt ?? null;
    }
    await this.rejections.reissue(manager, submission, rejection, {
      fiscalNumber: document.fiscalNumber,
      documentType: document.fiscalDocumentType,
      actorUserId,
      reason,
    });
  }

  /** Stamped when the number was drawn; a ticket from before that reads it from its range (QA-06). */
  private async expiryOf(manager: EntityManager, organizationId: string, countryCode: string, document: NumberedTillDocument): Promise<string | null> {
    return (
      document.fiscalNumberExpiresAt ??
      (await this.rejections.expiryOfNumber(manager, organizationId, {
        countryCode,
        documentType: document.fiscalDocumentType,
        series: document.fiscalSeries,
        sequence: document.fiscalSequence,
      }))
    );
  }

  private async lock<T extends PosSale | PosSaleReturn>(
    manager: EntityManager,
    entity: new () => T,
    organizationId: string,
    id: string,
  ): Promise<T> {
    const found = await manager
      .createQueryBuilder(entity, 'document')
      .where('document.organizationId = :organizationId AND document.id = :id', { organizationId, id })
      .setLock('pessimistic_write')
      .getOne();
    if (!found) throw new NotFoundError(entity === (PosSale as unknown) ? 'pos.sale_not_found' : 'pos.return_not_found');
    return found;
  }

  private async documentOf(
    manager: EntityManager,
    organizationId: string,
    ref: { posSaleId: string } | { posSaleReturnId: string },
  ): Promise<NumberedTillDocument> {
    const found =
      'posSaleId' in ref
        ? await manager.findOne(PosSale, { where: { id: ref.posSaleId, organizationId } })
        : await manager.findOne(PosSaleReturn, { where: { id: ref.posSaleReturnId, organizationId } });
    if (!found) throw new NotFoundError('pos.sale_not_found');
    return found;
  }

  private transmit(organizationId: string, label: string, run: () => Promise<unknown>): void {
    this.db.run(organizationId, run).catch((error) =>
      this.logger.error(`Fiscal transmission for ${label} failed: ${(error as Error).message}`),
    );
  }
}
