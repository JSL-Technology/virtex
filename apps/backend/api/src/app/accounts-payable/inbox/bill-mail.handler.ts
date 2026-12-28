import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';
import {
  InboundMailAttachment,
  InboundMailHandler,
  InboundMailHandlerRegistry,
  InboundMailMessage,
  InboundMailOutcome,
  UnreadAttachment,
} from '../../contracts/inbound-mail/inbound-mail.contract';
import { UploadInspector } from '../../common/uploads/upload-inspector';
import { EntitlementsPort } from '../../saas/contracts/entitlements.contract';
import { AiAssistPort } from '../../contracts/ai/ai-assist.contract';
import { withTenant } from '../../shared/tenancy/tenant-job';
import { isLocalizedError } from '../../i18n/localized.exception';
import { BillCaptureService, BillCaptureSuggestion, SupplierDocument } from '../bill-capture.service';
import { AccountsPayableService } from '../accounts-payable.service';
import { CreateVendorBillDto } from '../dto/create-vendor-bill.dto';
import { matchPurchaseOrder, OpenOrder, OrderMatch } from './purchase-order-match';
import { lineAmount, quantityLeft } from '../../common/money';

/** Why a read bill was left for a person instead of becoming a draft. */
export type BillReviewReason =
  | 'unknown_supplier'
  | 'not_a_bill'
  | 'other_buyer'
  | 'possible_duplicate'
  | 'document_number'
  | 'arithmetic'
  | 'unmatched_lines'
  | 'no_total'
  | 'rejected_by_rules';

export interface BillReviewItem {
  attachmentId: string;
  fileName: string;
  reasons: BillReviewReason[];
  /** The server's refusal, when saving the draft was refused. */
  refusal?: string;
  suggestion: BillCaptureSuggestion;
  purchaseOrder: { id: string; number: string } | null;
}

/**
 * Supplier bills by e-mail: each PDF, photo or XML attached is read (the same reading and checks
 * as a bill uploaded by hand, by the company's market) and becomes a **draft** bill when nothing is
 * in doubt — the supplier known by its tax identifier, the document number valid, the arithmetic
 * right, no duplicate, every line on a product or an account — linked to the open purchase order
 * it is clearly for. Anything in doubt waits in the inbox with what was read, for a person to
 * finish in the form. Nothing is ever approved or posted from here.
 *
 * Each attachment is judged as a supplier's document (`vendorBill`) before it is read: by its
 * bytes, a photo rewritten as it would be from the form. One that is not a document a bill can be
 * read from (a HEIC, an image that does not decode) is listed as unread, so the inbox says so
 * rather than the document silently not becoming anything.
 */
@Injectable()
export class BillMailHandler implements InboundMailHandler, OnModuleInit {
  readonly purpose = 'BILLS' as const;
  private readonly logger = new Logger(BillMailHandler.name);

  constructor(
    private readonly registry: InboundMailHandlerRegistry,
    private readonly capture: BillCaptureService,
    private readonly bills: AccountsPayableService,
    private readonly entitlements: EntitlementsPort,
    private readonly ai: AiAssistPort,
    private readonly inspector: UploadInspector,
    private readonly dataSource: DataSource,
  ) {}

  onModuleInit(): void {
    this.registry.register(this);
  }

  async handle(message: InboundMailMessage): Promise<InboundMailOutcome> {
    const organizationId = message.organizationId;
    if (!message.attachments.length) return { status: 'REJECTED', reason: 'inbound_mail.no_document', records: [] };
    const inPlan = await withTenant(this.dataSource, organizationId, () => this.entitlements.checkFeature(organizationId, 'ai_vision'));
    const modelReads = inPlan && this.ai.available();

    const records: InboundMailOutcome['records'] = [];
    const review: BillReviewItem[] = [];
    const unread: UnreadAttachment[] = [];
    const electronic: ElectronicDocument[] = [];
    const needModel: InboundMailAttachment[] = [];
    // One at a time: each is read from storage, judged and sent to the model before the next is
    // read, so a message holds one document in memory, not ten.
    for (const attachment of electronicFirst(message.attachments)) {
      const verdict = await this.inspector.examine({ originalname: attachment.fileName, buffer: await attachment.read() }, 'vendorBill');
      if ('refused' in verdict) {
        unread.push({ attachmentId: attachment.id, fileName: attachment.fileName, reason: verdict.refused });
        continue;
      }
      // What an electronic document states is read field by field: no plan or model has a part in it.
      const stated = await this.capture.readElectronicDocument(organizationId, null, verdict.file);
      const original = stated ? null : electronic.find((document) => isPrintedCopy(attachment.fileName, document));
      if (original) {
        await this.keepPrintedCopy(organizationId, original, verdict.file);
        continue;
      }
      if (!stated && !modelReads) {
        needModel.push(attachment);
        continue;
      }
      const suggestion = stated ?? (await this.capture.capture(organizationId, null, verdict.file, { kind: 'mail', inboundMessageId: message.id }));
      const document: ElectronicDocument = { fileName: attachment.fileName, number: suggestion.bill.supplierFiscalNumber, billId: null };
      if (stated) electronic.push(document);
      const purchaseOrder = suggestion.supplier.match ? await this.purchaseOrderFor(organizationId, suggestion) : null;
      const reasons = reviewReasons(suggestion);
      if (reasons.length) {
        review.push({ attachmentId: suggestion.attachment.id, fileName: attachment.fileName, reasons, suggestion, purchaseOrder: purchaseOrder && { id: purchaseOrder.orderId, number: purchaseOrder.number } });
        continue;
      }
      try {
        const bill = await withTenant(this.dataSource, organizationId, () => this.bills.create(draftFrom(suggestion, purchaseOrder), organizationId, null));
        document.billId = bill.id;
        records.push({ type: 'vendor_bill', id: bill.id, label: bill.supplierFiscalNumber ?? suggestion.supplier.match!.name });
      } catch (error) {
        // The bill's own rules refused it (a closed period, a fiscal check): a person decides.
        this.logger.log(`Mailed bill left for review: ${(error as Error)?.message}`);
        review.push({
          attachmentId: suggestion.attachment.id,
          fileName: attachment.fileName,
          reasons: ['rejected_by_rules'],
          refusal: isLocalizedError(error) ? error.messageKey : 'accounts_payable.mail_draft_refused',
          suggestion,
          purchaseOrder: purchaseOrder && { id: purchaseOrder.orderId, number: purchaseOrder.number },
        });
      }
    }
    if (needModel.length && !records.length && !review.length) {
      if (inPlan) throw new Error('AI not available'); // retried later by the queue: nothing was made of the message yet
      return { status: 'REJECTED', reason: 'inbound_mail.not_in_plan', records: [], ...(unread.length ? { review: { unread } } : {}) };
    }
    // The message is settled by its electronic documents: the rest is named, never read again with them.
    for (const { id, fileName } of needModel) unread.push({ attachmentId: id, fileName, reason: inPlan ? 'reader_unavailable' : 'not_in_plan' });
    // Nothing a bill could be read from: rejected, with what each attachment was refused for.
    if (!records.length && !review.length) {
      return { status: 'REJECTED', reason: 'inbound_mail.no_document', records: [], review: { unread } };
    }
    // A document that could not be read may be a bill of its own: a person looks.
    const needsReview = review.length > 0 || unread.length > 0;
    return {
      status: needsReview ? 'NEEDS_REVIEW' : 'PROCESSED',
      records,
      ...(needsReview ? { review: { bills: review, unread } } : {}),
    };
  }

  /** The PDF a supplier sends beside its electronic document is that bill's evidence, not another bill. */
  private async keepPrintedCopy(organizationId: string, { billId }: ElectronicDocument, file: SupplierDocument): Promise<void> {
    // Left for a person: the copy stays in the message, beside the document it prints.
    if (!billId) return;
    await withTenant(this.dataSource, organizationId, async () => {
      await this.capture.attach(organizationId, billId, await this.capture.stage(organizationId, null, file));
    });
  }

  private purchaseOrderFor(organizationId: string, suggestion: BillCaptureSuggestion): Promise<OrderMatch | null> {
    return withTenant(this.dataSource, organizationId, async () => {
      const rows: Array<{ id: string; number: string; total: string; line_id: string | null; product_id: string | null; quantity: string | null; billed_quantity: string | null; unit_price: string | null; currency_code: string }> =
        await this.dataSource.query(
          `SELECT o."id", o."number", o."total", o."currency_code", l."id" AS "line_id", l."product_id", l."quantity", l."billed_quantity", l."unit_price"
             FROM "purchase_orders" o
             LEFT JOIN "purchase_order_lines" l ON l."order_id" = o."id"
            WHERE o."organization_id" = $1 AND o."supplier_id" = $2 AND o."cancelled_at" IS NULL
              AND o."status" IN ('APPROVED', 'SENT', 'PARTIALLY_RECEIVED', 'RECEIVED')
            ORDER BY o."order_date" DESC
            LIMIT 500`,
          [organizationId, suggestion.supplier.match!.id],
        );
      const orders = new Map<string, OpenOrder>();
      for (const row of rows) {
        const order = orders.get(row.id) ?? { id: row.id, number: row.number, total: Number(row.total), unbilled: 0, lines: [] };
        if (row.line_id) {
          const quantity = Number(row.quantity ?? 0);
          const billed = Number(row.billed_quantity ?? 0);
          order.lines.push({ id: row.line_id, productId: row.product_id, quantity, billedQuantity: billed });
          order.unbilled += lineAmount(quantityLeft(quantity, billed), Number(row.unit_price ?? 0), row.currency_code);
        }
        orders.set(row.id, order);
      }
      return matchPurchaseOrder([...orders.values()].filter((order) => order.lines.some((line) => line.quantity > line.billedQuantity)), {
        total: suggestion.bill.subtotal ?? suggestion.bill.total,
        lines: suggestion.lines.map((line) => ({ productId: line.productId, quantity: line.quantity })),
      });
    });
  }
}

/** An electronic document of the message, already read, and the draft made of it (null: left for a person). */
interface ElectronicDocument {
  fileName: string;
  number: string | null;
  billId: string | null;
}

/** What may be electronic is read first, so its printed copy is known for what it is whatever the order it came in. */
function electronicFirst(attachments: InboundMailAttachment[]): InboundMailAttachment[] {
  const mayBeElectronic = ({ fileName, mimeType }: InboundMailAttachment) => /\.xml$/i.test(fileName) || /\bxml\b/i.test(mimeType);
  return [...attachments.filter(mayBeElectronic), ...attachments.filter((attachment) => !mayBeElectronic(attachment))];
}

/** The same name as the electronic document, or one that carries its number: how issuers name the copy they print. */
function isPrintedCopy(fileName: string, document: ElectronicDocument): boolean {
  const stem = (name: string) => name.replace(/\.[^.]*$/, '').trim().toUpperCase();
  const name = stem(fileName);
  return name === stem(document.fileName) || (!!document.number && name.includes(document.number.toUpperCase()));
}

/** Everything that keeps a read bill from becoming a draft on its own. */
export function reviewReasons(suggestion: BillCaptureSuggestion): BillReviewReason[] {
  const reasons: BillReviewReason[] = [];
  if (suggestion.documentKind !== 'invoice') reasons.push('not_a_bill');
  if (suggestion.checks.otherBuyerTaxId) reasons.push('other_buyer');
  if (!suggestion.supplier.match) reasons.push('unknown_supplier');
  if (suggestion.checks.duplicateBillId || suggestion.checks.sameFileBillId) reasons.push('possible_duplicate');
  if (suggestion.checks.supplierDocument.status === 'invalid' || suggestion.checks.supplierDocument.status === 'missing') {
    reasons.push('document_number');
  }
  if (suggestion.checks.arithmetic.length) reasons.push('arithmetic');
  if (!suggestion.lines.length || suggestion.lines.some((line) => !line.productId && !line.expenseAccountId)) reasons.push('unmatched_lines');
  if (!suggestion.bill.total || !suggestion.bill.date) reasons.push('no_total');
  return reasons;
}

/** The draft bill, as the form would have saved it, from a suggestion nothing is in doubt about. */
export function draftFrom(suggestion: BillCaptureSuggestion, order: OrderMatch | null): CreateVendorBillDto {
  const bill = suggestion.bill;
  return {
    vendorId: suggestion.supplier.match!.id,
    ...(order ? { purchaseOrderId: order.orderId } : {}),
    date: bill.date!,
    dueDate: bill.dueDate ?? bill.date!,
    lines: suggestion.lines.map((line, index) => ({
      product: line.description.slice(0, 500),
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      total: line.total,
      ...(line.productId ? { productId: line.productId } : {}),
      ...(line.expenseAccountId ? { expenseAccountId: line.expenseAccountId } : {}),
      // A message read before the lines carried them has neither.
      ...(line.nature ? { nature: line.nature } : {}),
      ...(line.taxRate !== null && line.taxRate !== undefined ? { taxRate: line.taxRate } : {}),
      ...(order?.lineMap[index] ? { purchaseOrderLineId: order.lineMap[index] } : {}),
    })),
    total: bill.total ?? undefined,
    ...(bill.currencyCode ? { currencyCode: bill.currencyCode } : {}),
    ...(bill.supplierFiscalNumber ? { supplierFiscalNumber: bill.supplierFiscalNumber } : {}),
    ...(bill.modifiedSupplierFiscalNumber ? { modifiedSupplierFiscalNumber: bill.modifiedSupplierFiscalNumber } : {}),
    ...(bill.taxAmount !== null ? { taxAmount: bill.taxAmount } : {}),
    ...(bill.serviceCharge !== null ? { serviceCharge: bill.serviceCharge } : {}),
    ...(bill.exciseAmount ? { exciseAmount: bill.exciseAmount } : {}),
    ...(bill.otherTaxes ? { otherTaxes: bill.otherTaxes } : {}),
    // What the market asked about the purchase, as far as the document said it.
    ...(Object.keys(bill.fiscalAttributes).length ? { fiscalAttributes: bill.fiscalAttributes } : {}),
    ...(bill.paymentMethodCode ? { paymentMethodCode: bill.paymentMethodCode } : {}),
    attachmentIds: [suggestion.attachment.id],
  } as CreateVendorBillDto;
}
