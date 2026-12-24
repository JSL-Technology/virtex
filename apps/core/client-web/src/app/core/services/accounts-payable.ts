import { BranchesService } from '../tenancy/branches.service';
import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Consent } from '@virtex/shared/types';
import { Observable, catchError, map, tap } from 'rxjs';
import type { AuthorityMessageView } from '@virtex/shared/ui-i18n';
import { IdempotencyKeyService } from '../http/idempotency-key.service';
import { readBlobError } from '../http/read-blob-error';
import type { CounterpartyDeliveryStatus, FiscalNoticeView, FiscalSubmissionStatus } from './einvoicing';
import type { FiscalRefusal } from './invoices';
import { environment } from '../../../environments/environment';
import { StepUpShown, authorizing } from './step-up-actions';

/**
 * Mirrors `VendorBillStatus` on the server.
 *
 * It used to read `'Draft' | 'Submitted' | 'Approved' | 'Paid' | 'Void'` — five title-case words
 * the server has never sent. The status badge switched on them, so every bill fell through to the
 * default and rendered as a draft whatever it actually was, and the raw value printed beside it
 * was an uppercase enum member no reader was meant to see.
 */
export type VendorBillStatus =
  | 'DRAFT'
  | 'PENDING_APPROVAL'
  | 'ON_HOLD'
  | 'OPEN'
  | 'PARTIALLY_PAID'
  | 'PAID'
  | 'VOID'
  | 'REJECTED';

/**
 * A supplier bill as the server actually returns it.
 *
 * ## What this replaced
 *
 * `billNumber`, `issueDate` and `vendorName` — three fields the API has never sent. The entity
 * carries the supplier's document number, `date` and a `vendor` relation. The list template printed
 * all three, so the
 * supplier column and the date columns were blank and the link into the detail page had no text to
 * click on. The create DTO was worse: `supplierId`, `billNumber`, `issueDate` and
 * `lineItems[{description, quantity, price}]` against a server expecting `vendorId`, `date`,
 * `dueDate` and `lines[{product, quantity, unitPrice, total}]`. Not one field name matched, and
 * with `whitelist` and `forbidNonWhitelisted` both on, every POST was rejected: the "new supplier
 * bill" screen could not create a bill, ever, and the component reported a generic save error.
 */
export interface VendorBillLine {
  id?: string;
  /** The item or service, as it reads on the supplier's document. */
  product: string;
  quantity: number;
  unitPrice: number;
  total: number;
  productId?: string | null;
  expenseAccountId?: string | null;
  /** The unit `quantity` and `unitPrice` are in: an order line's own (INV-14). */
  unitOfMeasure?: string | null;
  purchaseOrderLineId?: string | null;
  nature?: 'GOODS' | 'SERVICES' | null;
  /** The rate its tax was computed with, as a fraction; null on a bill entered as totals. */
  taxRate?: number | null;
}

/**
 * Where the document the company issued itself for a purchase stands with its authority (QA-01): a
 * Dominican E41, E43 or E47.
 */
export interface SelfIssuedStanding {
  documentType: string | null;
  fiscalNumber: string | null;
  status: FiscalSubmissionStatus;
  /** The paper number it replaces, for a purchase documented during a contingency; null otherwise. */
  replaces: string | null;
  trackingId: string | null;
  securityCode: string | null;
  verificationUrl: string | null;
  messages: string[];
  authorityMessages: AuthorityMessageView[];
  /** This application's own notice on where the document stands. */
  notice: FiscalNoticeView | null;
  /** Why the authority holds no valid document for it; null where it may hold one. */
  cause: 'REJECTED' | 'NEVER_DELIVERED' | null;
  /** A reissue would keep the number: the authority did not spend it. */
  numberReusable: boolean;
  attempts: number;
  nextAttemptAt: string | null;
  reviewRequiredAt: string | null;
  sentAt: string | null;
  respondedAt: string | null;
}

/** An attempt the authority rejected or never received, kept as it was. */
export interface SelfIssuedRejection {
  fiscalNumber: string | null;
  cause: 'REJECTED' | 'NEVER_DELIVERED';
  messages: string[];
  authorityMessages: AuthorityMessageView[];
  refusal: FiscalRefusal | null;
  rejectedAt: string;
  resolution: string | null;
  resolvedFiscalNumber: string | null;
}

export interface SelfIssuedDocument extends SelfIssuedStanding {
  rejections: SelfIssuedRejection[];
}

/** What of a bill its figures depend on, as far as it has been typed. */
export interface VendorBillQuoteRequest {
  date: string;
  vendorId?: string;
  currencyCode?: string;
  lines: Array<{ quantity: number; unitPrice: number; productId?: string; nature?: 'GOODS' | 'SERVICES'; taxRate?: number }>;
  supplierFiscalNumber?: string;
  selfIssuedDocumentType?: string;
  fiscalAttributes?: Record<string, string>;
  exciseAmount?: number;
  otherTaxes?: number;
  serviceCharge?: number;
  taxAmount?: number;
  taxOverrideReason?: string;
  taxToCost?: number;
  taxProportional?: number;
  taxWithheld?: number;
  incomeTaxWithheld?: number;
  withholdingOverrideReason?: string;
}

/** A rule of the market's that withholds on this purchase, with the norm it comes from. */
export interface QuotedWithholdingRegime {
  code: string;
  /** `VAT`: a share of the tax; `INCOME`: a share of the base. */
  kind: 'VAT' | 'INCOME';
  rate: number;
  legalBasis: string;
}

/** What the server would record the bill with as it stands, and why (QA-10, QA-11). */
export interface VendorBillQuote {
  /** The rates a line may state on the bill's date; empty where the market has no national ones. */
  taxRates: number[];
  /** The rate a new line starts with; null where there is none to offer. */
  usualTaxRate: number | null;
  subtotal: number;
  taxAmount: number;
  /** What the lines' rates produce; null when no line states one. */
  computedTaxAmount: number | null;
  /** The part of the tax that is cost, and the part under the proportionality rule. */
  taxToCost: number;
  taxProportional: number;
  /** False for a company whose own tax regime credits none: it is all cost, and there is nothing to state. */
  creditsPurchaseTax: boolean;
  taxWithheld: number;
  incomeTaxWithheld: number;
  /** What the regimes withhold, whatever was stated. */
  suggested: { taxWithheld: number; incomeTaxWithheld: number };
  regimes: QuotedWithholdingRegime[];
  /** What the law asks to know before anything can be withheld, when nobody has said it yet. */
  openQuestion: 'SUPPLIER_NOT_CLASSIFIED' | 'FOREIGN_CONCEPT_NOT_STATED' | null;
  /** What the authority asks of the purchase, with what its withholding settles filled in where nobody said it. */
  fiscalAttributes: Record<string, string>;
  total: number;
  payable: number;
  /** What could not be recorded as stated, by the figure it concerns. */
  problems: Array<{ field: 'taxRate' | 'taxAmount' | 'taxToCost' | 'withholding' | 'baseSplit'; messageKey: string; params: Record<string, unknown> }>;
}

/** A discrepancy the three-way match found between a bill line and its order line (CMP-01). */
export interface MatchException {
  kind: 'QUANTITY' | 'PRICE';
  purchaseOrderLineId: string;
  description: string;
  billed: number;
  expected: number;
}

export interface VendorBill {
  /** The number on the supplier's own invoice, where the market asks for it apart from the fiscal one. */
  supplierInvoiceNumber?: string | null;
  id: string;
  vendorId: string;
  /** The branch that received it; null for a company without branches. */
  branchId?: string | null;
  vendor?: { id: string; name: string; taxId?: string | null };
  /**
   * The number on the supplier's own document, as their market's authority issues it: an NCF, a
   * CFDI folio fiscal, an NF-e access key. Optional: not every market numbers them.
   */
  supplierFiscalNumber?: string | null;
  /** The document the company issues itself for the purchase; null when the supplier issues theirs. */
  selfIssuedDocumentType?: string | null;
  /** The number is of a document the company had already issued with another system. */
  issuedElsewhere?: boolean;
  /** Where that document stands; only in the list, and only once the bill is posted. */
  selfIssuedStanding?: SelfIssuedStanding | null;
  /** For a correcting document, the number of the one it modifies. */
  modifiedSupplierFiscalNumber?: string | null;
  date: string;
  dueDate: string;
  paidAt?: string | null;
  currencyCode: string;
  exchangeRate: number;
  total: number;
  totalInBaseCurrency: number;
  balance: number;
  status: VendorBillStatus;
  matchExceptions?: MatchException[] | null;
  /** Who sent it when the match held it: the one person who cannot release it. */
  matchHeldBy?: string | null;
  matchReleaseReason?: string | null;
  matchReleasedAt?: string | null;
  lines?: VendorBillLine[];

  // Fiscal breakdown. The server models all of it for the DGII 606 and the ledger entry posts from
  // it; the client had no way to capture any of it, so every field was stored at zero.
  goodsAmount: number;
  servicesAmount: number;
  taxAmount: number;
  /** Why the tax is not what the lines produce. */
  taxOverrideReason?: string | null;
  taxWithheld: number;
  incomeTaxWithheld: number;
  /** The regimes the withholding follows; empty when it is an exception. */
  withholdingRegimeCodes?: string[];
  /** Why the withholding is not what the regimes say. */
  withholdingOverrideReason?: string | null;
  taxToCost: number;
  taxProportional: number;
  exciseAmount: number;
  otherTaxes: number;
  serviceCharge: number;
  /**
   * What the market's authority asks about the purchase, by the keys that market declares
   * (`purchases.fiscalAttributes` of the country pack). Three columns of DGII codes before.
   */
  fiscalAttributes?: Record<string, string>;
  /** The company's own payment method that settled it; its authority code lives on the method. */
  paymentMethodCode?: string | null;

  journalEntryId?: string | null;
  reversalJournalEntryId?: string | null;
  voidReason?: string | null;
  voidedAt?: string | null;
}

export interface CreateVendorBillLineDto {
  product: string;
  quantity: number;
  unitPrice: number;
  /** Recomputed server-side from quantity × unitPrice; sent so the server can check the client. */
  total: number;
  productId?: string;
  expenseAccountId?: string;
  /** The purchase-order line this bills (three-way match). */
  purchaseOrderLineId?: string;
  /**
   * The unit of the line. Against an order line it must be that line's (the server refuses any
   * other); omitted, the order line's, else the product's purchase unit (INV-14).
   */
  unitOfMeasure?: string;
  /**
   * Goods or services. Left out for a catalogue product (the server takes the product's kind);
   * a free expense line states it. The 606 and the ISR withholding follow from it.
   */
  nature?: 'GOODS' | 'SERVICES';
  /** The rate of the consumption tax, as a fraction: 0.18. Zero is exempt; left out, the bill's tax is stated apart. */
  taxRate?: number;
}

export interface CreateVendorBillDto {
  vendorId: string;
  /** The purchase order the bill was raised against, when there is one. */
  purchaseOrderId?: string;
  /** The receiving branch. Omitted: the person's default branch, else the headquarters. */
  branchId?: string;
  date: string;
  dueDate: string;
  lines: CreateVendorBillLineDto[];
  /** Checked against the lines and the tax breakdown, not stored as given. */
  total?: number;
  currencyCode?: string;
  supplierFiscalNumber?: string;
  modifiedSupplierFiscalNumber?: string;
  /** The document the company issues itself, numbered and sent when the bill is posted (QA-01). */
  selfIssuedDocumentType?: string | null;
  /** The number stated is of such a document, already issued with another system. */
  issuedElsewhere?: boolean;

  /** Only when it is not what the lines' rates produce; the server computes it otherwise. */
  taxAmount?: number;
  taxOverrideReason?: string | null;
  /**
   * Only when they are not what the regimes withhold, with the reason. Zero is not «nothing to
   * say»: it is an exception the server asks to justify (QA-10).
   */
  taxWithheld?: number;
  incomeTaxWithheld?: number;
  withholdingOverrideReason?: string | null;
  taxToCost?: number;
  taxProportional?: number;
  exciseAmount?: number;
  otherTaxes?: number;
  serviceCharge?: number;
  goodsAmount?: number;
  servicesAmount?: number;
  /** The number on the supplier's own invoice; one live bill per supplier and number. */
  supplierInvoiceNumber?: string;
  /** Record a bill the server took for a probable duplicate, once the person confirmed it is not. */
  allowPossibleDuplicate?: boolean;

  /** Answers to what the market's authority asks; checked against the market's own declaration. */
  fiscalAttributes?: Record<string, string>;
  paymentMethodCode?: string;
  /** The supplier's documents uploaded while entering the bill; they become its evidence. */
  attachmentIds?: string[];
}

/** A supplier's document kept with a bill (or staged for one still being entered). */
export interface VendorBillAttachment {
  id: string;
  vendorBillId: string | null;
  fileName: string;
  mimeType: string;
  fileSize: number;
  createdAt: string;
}

export type ArithmeticIssue =
  | { kind: 'lines_vs_subtotal'; lines: number; subtotal: number }
  | { kind: 'subtotal_tax_vs_total'; computed: number; total: number };

/** What the server read from a supplier's document. Nothing has been recorded. */
export interface BillCaptureSuggestion {
  attachment: { id: string; fileName: string; mimeType: string };
  /** Read by a model, or field by field from the supplier's electronic document; absent on what was read before it was said. */
  source?: 'AI_READING' | 'ELECTRONIC_DOCUMENT';
  /** The market whose rules read and checked the document; `generic` when none is modelled. */
  market: {
    countryCode: string | null;
    generic: boolean;
    documentKind: 'NCF' | 'CFDI_UUID' | 'NFE_KEY' | 'CUFE' | 'FISCAL_NUMBER' | 'INVOICE_NUMBER';
  };
  documentKind: 'invoice' | 'credit_note' | 'debit_note' | 'receipt' | 'not_a_bill';
  supplier: {
    match: { id: string; name: string; taxId: string | null } | null;
    name: string | null;
    taxId: string | null;
    taxIdValid: boolean | null;
    registry: { legalName: string | null; status: string | null } | null;
    /** How to reach the supplier, as their electronic document states it. */
    contact?: { address: string | null; email: string | null; phone: string | null } | null;
  };
  bill: {
    supplierFiscalNumber: string | null;
    modifiedSupplierFiscalNumber: string | null;
    date: string | null;
    dueDate: string | null;
    currencyCode: string | null;
    paymentMethodCode: string | null;
    fiscalAttributes: Record<string, string>;
    taxAmount: number | null;
    serviceCharge: number | null;
    /** Stated by a structured electronic document; null from a photo or a PDF. */
    exciseAmount?: number | null;
    otherTaxes?: number | null;
    /** A discount (negative) or surcharge over the whole document, already spread over the lines below. */
    documentAdjustment?: number | null;
    subtotal: number | null;
    total: number | null;
  };
  lines: Array<{
    description: string;
    quantity: number;
    unitPrice: number;
    total: number;
    /** The line's rate where the document states it (a structured one does); null otherwise. */
    taxRate?: number | null;
    nature?: 'GOODS' | 'SERVICES' | null;
    productId: string | null;
    expenseAccountId: string | null;
    matchedBy: 'history' | 'code' | 'name' | null;
  }>;
  checks: {
    /** The supplier's document number, checked by the company's market (`unverified` where it has no rule). */
    supplierDocument: {
      status: 'ok' | 'missing' | 'invalid' | 'unverified';
      error: 'format' | 'unknown_type' | 'check_digit' | null;
      type: string | null;
      warnings: Array<'no_tax_credit' | 'credit_note_on_bill' | 'sales_only_type'>;
    };
    arithmetic: ArithmeticIssue[];
    duplicateBillId: string | null;
    sameFileBillId: string | null;
    /** The company the document names as its buyer, when it is not this one. Absent in a message read before it was checked. */
    otherBuyerTaxId?: string | null;
  };
  confidence: { supplier: number; document: number; dates: number; amounts: number; lines: number };
}

/** Only a draft is corrected, and any of it: nothing of it is in the books yet. */
export type UpdateVendorBillDto = Partial<CreateVendorBillDto>;

export interface VendorBillPaymentLine {
  vendorBillId: string;
  /** Cash paid against this bill, in the bill's currency. */
  amount: number;
  /** Consumption tax withheld from the supplier and owed to the authority. */
  taxWithheld?: number;
  /** Income tax withheld on this payment. */
  incomeTaxWithheld?: number;
  /** Settlement discount taken. */
  discount?: number;
}

export interface PayVendorBillsDto {
  paymentDate: string;
  /** The bank account the funds leave. A bank account, not a chart-of-accounts row. */
  bankAccountId: string;
  reference?: string;
  /** The paying branch. Omitted: the person's default branch, else the headquarters. */
  branchId?: string;
  lines: VendorBillPaymentLine[];
}

export type PaymentBatchStatus = 'PENDING' | 'PROCESSING' | 'PAID' | 'VOID';

/** One payment to suppliers: the run that settled one or more bills from one bank account. */
export interface PaymentBatch {
  id: string;
  /** `PAY-2026-000042`. */
  number: string;
  paymentDate: string;
  bankAccountId: string;
  reference: string | null;
  status: PaymentBatchStatus;
  branchId?: string | null;
  journalEntryId?: string | null;
  reversalJournalEntryId?: string | null;
  voidReason?: string | null;
  voidedAt?: string | null;
  createdAt?: string;
  bankAccount?: { id: string; name: string; currencyCode: string; accountNumber?: string | null };
  payments?: Array<VendorPayment & { vendorBill?: VendorBill }>;
}

export interface VendorPayment {
  id: string;
  vendorBillId: string;
  paymentBatchId?: string;
  date: string;
  /** Settled against the bill, in the bill's currency: cash + withheld + discount. */
  amount: number;
  /** What left the bank, in the bank account's currency. */
  amountPaid: number;
  taxWithheld: number;
  incomeTaxWithheld: number;
  discount: number;
  exchangeDifference: number;
  exchangeRate: number;
  /** The payment it belongs to: a voided one gave back everything it settled. */
  paymentBatch?: Pick<PaymentBatch, 'id' | 'number' | 'status' | 'paymentDate'>;
}

/** A payment as the list shows it. */
export interface VendorPaymentRow {
  id: string;
  number: string;
  paymentDate: string;
  status: PaymentBatchStatus;
  reference: string | null;
  branchId: string | null;
  journalEntryId: string | null;
  bankAccountId: string;
  bankAccountName: string;
  currencyCode: string;
  totalPaid: number;
  billCount: number;
  suppliers: string | null;
}

export interface VendorPaymentQuery {
  supplierId?: string | null;
  bankAccountId?: string | null;
  branchId?: string | null;
  status?: PaymentBatchStatus | null;
  from?: string | null;
  to?: string | null;
  page?: number;
  limit?: number;
}

export type VendorDebitNoteStatus = 'POSTED' | 'VOIDED';

export interface VendorDebitNote {
  id: string;
  number: string;
  date: string;
  vendorBillId: string;
  branchId: string | null;
  reason: string;
  /** The number on the supplier's own credit note, where their market's authority numbers one. */
  supplierFiscalNumber: string | null;
  amount: number;
  taxAmount: number;
  expenseAccountId: string | null;
  status: VendorDebitNoteStatus;
  journalEntryId: string | null;
  reversalJournalEntryId: string | null;
  voidReason: string | null;
  voidedAt: string | null;
  createdAt?: string;
  vendorBill?: VendorBill;
}

/** A supplier's electronic document the company's receptor accepted, with the bill entered from it. */
export type ReceivedAnswerVerdict = 'ACCEPTED' | 'REJECTED';

/** The company's answer to a supplier's document, and where it stands with each addressee (QA-16). */
export interface ReceivedDocumentAnswer {
  receivedId: string;
  verdict: ReceivedAnswerVerdict;
  /** Why it was rejected; null on a conformity. */
  reason: string | null;
  answeredAt: string;
  /** The copy the authority receives. */
  authority: {
    status: string;
    messages: AuthorityMessageView[];
    /** This application's own notice (no connection, no certificate), never the authority's words. */
    notice: { messageKey: string; params: Record<string, unknown> } | null;
  };
  /** The answer itself, delivered to the supplier's service. */
  supplier: { status: CounterpartyDeliveryStatus; error: string | null };
  /** Whether one of the two has yet to receive it, so it can be sent again now. */
  resendable: boolean;
}

export interface ReceivedPurchaseDocument {
  id: string;
  countryCode: string;
  issuerTaxId: string;
  /** The issuer's name as its document states it; null where it stated none. */
  issuerName: string | null;
  documentNumber: string;
  documentType: string | null;
  issueDate: string | null;
  total: string | null;
  receivedAt: string;
  supplier: { id: string; name: string } | null;
  billId: string | null;
  /** Whether the market takes an answer to a document of its type. */
  takesAnswer: boolean;
  /** The answer the company gave; null when it gave none. */
  answer: ReceivedDocumentAnswer | null;
}

export interface VendorDebitNoteRow {
  id: string;
  number: string;
  date: string;
  reason: string;
  supplierFiscalNumber: string | null;
  amount: number;
  taxAmount: number;
  status: VendorDebitNoteStatus;
  branchId: string | null;
  journalEntryId: string | null;
  vendorBillId: string;
  billSupplierFiscalNumber: string | null;
  currencyCode: string;
  supplierId: string | null;
  supplierName: string | null;
}

export interface VendorDebitNoteQuery {
  supplierId?: string | null;
  vendorBillId?: string | null;
  branchId?: string | null;
  status?: VendorDebitNoteStatus | null;
  from?: string | null;
  to?: string | null;
  page?: number;
  limit?: number;
}

export interface CreateVendorDebitNoteDto {
  vendorBillId: string;
  reason: string;
  amount: number;
  taxAmount?: number;
  expenseAccountId: string;
  date?: string;
  supplierFiscalNumber?: string;
}

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  pages: number;
}

function queryParams(query: object): HttpParams {
  let params = new HttpParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params = params.set(key, String(value));
  }
  return params;
}

@Injectable({ providedIn: 'root' })
export class AccountsPayableService {
  private http = inject(HttpClient);
  private readonly idempotency = inject(IdempotencyKeyService);
  private apiUrl = `${environment.apiUrl}/accounts-payable`;
  private paymentsUrl = `${environment.apiUrl}/vendor-payments`;
  private debitNotesUrl = `${environment.apiUrl}/vendor-debit-notes`;

  getVendorBills(branchId?: string | null): Observable<VendorBill[]> {
    return this.http.get<VendorBill[]>(this.apiUrl, { params: BranchesService.params(branchId) });
  }

  getVendorBillById(id: string): Observable<VendorBill> {
    return this.http.get<VendorBill>(`${this.apiUrl}/${id}`);
  }

  /**
   * Record a supplier bill. `draftKey` identifies the FORM, not the request: a double click or a
   * retry carries one idempotency key and the server replays its first answer instead of
   * recording the same supplier document twice (AP-03). Released once the bill exists.
   */
  createVendorBill(dto: CreateVendorBillDto, draftKey: string = crypto.randomUUID()): Observable<VendorBill> {
    const operation = `vendor-bill:create:${draftKey}`;
    return this.http
      .post<VendorBill>(this.apiUrl, dto, { headers: { 'Idempotency-Key': this.idempotency.keyFor(operation) } })
      .pipe(tap(() => this.idempotency.settle(operation)));
  }

  /** What the bill would be recorded with as it stands: its tax, what is withheld and why. Writes nothing. */
  quoteBill(request: VendorBillQuoteRequest): Observable<VendorBillQuote> {
    return this.http.post<VendorBillQuote>(`${this.apiUrl}/quote`, request);
  }

  /** The document the company issued itself for the purchase, as its authority sees it; null where it has none. */
  selfIssuedDocument(billId: string): Observable<SelfIssuedDocument | null> {
    return this.http
      .get<{ document: SelfIssuedDocument | null }>(`${this.apiUrl}/${billId}/fiscal-document`)
      .pipe(map(({ document }) => document));
  }

  /** Send it again, corrected, when the authority rejected it or never received it. One click, one document. */
  reissueSelfIssuedDocument(billId: string, consent: Consent<'reissue_self_issued_document'>): Observable<SelfIssuedDocument | null> {
    const operation = `vendor-bill:reissue-document:${billId}`;
    return this.http
      .post<{ document: SelfIssuedDocument | null }>(
        `${this.apiUrl}/${billId}/fiscal-document/reissue`,
        { reason: consent.reason },
        { headers: { 'Idempotency-Key': this.idempotency.keyFor(operation) } },
      )
      .pipe(
        tap(() => this.idempotency.settle(operation)),
        map(({ document }) => document),
      );
  }

  updateVendorBill(id: string, dto: UpdateVendorBillDto): Observable<VendorBill> {
    return this.http.patch<VendorBill>(`${this.apiUrl}/${id}`, dto);
  }

  /** Read a supplier's invoice (photo or PDF) into a suggested bill. The file is kept for the bill. */
  captureBill(file: File): Observable<BillCaptureSuggestion> {
    return this.http.post<BillCaptureSuggestion>(`${this.apiUrl}/capture`, fileForm(file));
  }

  /**
   * The suppliers' electronic documents the receptor accepted, newest first, a page at a time.
   * `pending`: only those still a purchase to enter.
   */
  receivedDocuments(pending: boolean, cursor: string | null = null): Observable<{ items: ReceivedPurchaseDocument[]; nextCursor: string | null }> {
    return this.http.get<{ items: ReceivedPurchaseDocument[]; nextCursor: string | null }>(`${this.apiUrl}/received-documents`, {
      params: { ...(pending ? { pending } : {}), ...(cursor ? { cursor } : {}) },
    });
  }

  /** A received electronic document read into a suggested bill; its XML is kept for the bill. */
  suggestFromReceived(id: string): Observable<BillCaptureSuggestion> {
    return this.http.post<BillCaptureSuggestion>(`${this.apiUrl}/received-documents/${id}/suggestion`, {});
  }

  /** Accept a received document, or reject it with a reason: the supplier gets it and the authority a copy (QA-16). */
  answerReceived(id: string, verdict: ReceivedAnswerVerdict, reason: string | undefined, _asked: Consent<'answer_received_document'>): Observable<ReceivedDocumentAnswer> {
    return this.http.post<ReceivedDocumentAnswer>(`${this.apiUrl}/received-documents/${id}/answer`, reason ? { verdict, reason } : { verdict });
  }

  /** Send the answer given again to whoever has yet to receive it. */
  resendReceivedAnswer(id: string): Observable<ReceivedDocumentAnswer> {
    return this.http.post<ReceivedDocumentAnswer>(`${this.apiUrl}/received-documents/${id}/answer/resend`, {});
  }

  /**
   * Keep a supplier's document for the bill being entered. `reading`: the bill an electronic one
   * states, which takes no AI; null for a photo or a PDF.
   */
  stageAttachment(file: File): Observable<VendorBillAttachment & { reading: BillCaptureSuggestion | null }> {
    return this.http.post<VendorBillAttachment & { reading: BillCaptureSuggestion | null }>(`${this.apiUrl}/attachments`, fileForm(file));
  }

  attachToBill(billId: string, file: File): Observable<VendorBillAttachment> {
    return this.http.post<VendorBillAttachment>(`${this.apiUrl}/${billId}/attachments`, fileForm(file));
  }

  billAttachments(billId: string): Observable<VendorBillAttachment[]> {
    return this.http.get<VendorBillAttachment[]>(`${this.apiUrl}/${billId}/attachments`);
  }

  /** The file itself, through the authenticated client (a plain link would not carry the session rules). */
  downloadAttachment(attachmentId: string): Observable<Blob> {
    return this.http
      .get(`${this.apiUrl}/attachments/${attachmentId}/download`, { responseType: 'blob' })
      .pipe(catchError(readBlobError));
  }

  /**
   * Settle one or more bills.
   *
   * There was no method for it and no route behind it: `createPaymentBatch` existed on the server,
   * was exposed by no controller and called by nothing, so a supplier invoice could be recorded and
   * approved but never paid.
   */
  payBills(dto: PayVendorBillsDto, shown: StepUpShown<'pay_suppliers'>): Observable<PaymentBatch> {
    return this.http.post<PaymentBatch>(`${this.apiUrl}/payments`, dto, authorizing('pay_suppliers', shown));
  }

  listPayments(billId: string): Observable<VendorPayment[]> {
    return this.http.get<VendorPayment[]>(`${this.apiUrl}/${billId}/payments`);
  }

  /** Payments made, newest first: what left which account, for how many bills, to whom. */
  payments(query: VendorPaymentQuery = {}): Observable<Paged<VendorPaymentRow>> {
    return this.http.get<Paged<VendorPaymentRow>>(this.paymentsUrl, { params: queryParams(query) });
  }

  payment(id: string): Observable<PaymentBatch> {
    return this.http.get<PaymentBatch>(`${this.paymentsUrl}/${id}`);
  }

  /** Undo a payment: every bill owes again what it settled, and its entry is reversed. */
  voidPayment(id: string, consent: Consent<'void_supplier_payment'>, reversalDate?: string): Observable<PaymentBatch> {
    return this.http.post<PaymentBatch>(`${this.paymentsUrl}/${id}/void`, { reason: consent.reason, reversalDate });
  }

  debitNotes(query: VendorDebitNoteQuery = {}): Observable<Paged<VendorDebitNoteRow>> {
    return this.http.get<Paged<VendorDebitNoteRow>>(this.debitNotesUrl, { params: queryParams(query) });
  }

  debitNote(id: string): Observable<VendorDebitNote> {
    return this.http.get<VendorDebitNote>(`${this.debitNotesUrl}/${id}`);
  }

  createDebitNote(dto: CreateVendorDebitNoteDto): Observable<VendorDebitNote> {
    return this.http.post<VendorDebitNote>(this.debitNotesUrl, dto);
  }

  voidDebitNote(id: string, consent: Consent<'void_debit_note'>, reversalDate?: string): Observable<VendorDebitNote> {
    return this.http.post<VendorDebitNote>(`${this.debitNotesUrl}/${id}/void`, { reason: consent.reason, reversalDate });
  }

  /**
   * Record the number on the supplier's document on a posted bill that has none (QA R3-A04) — the
   * repair a purchases return asks for, in whatever market the company is in.
   */
  recordSupplierFiscalNumber(id: string, supplierFiscalNumber: string, issuedElsewhere = false): Observable<VendorBill> {
    return this.http.post<VendorBill>(`${this.apiUrl}/${id}/supplier-fiscal-number`, {
      supplierFiscalNumber,
      ...(issuedElsewhere ? { issuedElsewhere } : {}),
    });
  }

  /**
   * Answer what the market's authority asks about a purchase already posted: the classification is
   * often the accountant's at month end, not the entry clerk's.
   */
  recordFiscalAttributes(id: string, fiscalAttributes: Record<string, string>): Observable<VendorBill> {
    return this.http.patch<VendorBill>(`${this.apiUrl}/${id}/fiscal-attributes`, { fiscalAttributes });
  }

  voidBill(id: string, consent: Consent<'void_supplier_bill'>, reversalDate?: string): Observable<VendorBill> {
    return this.http.post<VendorBill>(`${this.apiUrl}/${id}/void`, { reason: consent.reason, reversalDate });
  }

  /** Release a bill the three-way match held, with the reason, and submit it (CMP-01). */
  releaseMatchHold(id: string, consent: Consent<'release_match_hold'>): Observable<VendorBill> {
    return this.http.post<VendorBill>(`${this.apiUrl}/${id}/release-match-hold`, { reason: consent.reason });
  }

  submitForApproval(id: string, consent: Consent<'submit_supplier_bill'>): Observable<VendorBill> {
    return this.http.post<VendorBill>(`${this.apiUrl}/${id}/submit-for-approval`, {});
  }
}

function fileForm(file: File): FormData {
  const form = new FormData();
  form.append('file', file, file.name);
  return form;
}
