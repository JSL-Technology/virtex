import type { Consent, LocalizedName, TransitionPreview } from '@virtex/shared/types';
import type { FiscalFieldSpec } from './country.service';
import type { DocumentLot } from '../../features/inventory/data/stock.service';
import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import { environment } from '../../../environments/environment';
import { IdempotencyKeyService } from '../http/idempotency-key.service';
import type { AuthorityMessageView } from '@virtex/shared/ui-i18n';

export type TaxTreatment = 'TAXED' | 'ZERO_RATED' | 'EXEMPT';

export type PaymentMethod =
  | 'CASH'
  | 'CHECK'
  | 'CREDIT_CARD'
  | 'DEBIT_CARD'
  | 'CREDIT'
  | 'BANK_TRANSFER'
  | 'GIFT_CARD'
  | 'SWAP'
  | 'OTHER';

export type InvoiceStatus =
  | 'Draft'
  | 'Pending'
  | 'Paid'
  | 'Partially Paid'
  | 'Void'
  | 'Credit Note';

/**
 * A fiscal document type the tenant's market lets them issue.
 *
 * This used to be a union of the twelve Dominican comprobante codes, which made every other
 * market's document type unrepresentable in the client: a Chilean DTE 33, a Mexican `I` or a
 * Brazilian `55` could not be typed, let alone offered. The server now describes the types its
 * market's adapter owns, and the label travels as a translation key so the client carries no
 * country's vocabulary of its own.
 */
/** What the customer gives for what the document delivers: a sale, or nothing at all. */
export type InvoiceConsideration = 'ONEROUS' | 'GRATUITOUS';

export interface FiscalDocumentTypeOption {
  /** The authority's own code, written verbatim into the document. */
  code: string;
  /** Translation key naming the type. */
  labelKey: string;
  /** Whether the buyer's tax identifier is mandatory for this type. */
  requiresBuyerTaxId: boolean;
  /** Signed and sent to the authority; false for a traditional document numbered and printed. */
  electronic?: boolean;
  /** The tenant holds a live range (active, numbers left, not expired) for this type. */
  available?: boolean;
  /** Available and nothing else missing (an electronic type also needs a certificate): issuable now. */
  issuable?: boolean;
  /** Catalogue key naming what stands in the way, or null. */
  blockedBy?: string | null;
}

export interface InvoiceLineItem {
  id?: string;
  productId?: string | null;
  description: string;
  sortOrder: number;
  quantity: number;
  unitOfMeasure?: string | null;
  /** Stock units in one unit of the line, frozen when it was written (INV-14). */
  stockFactor?: number;
  /** The lots the line named (V4), in its own unit. */
  lots?: DocumentLot[] | null;
  price: number;
  discountRate: number;
  discountAmount: number;
  lineSubtotal: number;
  taxRate: number;
  taxAmount: number;
  taxTreatment: TaxTreatment;
  isService: boolean;
  creditedQuantity: number;
}

export interface Invoice {
  id: string;
  invoiceNumber: string;
  /** What the system that created it calls it — its order number — where one did (audit R-16). */
  externalReference?: string | null;
  /** What the document declares to its authority beyond its figures (the Dominican «Tipo de ingreso»). */
  fiscalAttributes?: Record<string, string>;
  fiscalNumber?: string | null;
  fiscalDocumentType?: string | null;
  /** Whether its type is an electronic one in the company's market. Only the document's page is told. */
  electronic?: boolean;
  fiscalNumberExpiresAt?: string | null;
  customerId: string;
  customerName: string;
  customerAddress?: string | null;
  customerTaxId?: string | null;
  /** The customer record, when the server joins it (the document page does). */
  customer?: {
    contactPerson?: string | null;
    email?: string | null;
    taxId?: string | null;
    /** The catalogue document the customer's identifier is (`RNC`, `CEDULA`, `RFC`, `NIT`…). */
    identityDocumentTypeCode?: string | null;
  } | null;
  issueDate: string;
  dueDate: string;
  issuedAt?: string | null;
  subtotal: number;
  discountTotal: number;
  taxedTotal: number;
  exemptTotal: number;
  goodsTotal: number;
  servicesTotal: number;
  tax: number;
  serviceCharge: number;
  taxWithheld: number;
  incomeTaxWithheld: number;
  total: number;
  netReceivable: number;
  balance: number;
  creditedTotal: number;
  currencyCode: string;
  status: InvoiceStatus;
  type: 'INVOICE' | 'CREDIT_NOTE' | 'DEBIT_NOTE';
  paymentMethod: PaymentMethod;
  /** Which of the company's payment methods (`ZELLE`), where it named one. */
  paymentMethodCode?: string | null;
  /** `GRATUITOUS`: a delivery free of charge — its value and tax stated, nothing owed. */
  consideration?: InvoiceConsideration;
  lineItems: InvoiceLineItem[];
  notes?: string;
  originalInvoiceId?: string | null;
  /** Where it was issued; null for a company without branches. */
  branchId?: string | null;
  /** The document discount as stated, a fraction; `discountTotal` is what it came to. */
  documentDiscountRate?: number;
  /** The statutory service charge as stated, a fraction; `serviceCharge` is what it came to. */
  serviceChargeRate?: number;
  /** Why the withholding differs from the buyer's regime; null when it follows the regime. */
  withholdingOverrideReason?: string | null;
  /** The withholding rates stated against the regime, with the reason above; null otherwise. */
  withholdingOverrideTaxRate?: number | null;
  withholdingOverrideIncomeTaxRate?: number | null;
  /**
   * Why the authority holds no valid document for it — it rejected it, or never received it — or
   * null where it may hold one. The register's rows carry it (QA-20); a single document reads its
   * `rejection` instead.
   */
  fiscalCause?: UnreceivedCause | null;
}

/** The server derives every amount; the request carries intent, never totals. */
export interface CreateInvoiceLine {
  productId?: string;
  description?: string;
  quantity: number;
  unitPrice?: number;
  discountRate?: number;
  taxTreatment?: TaxTreatment;
  taxRate?: number;
  unitOfMeasure?: string;
  isService?: boolean;
  /**
   * For a product tracked by lot or serial (V4), the lots it takes, in the line's unit. Omitted
   * for a lot product, the server takes the ones that expire first; a serial is always named.
   */
  lots?: DocumentLot[];
}

/** One line of a priced document, as the server computed it. */
export interface InvoicePreviewLine {
  gross: number;
  discountAmount: number;
  subtotal: number;
  documentDiscountAmount: number;
  taxableBase: number;
  taxRate: number;
  taxAmount: number;
  exciseAmount: number;
  isService: boolean;
}

/**
 * What a document comes to, computed by the server without creating anything.
 *
 * The invoice form used to derive these figures itself. That was a second implementation of the
 * document arithmetic and it had already diverged — it taxed the base before the document
 * discount, knew nothing of excise, and applied whatever withholding the form carried rather than
 * the buyer's regime. The operator watched one number and was issued another.
 */
export interface InvoicePreview {
  subtotal: number;
  discountTotal: number;
  taxedTotal: number;
  exemptTotal: number;
  goodsTotal: number;
  servicesTotal: number;
  tax: number;
  excise: number;
  serviceCharge: number;
  taxWithheld: number;
  incomeTaxWithheld: number;
  total: number;
  netReceivable: number;
  lines: InvoicePreviewLine[];
}

export interface CreateInvoiceDto {
  customerId: string;
  /** What the document states of `InvoicingContext.documentFiscalFields`; a field left out declares the company's answer. */
  fiscalAttributes?: Record<string, string | string[]>;
  issueDate: string;
  dueDate: string;
  notes?: string;
  currencyCode?: string;
  documentDiscountRate?: number;
  serviceChargeRate?: number;
  taxWithholdingRate?: number;
  incomeTaxWithholdingRate?: number;
  /** Required by the server when the stated withholding rates differ from the buyer's regime. */
  withholdingOverrideReason?: string;
  paymentMethod?: PaymentMethod;
  /** One of the company's payment methods by code (`ACH`), where the market lets it keep its own. */
  paymentMethodCode?: string;
  /** A delivery free of charge, where the market offers one (`InvoicingContext.gratuitousTransfer`). */
  consideration?: InvoiceConsideration;
  fiscalDocumentType?: string;
  /** The issuing branch. Omitted: the person's default branch, else the headquarters. */
  branchId?: string;
  lineItems: CreateInvoiceLine[];
}

/**
 * A draft's new contents (`PUT /invoices/:id`). Issuing is its own request — `issue()` — so the
 * flag is not part of it, and the server refuses a body that carries it.
 */
export type UpdateInvoiceDraftDto = Omit<CreateInvoiceDto, 'issue'>;

/**
 * Why a note modifies the document it names, in the product's own terms. No authority code travels
 * from here — each market writes its own for the reason — so the screen is the same everywhere.
 */
export const CREDIT_NOTE_REASONS = ['ANNULMENT', 'GOODS_RETURN', 'PRICE_REDUCTION', 'DETAIL_CORRECTION', 'OTHER'] as const;
export const DEBIT_NOTE_REASONS = ['LATE_PAYMENT_INTEREST', 'ADDITIONAL_CHARGES', 'PRICE_INCREASE', 'PENALTY', 'OTHER'] as const;
export type CreditNoteReason = (typeof CREDIT_NOTE_REASONS)[number];
export type DebitNoteReason = (typeof DEBIT_NOTE_REASONS)[number];
export type AdjustmentReason = CreditNoteReason | DebitNoteReason;

export interface CreditNoteRequest {
  /** Absent: the server derives it from what is credited — the whole document annuls it. */
  adjustmentReason?: CreditNoteReason;
  reason?: string;
  items?: Array<{ lineId: string; quantity: number }>;
  restockGoods?: boolean;
}

export interface DebitNoteRequest {
  reason: DebitNoteReason;
  description: string;
  lines: Array<{
    description: string;
    quantity: number;
    unitPrice: number;
    taxTreatment: 'TAXED' | 'ZERO_RATED' | 'EXEMPT';
    taxRate?: number;
    isService: boolean;
  }>;
}

/** How this invoice can be cancelled in its market, as the server answers it. */
export interface CancellationOptions {
  route: 'VOID' | 'REPORT' | 'CREDIT_NOTE_ONLY' | 'AUTHORITY_EVENT';
  authority: string;
  reasons: Array<{ code: string; labelKey: string; legalBasis: string }>;
  cancellable: boolean;
  blockedBy: string | null;
}

/**
 * One attempt that did not stand, as the server keeps it: rejected by the authority (audit
 * 2026-12-12, N-02), or refused before it was ever sent (QA-05).
 */
export interface FiscalRejectionRecord {
  id: string;
  cause?: UnreceivedCause;
  refusal?: FiscalRefusal | null;
  fiscalNumber: string | null;
  documentType: string | null;
  trackingId: string | null;
  messages: string[];
  /** The same words as the API worded them: each in the reader's language where the market's catalogue knows it. */
  authorityMessages?: AuthorityMessageView[];
  sequenceConsumed: boolean | null;
  rejectedAt: string;
  resolution: 'REISSUED' | 'ANNULLED' | null;
  resolvedAt: string | null;
  resolvedFiscalNumber: string | null;
  resolutionReason: string | null;
}

/**
 * Why the authority holds no valid document under the number: it rejected it, or never received
 * it — its rules refused it before it was sent, or it was held back for a person (QA-05).
 */
export type UnreceivedCause = 'REJECTED' | 'NEVER_DELIVERED';

/** One reason the authority's rules refuse a document, as the server names it: a key and its data. */
export interface FiscalRefusalIssue {
  /** The element as the authority's format names it (`ITBIS1`, `RNCComprador`): not prose. */
  field: string;
  messageKey: string;
  params?: Record<string, unknown>;
}

/** Why the regime refused to build the document, the last time it did. */
export interface FiscalRefusal {
  issues: FiscalRefusalIssue[];
  at: string;
}

/** Where a document the authority rejected or never received stands, and what may be done with it. */
export interface InvoiceRejectionState {
  /** Null where the authority may hold a valid document: there is nothing to reissue or annul. */
  cause: UnreceivedCause | null;
  numberReusable: boolean;
  annulBlockedBy: string | null;
  reissueBlockedBy: string | null;
  messages: string[];
  /** The same words as the API worded them: each in the reader's language where the market's catalogue knows it. */
  authorityMessages?: AuthorityMessageView[];
  refusal: FiscalRefusal | null;
  history: FiscalRejectionRecord[];
}

/** What a reissue may correct: the buyer it names, and the type it is issued as. */
export interface ReissueRejectedRequest {
  reason: string;
  customerTaxId?: string | null;
  customerName?: string;
  customerAddress?: string | null;
  documentType?: string;
}

export interface InvoiceQuery {
  page?: number;
  limit?: number;
  status?: InvoiceStatus;
  /**
   * `none`: only the live documents the authority holds nothing valid for. `valid`: every other
   * one — what a filter on a stored status asks for, so its rows read what was asked for (QA-20).
   */
  fiscalValidity?: 'none' | 'valid';
  customerId?: string;
  from?: string;
  to?: string;
  search?: string;
  /** Only this branch's documents; omitted, every branch the person may see. */
  branchId?: string;
  /** A column the server orders by: `number`, `customer`, `issueDate`, `dueDate`, `total`, `status`. */
  sort?: string;
  direction?: 'asc' | 'desc';
}

export interface PaginatedInvoices {
  items: Invoice[];
  total: number;
  page: number;
  limit: number;
  pages: number;
}

/** See `OrganizationSettings.fiscalEmissionMode` on the server. */
export type FiscalEmissionMode = 'BOTH' | 'ELECTRONIC' | 'TRADITIONAL';

/** Signed and transmitted to the authority, or numbered from an authorised range and printed. */
export type EmissionKind = 'ELECTRONIC' | 'TRADITIONAL';

/**
 * What the invoicing screen needs before it can present a correct form.
 *
 * The client used to hardcode `USD` and an 18 % rate for every market: a Mexican tenant saw 18 %
 * where the IVA is 16 %, and a Dominican one invoiced in dollars by default. The server knows the
 * tenant's country, its functional currency and the rates its regime levies; the client asks.
 */
export interface InvoicingContext {
  ready: boolean;
  missing: string[];
  countryCode: string | null;
  /** Null until the company's settings exist (the context then lists them as missing). */
  baseCurrency: string | null;
  /** Rates the market levies, as fractions, standard rate first. */
  taxRates: number[];
  /** Fixed taxes in force, with their amount per unit in the books' currency (FAC-TX-01). */
  fixedTaxes?: Array<{ id: string; name: string; nameTranslations?: LocalizedName; amount: number }>;
  /** Whether the market's regime issues sales debit notes through the product (FAC-INV-05). */
  debitNotes?: boolean;
  /**
   * Where the market offers a delivery free of charge: the company's types that may carry one, and
   * whether its chart has the account it is charged to. Null: not offered.
   */
  gratuitousTransfer?: { documentTypes: string[]; accountConfigured: boolean } | null;
  /** True where the tax base is sub-national and the tenant must configure it (US, Brazil). */
  taxRequiresConfiguration: boolean;
  /**
   * How the market's tax is set (its country pack). `BY_JURISDICTION`: the server determines each
   * line's rate from the buyer's state and the jurisdictions the company registered; the form shows
   * that rate instead of asking for one.
   */
  taxModel?: 'NATIONAL_RATES' | 'BY_JURISDICTION';
  /** The states the company collects in, with their combined rate today, in a `BY_JURISDICTION` market. */
  registeredJurisdictions?: Array<{ stateCode: string; rate: number }>;
  /** With no jurisdiction registered: issued untaxed (US) or refused until the tax is configured. */
  untaxedWithoutRegistration?: boolean;
  fiscalDocumentTypes: FiscalDocumentTypeOption[];
  /**
   * What the market's authority asks of each document (the Dominican «Tipo de ingreso»), each with
   * the company's own answer — what a document declares when it states none.
   */
  documentFiscalFields?: Array<FiscalFieldSpec & { companyAnswer: string | null }>;
  /** Which documents the company issues: traditional, electronic, or both. */
  emissionMode?: FiscalEmissionMode;
  /** The kind an invoice with no type chosen is issued as, in a market with both; otherwise null. */
  automaticKind?: EmissionKind | null;
  /** The market has traditional and electronic types, so the emission mode applies to it. */
  emissionModeApplies?: boolean;
  /** The company takes the dispensations its authority grants from a filing (R-19). */
  appliesReturnDispensations?: boolean;
  /** The market's electronic documents are signed with a certificate the company uploads. */
  certificateRequired?: boolean;
  /** The market's tax authority as it calls itself (`DGII`, `SAT`, `DIAN`), or null. */
  fiscalAuthority?: string | null;
  /** The name of the company's fiscal identifier in its market (`RNC`, `RFC`, `NIT`…). */
  taxIdLabel?: string;
  serviceChargeRate: number;
  /**
   * The tenant's default credit period in days, for a customer with no terms of their own.
   *
   * A new invoice used to open with its due date equal to its issue date — "due on receipt" —
   * whatever terms the business actually sells on, and the ageing report then called the document
   * overdue the next morning.
   */
  defaultPaymentTermDays: number;
  /** Today in the tenant's time zone (`YYYY-MM-DD`): what a new document is dated. */
  today: string;
}

/** How a drafted note to a customer sounds. */
export type MessageTone = 'cordial' | 'formal' | 'firm';

@Injectable({ providedIn: 'root' })
export class InvoicesService {
  private http = inject(HttpClient);
  private readonly idempotency = inject(IdempotencyKeyService);
  private apiUrl = `${environment.apiUrl}/invoices`;

  /**
   * Paginated, filtered and searched SERVER-side.
   *
   * The previous client fetched every invoice of the tenant on every visit and filtered in memory —
   * and then fetched the whole list a second time just to compute "previous / next".
   */
  getInvoices(query: InvoiceQuery = {}): Observable<PaginatedInvoices> {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== '') {
        params = params.set(key, String(value));
      }
    }
    return this.http.get<PaginatedInvoices>(this.apiUrl, { params });
  }

  getInvoiceById(id: string): Observable<Invoice> {
    return this.http.get<Invoice>(`${this.apiUrl}/${id}`);
  }

  /**
   * Save a new invoice as a draft.
   *
   * `draftKey` identifies the FORM the invoice is being composed in, not the request: two clicks
   * on «Guardar», or a retry after a dropped connection, carry one idempotency key, and the server
   * replays its first answer instead of creating a second invoice
   * (audit 2026-10-31, FLOW-03). The key is released once the creation succeeds.
   */
  createInvoice(invoice: CreateInvoiceDto, draftKey: string): Observable<Invoice> {
    const operation = `invoice:create:${draftKey}`;
    return this.http
      // Always as a draft: left out, the server issues on creation. Issuing is `issue()`, which asks
      // for the consent of whoever read what it does (audit V-31).
      .post<Invoice>(this.apiUrl, { ...invoice, issue: false }, {
        headers: { 'Idempotency-Key': this.idempotency.keyFor(operation) },
      })
      .pipe(tap(() => this.idempotency.settle(operation)));
  }

  /**
   * Price a document without creating it.
   *
   * Runs the same code that will issue it — catalogue tax rates, excise, the buyer's withholding
   * regime — and writes nothing, so the figures the operator sees while composing are the ones
   * that will be on the comprobante.
   */
  preview(invoice: CreateInvoiceDto): Observable<InvoicePreview> {
    return this.http.post<InvoicePreview>(`${this.apiUrl}/preview`, invoice);
  }

  updateDraft(id: string, invoice: UpdateInvoiceDraftDto): Observable<Invoice> {
    return this.http.put<Invoice>(`${this.apiUrl}/${id}`, invoice);
  }

  discardDraft(id: string, consent: Consent<'discard_invoice_draft'>): Observable<void> {
    return this.http.delete<void>(`${this.apiUrl}/${id}`);
  }

  /**
   * Assigns the fiscal number, posts the ledger entry and transmits the e-CF.
   *
   * The idempotency key is minted per invoice, not per call, and held until the issue succeeds.
   * Two clicks on "Emitir" therefore carry ONE key: the server executes once and replays its answer
   * to the second, instead of consuming two fiscal numbers and posting two journal entries for one
   * sale. A key minted inside the HTTP layer could not do this — it would be a different key each
   * time, which is exactly the case idempotency exists to cover.
   */
  issue(id: string, consent: Consent<'issue_invoice'>, fiscalDocumentType?: string): Observable<Invoice> {
    const operation = `invoice:issue:${id}`;
    return this.http
      .post<Invoice>(
        `${this.apiUrl}/${id}/issue`,
        fiscalDocumentType ? { fiscalDocumentType } : {},
        { headers: { 'Idempotency-Key': this.idempotency.keyFor(operation) } },
      )
      .pipe(tap(() => this.idempotency.settle(operation)));
  }

  /**
   * What issuing this invoice would do, without doing it.
   *
   * No idempotency key: a preview commits nothing, so repeating it is free and demanding a key
   * would be ceremony without a purpose.
   */
  previewIssue(id: string, fiscalDocumentType?: string): Observable<TransitionPreview> {
    return this.http.post<TransitionPreview>(
      `${this.apiUrl}/${id}/issue/preview`,
      fiscalDocumentType ? { fiscalDocumentType } : {},
    );
  }

  createCreditNote(invoiceId: string, consent: Consent<'issue_credit_note' | 'void_with_credit_note'>, request: CreditNoteRequest = {}): Observable<Invoice> {
    // Keyed by the invoice being credited AND the amount, so correcting the figure after a mistake
    // is a new intention rather than a replay of the previous answer.
    const operation = `invoice:credit-note:${invoiceId}:${JSON.stringify(request)}`;
    return this.http
      .post<Invoice>(`${this.apiUrl}/${invoiceId}/credit-note`, request, {
        headers: { 'Idempotency-Key': this.idempotency.keyFor(operation) },
      })
      .pipe(tap(() => this.idempotency.settle(operation)));
  }

  /** A charge added to an issued invoice (FAC-INV-05). */
  createDebitNote(invoiceId: string, request: DebitNoteRequest, consent: Consent<'issue_debit_note'>): Observable<Invoice> {
    const operation = `invoice:debit-note:${invoiceId}:${JSON.stringify(request)}`;
    return this.http
      .post<Invoice>(`${this.apiUrl}/${invoiceId}/debit-note`, request, {
        headers: { 'Idempotency-Key': this.idempotency.keyFor(operation) },
      })
      .pipe(tap(() => this.idempotency.settle(operation)));
  }

  cancellationOptions(invoiceId: string): Observable<CancellationOptions> {
    return this.http.get<CancellationOptions>(`${this.apiUrl}/${invoiceId}/cancellation`);
  }

  rejection(invoiceId: string): Observable<InvoiceRejectionState> {
    return this.http.get<InvoiceRejectionState>(`${this.apiUrl}/${invoiceId}/rejection`);
  }

  /** Send a rejected document again, corrected: the same sale, a new electronic document. */
  reissueRejected(invoiceId: string, request: ReissueRejectedRequest, consent: Consent<'reissue_rejected_invoice'>): Observable<Invoice> {
    const operation = `invoice:reissue-rejected:${invoiceId}:${JSON.stringify(request)}`;
    return this.http
      .post<Invoice>(`${this.apiUrl}/${invoiceId}/rejection/reissue`, request, {
        headers: { 'Idempotency-Key': this.idempotency.keyFor(operation) },
      })
      .pipe(tap(() => this.idempotency.settle(operation)));
  }

  /**
   * Annul a rejected document, or withdraw one the authority never received: entries reversed, goods
   * returned, its number given back if unspent.
   */
  annulRejected(invoiceId: string, consent: Consent<'annul_rejected_invoice' | 'withdraw_unsent_invoice'>): Observable<Invoice> {
    const request = { reason: consent.reason };
    const operation = `invoice:annul-rejected:${invoiceId}:${JSON.stringify(request)}`;
    return this.http
      .post<Invoice>(`${this.apiUrl}/${invoiceId}/rejection/annul`, request, {
        headers: { 'Idempotency-Key': this.idempotency.keyFor(operation) },
      })
      .pipe(tap(() => this.idempotency.settle(operation)));
  }

  cancelInvoice(invoiceId: string, request: { reason: string; reasonCode?: string }, consent: Consent<'void_invoice'>): Observable<Invoice> {
    const operation = `invoice:cancel:${invoiceId}:${JSON.stringify(request)}`;
    return this.http
      .post<Invoice>(`${this.apiUrl}/${invoiceId}/cancel`, request, {
        headers: { 'Idempotency-Key': this.idempotency.keyFor(operation) },
      })
      .pipe(tap(() => this.idempotency.settle(operation)));
  }

  downloadInvoicePdf(id: string): Observable<Blob> {
    return this.http.get(`${this.apiUrl}/${id}/pdf`, { responseType: 'blob' });
  }

  /** The fiscal representation as HTML, for printing the document rather than the application. */
  printableHtml(id: string): Observable<string> {
    return this.http.get(`${this.apiUrl}/${id}/print`, { responseType: 'text' });
  }

  /** E-mail the document to the customer (or `to`), with its PDF attached. */
  sendInvoice(id: string, body: { to?: string; message?: string }, consent: Consent<'email_invoice'>): Observable<{ queued: boolean; to: string }> {
    return this.http.post<{ queued: boolean; to: string }>(`${this.apiUrl}/${id}/send`, body);
  }

  /** A covering note for the invoice e-mail, drafted in a tone; the person edits it before sending. */
  composeMessage(id: string, tone: MessageTone): Observable<{ message: string }> {
    return this.http.post<{ message: string }>(`${this.apiUrl}/${id}/compose-message`, { tone });
  }

  /** Readiness, currency, legal rates and issuable document types for this tenant's market. */
  context(): Observable<InvoicingContext> {
    return this.http.get<InvoicingContext>(`${this.apiUrl}/context`);
  }
}
