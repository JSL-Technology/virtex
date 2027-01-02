import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { EntityManager } from 'typeorm';
import { CancellationMode, Invoice, InvoiceStatus, InvoiceType } from '../entities/invoice.entity';
import { InvoiceLineItem } from '../entities/invoice-line-item.entity';
import { InvoicesService } from '../invoices.service';
import { InvoicePostingService } from './invoice-posting.service';
import { publishInvoiceEvent } from '../public-api/invoice-events';
import { FiscalRejectionService, LockedUnreceived, UnreceivedCause, VisibleRejection } from '../../einvoicing/services/fiscal-rejection.service';
import { FiscalRefusal, FiscalSubmission } from '../../einvoicing/entities/fiscal-submission.entity';
import { FiscalSubmissionService } from '../../einvoicing/services/fiscal-submission.service';
import { organizationToday } from '../../organizations/contracts/fiscal-today.contract';
import { BadRequestError, ConflictError, NotFoundError } from '../../i18n/localized.exception';
import { runAsTenantJob } from '../../shared/tenancy/tenant-job';
import { roundAmount, roundToCurrency } from '../../common/money';
import { AnnulRejectedDto, ReissueRejectedDto } from '../dto/fiscal-rejection.dto';
import { CustomersService } from '../../customers/customers.service';
import { AuthorityMessageView, authorityMessagesOf, fiscalAuthorityOf, normalizeBuyerFiscalFields, validateBuyerFiscalFields } from '../../markets';
import { TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';

/** What the screen offers for a document the authority holds no valid document for. */
export interface InvoiceRejectionState {
  /**
   * Why the authority holds no valid document for it — it rejected it, or never received it —
   * or null where it may hold one, and there is nothing to reissue or annul.
   */
  cause: UnreceivedCause | null;
  /** Whether the number may carry the corrected document. */
  numberReusable: boolean;
  /** Why it cannot be annulled, as a message key; null when it can. */
  annulBlockedBy: string | null;
  /** Why it cannot be reissued, as a message key; null when it can. */
  reissueBlockedBy: string | null;
  messages: string[];
  /** The same words as a screen shows them: each in the reader's language where the catalogue knows it. */
  authorityMessages: AuthorityMessageView[];
  /** Why its regime refused to build it, for one it never received; null otherwise. */
  refusal: FiscalRefusal | null;
  history: VisibleRejection[];
}

/**
 * A sales document its authority rejected or never received, and the two ways out of it (audit
 * 2026-12-12, N-02; QA-05).
 *
 * The rejection used to be the end of the road: the document stayed issued, posted and in the 607
 * under a number the DGII holds void, with nothing the taxpayer could do with it in the product.
 * So did a document its regime refused to build after it was numbered, retried with the same data
 * until the outbox gave up (QA-05). Both now have the same two ways out:
 *
 *  - **Reissue** — the same sale, corrected and sent again. Its entries, its stock and any
 *    collection stand: what was wrong was the document, not the sale. The buyer it names and the
 *    type it is issued as may be corrected; the amounts may not, they are the books'. Under the same
 *    e-NCF where the DGII did not consume it — it said so (`secuenciaUtilizada = false`), or it
 *    never received it — under a new one otherwise; the unspent one then goes back to its range.
 *    The corrected document is checked against its regime's rules before anything is committed: a
 *    correction that still fails is refused with its reasons, not sent to fail again.
 *  - **Annul** — the document is undone: its entries mirrored on the day, its goods returned, a
 *    credit note's effect on the invoice it credited reversed. Its number, where unspent, is given
 *    back for the next document. Only a document nothing has collected or modified. One the
 *    authority never received is withdrawn: annulled, never sent.
 *
 * Either way the attempt is archived as it was sent and answered, or as it was refused. Amounts
 * that were wrong — an ITBIS a free-zone buyer is not charged — are not corrected here: the
 * document is withdrawn and the sale issued again as it should have been.
 */
@Injectable()
export class InvoiceRejectionService {
  private readonly logger = new Logger(InvoiceRejectionService.name);

  constructor(
    private readonly db: TenantUnitOfWork,
    private readonly invoices: InvoicesService,
    private readonly rejections: FiscalRejectionService,
    private readonly fiscalSubmissions: FiscalSubmissionService,
    private readonly posting: InvoicePostingService,
    private readonly eventEmitter: EventEmitter2,
    private readonly customers: CustomersService,
  ) {}

  /** Where the document stands with the authority, and what may be done with it. */
  async state(invoiceId: string, organizationId: string): Promise<InvoiceRejectionState> {
    const manager = this.db.manager;
    const invoice = await manager.findOne(Invoice, { where: { id: invoiceId, organizationId } });
    if (!invoice) throw new NotFoundError('invoices.invoice_id_not_found', { id: invoiceId });
    const submission = await manager.findOne(FiscalSubmission, { where: { invoiceId, organizationId } });
    const history = await this.rejections.history(organizationId, { invoiceId }, manager);
    const cause = submission ? await this.rejections.causeOf(manager, submission) : null;
    if (!submission || !cause) {
      return { cause: null, numberReusable: false, annulBlockedBy: null, reissueBlockedBy: null, messages: [], authorityMessages: [], refusal: null, history };
    }
    const today = await organizationToday(manager, organizationId);
    return {
      cause,
      numberReusable: this.rejections.mayReuseNumber(submission, cause, this.expiryOf(invoice, submission), today),
      annulBlockedBy: await this.annulBlocker(invoice, submission, organizationId, manager),
      reissueBlockedBy: invoice.status === InvoiceStatus.VOID ? 'invoices.rejection.document_voided' : null,
      messages: submission.messages ?? [],
      authorityMessages: authorityMessagesOf(submission.countryCode, submission.messages, submission.messageCodes),
      refusal: submission.refusal ?? null,
      history,
    };
  }

  /** Send the corrected document again, as a new e-CF of the same sale. */
  async reissue(invoiceId: string, dto: ReissueRejectedDto, organizationId: string, actorUserId: string | null): Promise<Invoice> {
    const saved = await this.db.transaction(async (manager) => {
      const invoice = await this.lockInvoice(manager, invoiceId, organizationId);
      const locked = await this.rejections.lockUnreceived(manager, organizationId, { invoiceId });
      const { submission, cause } = locked;
      if (invoice.status === InvoiceStatus.VOID) throw new ConflictError('invoices.rejection.document_voided');
      const today = await organizationToday(manager, organizationId);

      // A replacement of a pre-printed document under contingency (Decreto 587-24, art. 41): the
      // invoice keeps the paper number its buyer holds; only the replacing e-CF is renumbered.
      if (submission.replacesFiscalNumber) {
        if (dto.documentType && dto.documentType.toUpperCase() !== submission.documentType) {
          throw new BadRequestError('invoices.rejection.replacement_type_fixed', { type: submission.documentType ?? '—' });
        }
        await this.applyBuyerCorrections(invoice, dto, organizationId, submission.countryCode);
        this.rejections.assertBuyerQualifies(submission.countryCode, submission.documentType ?? null, invoice.customerTaxId ?? null, invoice.customerTaxIdCountry ?? null);
        const kept = await manager.save(invoice);
        await this.rejections.reissueReplacement(manager, organizationId, locked, { today, actorUserId, reason: dto.reason });
        await this.fiscalSubmissions.assertIssuable(kept, manager);
        return kept;
      }
      const rejection = await this.rejections.archive(manager, submission, cause);
      const reusable = this.rejections.mayReuseNumber(submission, cause, this.expiryOf(invoice, submission), today);

      const requested = dto.documentType?.trim().toUpperCase() || null;
      if (requested && invoice.type !== InvoiceType.INVOICE) {
        // A note's type follows the document it modifies.
        throw new BadRequestError('invoices.rejection.note_type_fixed');
      }
      const typeChanges = Boolean(requested && requested !== invoice.fiscalDocumentType);
      const buyerFactsChange = await this.applyBuyerCorrections(invoice, dto, organizationId, submission.countryCode);

      if (reusable && !typeChanges && !buyerFactsChange) {
        this.rejections.assertBuyerQualifies(submission.countryCode, invoice.fiscalDocumentType ?? null, invoice.customerTaxId ?? null, invoice.customerTaxIdCountry ?? null);
      } else {
        const previous = this.releasableNumber(invoice, locked, today);
        // A corrected answer the type follows from (AFIP's receiver condition: A or B) is decided
        // by the market again, as at issue, unless a type is asked for: the one recorded may be the
        // other class now.
        const kept = buyerFactsChange ? null : (invoice.fiscalDocumentType ?? null);
        const { assignment } = await this.invoices.assignFiscalNumber(
          invoice,
          invoice.type === InvoiceType.INVOICE ? (requested ?? kept) : null,
          organizationId,
          manager,
        );
        if (!assignment.fiscalNumber) throw new ConflictError('invoices.rejection.no_number_drawn');
        invoice.fiscalNumber = assignment.fiscalNumber;
        invoice.fiscalDocumentType = assignment.documentType;
        invoice.fiscalNumberExpiresAt = assignment.expiresAt;
        invoice.fiscalSequence = assignment.sequence;
        invoice.fiscalSeries = assignment.series;
        // The rejected number was not spent, only replaced because the type changed: back to its range.
        if (previous) await this.rejections.release(manager, organizationId, submission.id, previous);
      }
      invoice.notes = appendNote(
        invoice.notes,
        `${cause === UnreceivedCause.REJECTED ? 'Reemitido tras rechazo' : 'Reenviado corregido, sin haberse recibido'}: ${dto.reason.trim()}`,
      );
      const kept = await manager.save(invoice);
      await this.rejections.reissue(manager, submission, rejection, {
        fiscalNumber: kept.fiscalNumber ?? null,
        documentType: kept.fiscalDocumentType ?? null,
        actorUserId,
        reason: dto.reason,
      });
      // The corrected document, checked as the outbox will build it (QA-05): a correction that
      // still breaks a rule is refused here with its reasons, and nothing of this reissue stays.
      await this.fiscalSubmissions.assertIssuable(kept, manager);
      return kept;
    });

    this.eventEmitter.emit('invoice.fiscal-reissued', { invoice: saved, actorUserId });
    this.logger.log(`Documento ${saved.invoiceNumber} reemitido corregido como ${saved.fiscalNumber ?? '—'}.`);
    this.db.run(organizationId, () => this.fiscalSubmissions.process(saved.id, organizationId)).catch((error) =>
      this.logger.error(`Fiscal transmission for ${saved.invoiceNumber} failed: ${(error as Error).message}`),
    );
    return saved;
  }

  /**
   * Undo the document the authority rejected or never received: it never existed fiscally. One it
   * never received is withdrawn — annulled without being sent.
   */
  async annul(invoiceId: string, dto: AnnulRejectedDto, organizationId: string, actorUserId: string | null): Promise<Invoice> {
    return this.db.transaction(async (manager) => {
      const invoice = await this.lockInvoice(manager, invoiceId, organizationId);
      const locked = await this.rejections.lockUnreceived(manager, organizationId, { invoiceId });
      const { submission, cause } = locked;
      const blocked = await this.annulBlocker(invoice, submission, organizationId, manager);
      if (blocked) throw new ConflictError(blocked, { status: invoice.status });

      await this.invoices.holdGoods(invoice, manager);
      const today = await organizationToday(manager, organizationId);
      const rejection = await this.rejections.archive(manager, submission, cause);
      const release = this.releasableNumber(invoice, locked, today);

      const entries = await this.posting.postCancellation(invoice, today, manager);
      if (invoice.type === InvoiceType.INVOICE) {
        await this.invoices.returnGoods(invoice, 'invoice_rejection_annulment', manager);
      } else if (invoice.type === InvoiceType.CREDIT_NOTE) {
        await this.undoCredit(invoice, organizationId, manager);
      }

      invoice.status = InvoiceStatus.VOID;
      invoice.voidedAt = new Date();
      invoice.voidReason = dto.reason.trim();
      invoice.cancellationMode = cause === UnreceivedCause.REJECTED ? CancellationMode.REJECTED : CancellationMode.WITHDRAWN;
      invoice.cancellationReasonCode = null;
      invoice.cancellationJournalEntryId = entries.revenueEntryId;
      invoice.cancellationCostJournalEntryId = entries.costEntryId;
      invoice.balance = 0;
      const saved = await manager.save(invoice);
      const { released } = await this.rejections.annul(manager, locked, rejection, {
        actorUserId,
        release,
        organizationId,
        reason: dto.reason,
      });
      await publishInvoiceEvent(manager, 'invoice.voided', saved);

      this.eventEmitter.emit('invoice.cancelled', { invoice: saved, actorUserId });
      this.logger.log(
        `Documento ${saved.invoiceNumber} / ${saved.fiscalNumber ?? '—'} ${cause === UnreceivedCause.REJECTED ? 'anulado por rechazo' : 'retirado sin enviarse'}` +
          `${released ? '; su número vuelve al rango' : ''}.`,
      );
      return saved;
    });
  }

  /** Why the document cannot be annulled, as a message key; null when it can. */
  private async annulBlocker(invoice: Invoice, submission: FiscalSubmission, organizationId: string, manager: EntityManager): Promise<string | null> {
    if (invoice.status === InvoiceStatus.VOID) return 'invoices.rejection.document_voided';
    // The paper document a contingency e-CF replaces is valid on its own: the replacement is reissued.
    if (submission.replacesFiscalNumber) return 'invoices.rejection.replacement_reissue_only';
    const [touched] = await manager.query(
      `SELECT
         (SELECT count(*)::int FROM "customer_payment_lines" l JOIN "customer_payments" p ON p."id" = l."payment_id"
           WHERE l."invoice_id" = $1 AND p."status" <> 'VOID') AS collections,
         (SELECT count(*)::int FROM "invoices" n
           WHERE n."original_invoice_id" = $1 AND n."organization_id" = $2 AND n."status" <> 'Void') AS notes`,
      [invoice.id, organizationId],
    );
    if (touched.collections > 0) return 'invoices.rejection.annul_has_collections';
    if (touched.notes > 0 || Number(invoice.creditedTotal) > 0) return 'invoices.rejection.annul_has_notes';
    return null;
  }

  /**
   * A credit note annulled: the invoice it credited gets back what the note took — the quantities
   * it may credit again, its credited total, its balance and, where the note had annulled it, its
   * standing — and the goods the note returned to stock leave it again.
   */
  private async undoCredit(note: Invoice, organizationId: string, manager: EntityManager): Promise<void> {
    if (!note.originalInvoiceId) return;
    await manager.query(`SELECT "id" FROM "invoices" WHERE "id" = $1 AND "organization_id" = $2 FOR UPDATE`, [note.originalInvoiceId, organizationId]);
    const original = await manager.findOne(Invoice, { where: { id: note.originalInvoiceId, organizationId }, relations: ['lineItems'] });
    if (!original) throw new NotFoundError('invoices.invoice_referenced_credit_note_does_not');
    const byId = new Map((original.lineItems ?? []).map((line) => [line.id, line]));
    for (const line of note.lineItems ?? []) {
      const source = line.sourceLineId ? byId.get(line.sourceLineId) : undefined;
      if (!source) continue;
      source.creditedQuantity = Math.max(0, round6(Number(source.creditedQuantity) - Number(line.quantity)));
      await manager.save(InvoiceLineItem, source);
    }
    const currency = original.currencyCode;
    original.creditedTotal = roundToCurrency(Math.max(0, Number(original.creditedTotal) - Number(note.total)), currency);

    // What the customer owes is what the invoice asked for, less what was collected and what the
    // notes still standing credit: recomputed from those facts, not by adding back a figure the
    // note may have capped at zero.
    const [facts] = await manager.query(
      `SELECT
         COALESCE((SELECT sum(l."amount" + l."tax_withheld" + l."income_tax_withheld" + l."discount")
                     FROM "customer_payment_lines" l JOIN "customer_payments" p ON p."id" = l."payment_id"
                    WHERE l."invoice_id" = $1 AND p."status" <> 'VOID'), 0) AS collected,
         COALESCE((SELECT sum(n."net_receivable") FROM "invoices" n
                    WHERE n."original_invoice_id" = $1 AND n."organization_id" = $2 AND n."type" = $3
                      AND n."status" <> 'Void' AND n."id" <> $4), 0) AS credited`,
      [original.id, organizationId, InvoiceType.CREDIT_NOTE, note.id],
    );
    const owed = roundToCurrency(
      Math.max(0, Number(original.netReceivable) - Number(facts.collected) - Number(facts.credited)),
      currency,
    );
    original.balance = owed;
    if (original.status === InvoiceStatus.VOID && original.cancellationMode === CancellationMode.CREDIT_NOTE) {
      original.voidedAt = null;
      original.voidReason = null;
      original.cancellationMode = null;
    }
    // An invoice voided any other way stays voided; one the note had annulled or settled stands again.
    if (original.status !== InvoiceStatus.VOID || original.cancellationMode === null) {
      original.status = owed <= 0.005 ? InvoiceStatus.PAID : Number(facts.collected) > 0 ? InvoiceStatus.PARTIALLY_PAID : InvoiceStatus.PENDING;
    }
    await manager.save(Invoice, original);

    // The goods the note brought back leave again, exactly as many as it brought.
    const moved: Array<{ product_id: string; quantity: string }> = await manager.query(
      `SELECT "product_id", sum("quantity")::text AS quantity FROM "stock_movements"
        WHERE "organization_id" = $1 AND "source_type" = 'credit_note' AND "source_id" = $2
        GROUP BY "product_id"`,
      [organizationId, note.id],
    );
    for (const movement of moved) {
      const quantity = Number(movement.quantity);
      if (!(quantity > 0)) continue;
      await this.invoices.relieveStock(
        { ...note, branchId: original.branchId },
        movement.product_id,
        quantity,
        'credit_note_rejection_annulment',
        manager,
      );
    }
  }

  /** The number, when the authority did not spend it and it is still valid: given back. */
  private releasableNumber(invoice: Invoice, { submission, cause }: LockedUnreceived, today: string) {
    if (!invoice.fiscalNumber || !invoice.fiscalDocumentType) return null;
    if (!this.rejections.mayReuseNumber(submission, cause, this.expiryOf(invoice, submission), today)) return null;
    if (invoice.fiscalSequence === null || invoice.fiscalSequence === undefined) return null;
    return {
      countryCode: submission.countryCode,
      documentType: invoice.fiscalDocumentType,
      series: invoice.fiscalSeries ?? null,
      sequence: invoice.fiscalSequence,
      fiscalNumber: invoice.fiscalNumber,
      validUntil: dateOnly(invoice.fiscalNumberExpiresAt),
    };
  }

  private expiryOf(invoice: Invoice, submission: FiscalSubmission): string | Date | null {
    return submission.replacesFiscalNumber ? (submission.sequenceExpiresOn ?? null) : (invoice.fiscalNumberExpiresAt ?? null);
  }

  /**
   * The buyer as corrected. A corrected identifier is checked against the identity-document
   * catalogue like a customer's, and stored with the kind of document it is (QA-04): a number
   * stored without its kind would be sent by its shape, and a passport would go as an RNC again.
   *
   * Which document the corrected number is, decided before it is checked, never by retrying on a
   * refusal (L-8b):
   * - the one the correction names;
   * - otherwise, for a buyer the document named by another state's document (a passport, a foreign
   *   tax number), that same document: a foreign buyer's corrected number does not become a
   *   domestic one by its shape;
   * - otherwise the market's own documents recognise it, so a cédula keyed where an RNC was is a
   *   cédula, and a value two documents accept is refused until the correction names one.
   */
  /** The corrections to the buyer the document names; true when its answers to the market changed. */
  private async applyBuyerCorrections(
    invoice: Invoice,
    dto: ReissueRejectedDto,
    organizationId: string,
    market: string,
  ): Promise<boolean> {
    const kindBefore = invoice.customerTaxpayerKind ?? null;
    const identifiedBefore = !!invoice.customerTaxId?.trim();
    if (dto.customerTaxId !== undefined) {
      const taxId = dto.customerTaxId ?? undefined;
      const named = dto.customerTaxIdType?.trim() || undefined;
      const foreign =
        !!invoice.customerTaxIdType && !!invoice.customerTaxIdCountry && invoice.customerTaxIdCountry.toUpperCase() !== market.toUpperCase();
      const document = named
        ? { taxId, identityDocumentTypeCode: named, identityDocumentCountry: dto.customerTaxIdCountry?.trim().toUpperCase() || undefined }
        : foreign
          ? { taxId, identityDocumentTypeCode: invoice.customerTaxIdType ?? undefined, identityDocumentCountry: invoice.customerTaxIdCountry ?? undefined }
          : { taxId };
      const resolved = await this.customers.resolveIdentityDocument(
        { ...document, taxpayerKind: dto.customerTaxpayerKind ?? undefined },
        organizationId,
        // The same buyer: the kind the document froze answers for a document issued to both kinds.
        invoice.customerTaxpayerKind,
      );
      // A number, its document and the kind of party it identifies, or no number, as the resolver
      // answers (`CK_invoices_customer_tax_id_document`, `CK_invoices_customer_taxpayer_kind`).
      invoice.customerTaxId = resolved.taxId ?? null;
      invoice.customerTaxIdType = resolved.identityDocumentTypeCode ?? null;
      invoice.customerTaxIdCountry = resolved.identityDocumentCountry ?? null;
      invoice.customerTaxpayerKind = resolved.taxpayerKind ?? null;
    }
    if (dto.customerName !== undefined) invoice.customerName = dto.customerName.trim();
    if (dto.customerAddress !== undefined) invoice.customerAddress = dto.customerAddress?.trim() || null;

    // The answers, stated or left as frozen, are judged again whenever they, the kind of person or
    // whether the buyer states a tax ID change: an answer open to one kind is not necessarily open
    // to the other, and a field required only of an identified buyer binds one that now is.
    const kindChanged = (invoice.customerTaxpayerKind ?? null) !== kindBefore;
    const identifiedChanged = !!invoice.customerTaxId?.trim() !== identifiedBefore;
    if (dto.customerFiscalProfile === undefined && !kindChanged && !identifiedChanged) return false;
    const before = invoice.customerFiscalProfile ?? {};
    const stated = dto.customerFiscalProfile ?? before;
    const kind = invoice.customerTaxpayerKind ?? null;
    const errors = validateBuyerFiscalFields(market, { kind, taxId: invoice.customerTaxId }, stated);
    if (errors.length > 0) {
      throw new BadRequestError('customers.fiscal_profile_refused', {
        authority: fiscalAuthorityOf(market),
        fields: errors.map((error) => error.label).join(', '),
      });
    }
    invoice.customerFiscalProfile = normalizeBuyerFiscalFields(market, kind, stated);
    return JSON.stringify(sortedEntries(invoice.customerFiscalProfile)) !== JSON.stringify(sortedEntries(before));
  }

  private async lockInvoice(manager: EntityManager, invoiceId: string, organizationId: string): Promise<Invoice> {
    await manager.query(`SELECT "id" FROM "invoices" WHERE "id" = $1 AND "organization_id" = $2 FOR UPDATE`, [invoiceId, organizationId]);
    const invoice = await manager.findOne(Invoice, { where: { id: invoiceId, organizationId }, relations: ['lineItems', 'customer'] });
    if (!invoice) throw new NotFoundError('invoices.invoice_id_not_found', { id: invoiceId });
    if (invoice.status === InvoiceStatus.DRAFT) throw new ConflictError('invoices.rejection.not_issued');
    return invoice;
  }
}

function round6(value: number): number {
  return roundAmount(value, 6);
}

function dateOnly(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  return typeof value === 'string' ? value.slice(0, 10) : value.toISOString().slice(0, 10);
}

function appendNote(notes: string | null | undefined, line: string): string {
  return notes?.trim() ? `${notes.trim()}\n${line}` : line;
}

/** A record's entries in key order, to compare two answers whatever order their keys were written in. */
function sortedEntries(values: Readonly<Record<string, string>>): [string, string][] {
  return Object.entries(values).sort(([a], [b]) => a.localeCompare(b));
}
