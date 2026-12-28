import { BranchesService } from '../../../core/tenancy/branches.service';
import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import {
  Consent,
  LandedCostAllocationMethodValue,
  PurchaseAgreementStatusValue,
  PurchaseOrderStatusValue,
  PurchaseRequisitionStatusValue,
  PurchaseTaxRates,
  RfqStatusValue,
  SupplierQuoteStatusValue,
} from '@virtex/shared/types';
import { environment } from '../../../../environments/environment';
import type { DocumentLot, MovedLot } from '../../inventory/data/stock.service';

export interface PurchaseRequisitionLine {
  id?: string;
  productId?: string | null;
  description: string;
  quantity: number;
  estimatedUnitPrice: number;
  unitOfMeasure?: string;
}

export interface PurchaseRequisition {
  id: string;
  number: string;
  status: PurchaseRequisitionStatusValue;
  totalAmount: number;
  requiredDate: string | null;
  notes: string | null;
  requestedByUserId: string;
  /** Why the reader cannot approve it (their own request), as a translation key. Only on one document, not in the list. */
  approvalBlockedKey?: string | null;
  decidedByUserId: string | null;
  decidedAt: string | null;
  rejectionReason: string | null;
  purchaseOrderId: string | null;
  createdAt: string;
  lines: PurchaseRequisitionLine[];
}

export interface PurchaseOrderLine {
  id?: string;
  productId?: string | null;
  description: string;
  quantity: number;
  /** How much has arrived. Read-only: it moves through the receive endpoint. */
  receivedQuantity?: number;
  /** How much the supplier has invoiced. Read-only: it moves when a bill for the order is approved. */
  billedQuantity?: number;
  unitPrice: number;
  taxRate?: number;
  /** The unit `quantity` and `unitPrice` are in. Omitted on writing: the product's purchase unit. */
  unitOfMeasure?: string;
  /** Stock units in one unit of the line, frozen when it was written (INV-14). Read-only. */
  stockFactor?: number;
}

export type GoodsReceiptStatus = 'POSTED' | 'VOID';

export interface PurchaseOrderReceipt {
  id: string;
  /** `GR-2026-000042`. */
  number: string;
  status: GoodsReceiptStatus;
  receivedAt: string;
  receivedByUserId: string | null;
  warehouseId: string | null;
  journalEntryId: string | null;
  notes: string | null;
  lines: Array<{
    lineId: string;
    productId: string | null;
    description: string;
    quantity: number;
    unitCost: number;
    stocked: boolean;
  }>;
}

/** A goods receipt as the list shows it. */
export interface GoodsReceiptRow {
  id: string;
  number: string;
  receivedAt: string;
  status: GoodsReceiptStatus;
  orderId: string;
  orderNumber: string;
  supplierId: string;
  supplierName: string | null;
  warehouseId: string | null;
  branchId: string | null;
  journalEntryId: string | null;
  lineCount: number;
  /** In the books' currency, at the cost each line came in at. */
  value: number;
}

/** A goods receipt as its own page shows it: with how much of each line the order has billed. */
export interface GoodsReceipt {
  id: string;
  number: string;
  status: GoodsReceiptStatus;
  receivedAt: string;
  receivedByUserId: string | null;
  orderId: string;
  orderNumber: string;
  supplierId: string;
  supplierName: string | null;
  currencyCode: string;
  warehouseId: string | null;
  branchId: string | null;
  notes: string | null;
  journalEntryId: string | null;
  reversalJournalEntryId: string | null;
  voidReason: string | null;
  voidedAt: string | null;
  value: number;
  lines: Array<{
    lineId: string;
    productId: string | null;
    description: string;
    quantity: number;
    unitCost: number;
    value: number;
    stocked: boolean;
    returnedQuantity?: number;
    /** The lots or serial numbers it brought in, in stock units (V4). */
    lots?: MovedLot[];
    ordered: number | null;
    receivedOnOrder: number | null;
    billedOnOrder: number | null;
  }>;
}

/** A kind of landed cost — freight, customs — with how it is prorated and the account it credits. */
export interface LandedCostType {
  id: string;
  name: string;
  allocationMethod: LandedCostAllocationMethodValue;
  glAccountId: string | null;
  isActive: boolean;
}

/** A landed cost applied to receipts (CMP-21). */
export interface LandedCostApplication {
  id: string;
  landedCostId: string;
  date: string;
  amount: string;
  allocationMethod: LandedCostAllocationMethodValue;
  receiptIds: string[];
  reference: string | null;
  status: 'POSTED' | 'VOID';
  lines: Array<{ description: string; quantity: number; share: number; absorbed: number; toCostOfSales: number }>;
}

export interface GoodsReceiptQuery {
  supplierId?: string | null;
  orderId?: string | null;
  warehouseId?: string | null;
  branchId?: string | null;
  status?: GoodsReceiptStatus | null;
  from?: string | null;
  to?: string | null;
  page?: number;
  limit?: number;
}

export interface CreateGoodsReceipt {
  orderId: string;
  /** `lots`: for a product tracked by lot or serial, the lots that arrived, in the line's unit (V4). */
  lines: { lineId: string; quantity: number; lots?: DocumentLot[] }[];
  receivedAt?: string;
  warehouseId?: string;
  notes?: string;
}

/** The list endpoints for receipts page with `limit`; orders, older, with `pageSize`. */
export interface ReceiptsPage<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  pages: number;
}

export interface PurchaseOrder {
  id: string;
  number: string;
  supplierId: string;
  supplier?: { id: string; name: string } | null;
  orderDate: string;
  expectedDate: string | null;
  status: PurchaseOrderStatusValue;
  currencyCode: string;
  subtotal: number;
  taxTotal: number;
  total: number;
  requisitionId: string | null;
  /** Why the reader cannot approve it (their own order), as a translation key. Only on one document, not in the list. */
  approvalBlockedKey?: string | null;
  approvedAt: string | null;
  sentAt: string | null;
  cancellationReason: string | null;
  /** Why the last approver sent it back to draft; cleared when it is submitted again. */
  rejectionReason: string | null;
  notes: string | null;
  /** The ordering branch; null for a company without branches. */
  branchId?: string | null;
  lines: PurchaseOrderLine[];
}

/** The envelope the API's `toPage` helper returns. */
export interface Paged<T> {
  rows: T[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
}


// ── Requests for quotation and agreements (audit 2026-11-07, CMP-15) ─────────────────────────────

export interface RfqLine { id: string; productId: string | null; description: string; quantity: number; unitOfMeasure: string; sortOrder: number }

export interface SupplierQuote {
  id: string;
  supplierId: string;
  reference: string | null;
  receivedOn: string;
  validUntil: string;
  leadTimeDays: number | null;
  status: SupplierQuoteStatusValue;
  subtotal: number;
  taxTotal: number;
  total: number;
  lines: Array<{ rfqLineId: string; unitPrice: number; taxRate: number }>;
}

export interface Rfq {
  id: string;
  number: string;
  title: string;
  status: RfqStatusValue;
  requisitionId: string | null;
  currencyCode: string;
  responseDueDate: string | null;
  notes: string | null;
  awardedOrderId: string | null;
  awardReason: string | null;
  cancellationReason: string | null;
  lines?: RfqLine[];
  suppliers?: Array<{ supplierId: string; supplierName: string | null }>;
  quotes?: SupplierQuote[];
}

export interface QuoteStanding {
  quoteId: string;
  supplierId: string;
  supplierName: string | null;
  total: number;
  subtotal: number;
  validUntil: string;
  leadTimeDays: number | null;
  status: SupplierQuote['status'];
  complete: boolean;
  current: boolean;
  supplierActive: boolean;
  eligible: boolean;
  cheapest: boolean;
}

export interface RfqComparison {
  rfqId: string;
  currencyCode: string;
  asOf: string;
  quotes: QuoteStanding[];
  lines: Array<{ rfqLineId: string; description: string; quantity: number; offers: Array<{ quoteId: string; supplierId: string; unitPrice: number; amount: number; lowest: boolean }> }>;
}

export interface PurchaseAgreement {
  id: string;
  number: string;
  title: string;
  supplierId: string;
  supplierName: string | null;
  status: PurchaseAgreementStatusValue;
  validFrom: string;
  validTo: string;
  currencyCode: string;
  maxAmount: number | null;
  closeReason: string | null;
  lines?: Array<{ id: string; description: string; unitPrice: number; taxRate: number; maxQuantity: number | null; unitOfMeasure: string }>;
  usage?: Array<{ agreementLineId: string; description: string; unitPrice: number; maxQuantity: number | null; usedQuantity: number; remainingQuantity: number | null }>;
  usedAmount?: number;
  remainingAmount?: number | null;
  releases?: Array<{ id: string; number: string; status: PurchaseOrderStatusValue; total: number; orderDate: string }>;
}

/**
 * Purchasing: requisitions and orders.
 *
 * ## What this replaces
 *
 * Nothing — there was no service, because there was nothing to call. Both screens carried their
 * rows as literals in the browser bundle: `PO-2025-001 OfiSuministros SRL $1,250.00 Sent` and
 * `REQ-001 Ana Pérez IT $2,500.00 Pending Approval`, the same seven documents for every tenant of
 * the product, with no table behind them and no way to create an eighth.
 */
@Injectable({ providedIn: 'root' })
export class PurchasingService {
  private readonly http = inject(HttpClient);
  private readonly requisitionsUrl = `${environment.apiUrl}/procurement/requisitions`;
  private readonly ordersUrl = `${environment.apiUrl}/procurement/orders`;
  private readonly receiptsUrl = `${environment.apiUrl}/procurement/receipts`;

  // ── Requisitions ───────────────────────────────────────────────────────────

  listRequisitions(page = 1, pageSize = 50): Observable<Paged<PurchaseRequisition>> {
    return this.http.get<Paged<PurchaseRequisition>>(this.requisitionsUrl, {
      params: new HttpParams().set('page', page).set('pageSize', pageSize),
    });
  }

  getRequisition(id: string): Observable<PurchaseRequisition> {
    return this.http.get<PurchaseRequisition>(`${this.requisitionsUrl}/${id}`);
  }

  createRequisition(body: {
    requiredDate?: string;
    notes?: string;
    lines: PurchaseRequisitionLine[];
  }): Observable<PurchaseRequisition> {
    return this.http.post<PurchaseRequisition>(this.requisitionsUrl, body);
  }

  updateRequisition(
    id: string,
    body: { requiredDate?: string; notes?: string; lines?: PurchaseRequisitionLine[] },
  ): Observable<PurchaseRequisition> {
    return this.http.patch<PurchaseRequisition>(`${this.requisitionsUrl}/${id}`, body);
  }

  submitRequisition(id: string, consent: Consent<'submit_requisition'>): Observable<PurchaseRequisition> {
    return this.http.post<PurchaseRequisition>(`${this.requisitionsUrl}/${id}/submit`, {});
  }

  approveRequisition(id: string, consent: Consent<'approve_requisition'>): Observable<PurchaseRequisition> {
    return this.http.post<PurchaseRequisition>(`${this.requisitionsUrl}/${id}/approve`, {});
  }

  rejectRequisition(id: string, consent: Consent<'reject_requisition'>): Observable<PurchaseRequisition> {
    return this.http.post<PurchaseRequisition>(`${this.requisitionsUrl}/${id}/reject`, { reason: consent.reason });
  }

  reopenRequisition(id: string, consent: Consent<'reopen_requisition'>): Observable<PurchaseRequisition> {
    return this.http.post<PurchaseRequisition>(`${this.requisitionsUrl}/${id}/reopen`, {});
  }

  deleteRequisition(id: string, consent: Consent<'delete_requisition'>): Observable<void> {
    return this.http.delete<void>(`${this.requisitionsUrl}/${id}`);
  }

  // ── Orders ─────────────────────────────────────────────────────────────────

  listOrders(
    page = 1,
    pageSize = 50,
    branchId?: string | null,
    filters: { receivable?: boolean; supplierId?: string | null } = {},
  ): Observable<Paged<PurchaseOrder>> {
    let params = new HttpParams().set('page', page).set('pageSize', pageSize);
    if (filters.receivable) params = params.set('receivable', 'true');
    if (filters.supplierId) params = params.set('supplierId', filters.supplierId);
    return this.http.get<Paged<PurchaseOrder>>(this.ordersUrl, { params: BranchesService.params(branchId, params) });
  }

  getOrder(id: string): Observable<PurchaseOrder> {
    return this.http.get<PurchaseOrder>(`${this.ordersUrl}/${id}`);
  }

  createOrder(body: {
    supplierId: string;
    orderDate?: string;
    expectedDate?: string;
    currencyCode?: string;
    branchId?: string;
    notes?: string;
    lines: PurchaseOrderLine[];
  }): Observable<PurchaseOrder> {
    return this.http.post<PurchaseOrder>(this.ordersUrl, body);
  }

  updateOrder(
    id: string,
    body: {
      supplierId?: string;
      orderDate?: string;
      expectedDate?: string;
      currencyCode?: string;
      branchId?: string;
      notes?: string;
      lines?: PurchaseOrderLine[];
    },
  ): Observable<PurchaseOrder> {
    return this.http.patch<PurchaseOrder>(`${this.ordersUrl}/${id}`, body);
  }

  /** Turn an approved requisition into an order to one supplier. */
  orderFromRequisition(requisitionId: string, supplierId: string): Observable<PurchaseOrder> {
    return this.http.post<PurchaseOrder>(`${this.ordersUrl}/from-requisition/${requisitionId}`, {
      supplierId,
    });
  }

  submitOrder(id: string, consent: Consent<'submit_order'>): Observable<PurchaseOrder> {
    return this.http.post<PurchaseOrder>(`${this.ordersUrl}/${id}/submit`, {});
  }

  approveOrder(id: string, consent: Consent<'approve_order'>): Observable<PurchaseOrder> {
    return this.http.post<PurchaseOrder>(`${this.ordersUrl}/${id}/approve`, {});
  }

  /** Sends a pending order back to draft with the approver's reason. */
  rejectOrder(id: string, consent: Consent<'reject_order'>): Observable<PurchaseOrder> {
    return this.http.post<PurchaseOrder>(`${this.ordersUrl}/${id}/reject`, { reason: consent.reason });
  }

  reopenOrder(id: string, consent: Consent<'withdraw_order'>): Observable<PurchaseOrder> {
    return this.http.post<PurchaseOrder>(`${this.ordersUrl}/${id}/reopen`, {});
  }

  sendOrder(id: string, consent: Consent<'send_order'>): Observable<PurchaseOrder> {
    return this.http.post<PurchaseOrder>(`${this.ordersUrl}/${id}/send`, {});
  }

  /** The deliveries recorded against an order, newest first, each with the entry it posted. */
  orderReceipts(id: string): Observable<PurchaseOrderReceipt[]> {
    return this.http.get<PurchaseOrderReceipt[]>(`${this.ordersUrl}/${id}/receipts`);
  }

  // ── Goods receipts ─────────────────────────────────────────────────────────

  receipts(query: GoodsReceiptQuery = {}): Observable<ReceiptsPage<GoodsReceiptRow>> {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== '') params = params.set(key, String(value));
    }
    return this.http.get<ReceiptsPage<GoodsReceiptRow>>(this.receiptsUrl, { params });
  }

  // ── Landed costs (audit 2026-11-07, CMP-21) ───────────────────────────────

  landedCostTypes(): Observable<LandedCostType[]> {
    return this.http.get<LandedCostType[]>(`${environment.apiUrl}/wms/landed-costs`);
  }

  createLandedCostType(body: { name: string; allocationMethod: LandedCostAllocationMethodValue; glAccountId: string }): Observable<LandedCostType> {
    return this.http.post<LandedCostType>(`${environment.apiUrl}/wms/landed-costs`, body);
  }

  landedCosts(): Observable<LandedCostApplication[]> {
    return this.http.get<LandedCostApplication[]>(`${environment.apiUrl}/procurement/landed-costs`);
  }

  applyLandedCost(body: { landedCostId: string; receiptIds: string[]; amount: number; reference?: string; date?: string }): Observable<LandedCostApplication> {
    return this.http.post<LandedCostApplication>(`${environment.apiUrl}/procurement/landed-costs`, body);
  }

  voidLandedCost(id: string, consent: Consent<'void_landed_cost'>): Observable<LandedCostApplication> {
    return this.http.post<LandedCostApplication>(`${environment.apiUrl}/procurement/landed-costs/${id}/void`, { reason: consent.reason });
  }

  receipt(id: string): Observable<GoodsReceipt> {
    return this.http.get<GoodsReceipt>(`${this.receiptsUrl}/${id}`);
  }

  /** Record a delivery against an order; answers with the receipt it became. */
  createReceipt(body: CreateGoodsReceipt): Observable<GoodsReceipt> {
    return this.http.post<GoodsReceipt>(this.receiptsUrl, body);
  }

  /** Undo a receipt not yet billed: the stock goes back out and the order is owed it again. */
  voidReceipt(id: string, consent: Consent<'void_receipt'>, reversalDate?: string): Observable<GoodsReceipt> {
    return this.http.post<GoodsReceipt>(`${this.receiptsUrl}/${id}/void`, { reason: consent.reason, reversalDate });
  }

  /** Close the outstanding balance of a partly delivered order (CMP-15). */
  closeOrder(id: string, consent: Consent<'close_order'>): Observable<PurchaseOrder> {
    return this.http.post<PurchaseOrder>(`${this.ordersUrl}/${id}/close`, { reason: consent.reason });
  }

  /** Send part of a receipt back to the supplier (CMP-15). */
  returnGoods(id: string, lines: Array<{ lineId: string; quantity: number }>, consent: Consent<'return_receipt'>): Observable<unknown> {
    return this.http.post(`${this.receiptsUrl}/${id}/return`, { lines, reason: consent.reason });
  }

  cancelOrder(id: string, consent: Consent<'cancel_order'>): Observable<PurchaseOrder> {
    return this.http.post<PurchaseOrder>(`${this.ordersUrl}/${id}/cancel`, { reason: consent.reason });
  }

  deleteOrder(id: string, consent: Consent<'delete_order'>): Observable<void> {
    return this.http.delete<void>(`${this.ordersUrl}/${id}`);
  }

  /** The rates the lines of a purchase of that day, from that supplier, may carry. */
  taxRates({ date, supplierId }: { date: string; supplierId?: string }): Observable<PurchaseTaxRates> {
    return this.http.get<PurchaseTaxRates>(`${this.ordersUrl}/tax-rates`, { params: { date, ...(supplierId ? { supplierId } : {}) } });
  }

  // ── Requests for quotation (CMP-15) ──────────────────────────────────────────

  rfqs(): Observable<Rfq[]> {
    return this.http.get<Rfq[]>(`${environment.apiUrl}/procurement/rfqs`);
  }

  rfq(id: string): Observable<Rfq> {
    return this.http.get<Rfq>(`${environment.apiUrl}/procurement/rfqs/${id}`);
  }

  createRfq(body: { title: string; requisitionId?: string; responseDueDate?: string; notes?: string; supplierIds: string[]; lines?: Array<{ description: string; quantity: number }> }): Observable<Rfq> {
    return this.http.post<Rfq>(`${environment.apiUrl}/procurement/rfqs`, body);
  }

  sendRfq(id: string, consent: Consent<'send_rfq'>): Observable<Rfq> {
    return this.http.post<Rfq>(`${environment.apiUrl}/procurement/rfqs/${id}/send`, {});
  }

  cancelRfq(id: string, consent: Consent<'cancel_rfq'>): Observable<Rfq> {
    return this.http.post<Rfq>(`${environment.apiUrl}/procurement/rfqs/${id}/cancel`, { reason: consent.reason });
  }

  recordQuote(rfqId: string, body: { supplierId: string; reference?: string; validUntil: string; leadTimeDays?: number; lines: Array<{ rfqLineId: string; unitPrice: number; taxRate?: number }> }): Observable<SupplierQuote> {
    return this.http.post<SupplierQuote>(`${environment.apiUrl}/procurement/rfqs/${rfqId}/quotes`, body);
  }

  rfqComparison(id: string): Observable<RfqComparison> {
    return this.http.get<RfqComparison>(`${environment.apiUrl}/procurement/rfqs/${id}/comparison`);
  }

  awardQuote(rfqId: string, quoteId: string, consent: Consent<'award_rfq' | 'award_dearer_rfq'>): Observable<PurchaseOrder> {
    return this.http.post<PurchaseOrder>(`${environment.apiUrl}/procurement/rfqs/${rfqId}/award`, { quoteId, ...(consent.reason ? { reason: consent.reason } : {}) });
  }

  // ── Purchase agreements (CMP-15) ─────────────────────────────────────────────

  agreements(): Observable<PurchaseAgreement[]> {
    return this.http.get<PurchaseAgreement[]>(`${environment.apiUrl}/procurement/agreements`);
  }

  agreement(id: string): Observable<PurchaseAgreement> {
    return this.http.get<PurchaseAgreement>(`${environment.apiUrl}/procurement/agreements/${id}`);
  }

  createAgreement(body: { title: string; supplierId: string; validFrom: string; validTo: string; maxAmount?: number; lines: Array<{ description: string; unitPrice: number; taxRate?: number; maxQuantity?: number }> }): Observable<PurchaseAgreement> {
    return this.http.post<PurchaseAgreement>(`${environment.apiUrl}/procurement/agreements`, body);
  }

  activateAgreement(id: string, consent: Consent<'activate_agreement'>): Observable<PurchaseAgreement> {
    return this.http.post<PurchaseAgreement>(`${environment.apiUrl}/procurement/agreements/${id}/activate`, {});
  }

  closeAgreement(id: string, consent: Consent<'close_agreement'>): Observable<PurchaseAgreement> {
    return this.http.post<PurchaseAgreement>(`${environment.apiUrl}/procurement/agreements/${id}/close`, { reason: consent.reason });
  }

  releaseAgreement(id: string, lines: Array<{ agreementLineId: string; quantity: number }>): Observable<PurchaseOrder> {
    return this.http.post<PurchaseOrder>(`${environment.apiUrl}/procurement/agreements/${id}/release`, { lines });
  }
}
