import type { PurchaseTaxPreviewRequest, PurchaseTaxResult } from '@virtex/shared/types';
import { BranchesService } from '../../../core/tenancy/branches.service';
import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../../environments/environment';

export type PurchaseRequisitionStatus =
  | 'DRAFT'
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'REJECTED'
  | 'CONVERTED_TO_PO';

export type PurchaseOrderStatus =
  | 'DRAFT'
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'SENT'
  | 'PARTIALLY_RECEIVED'
  | 'RECEIVED'
  | 'CLOSED'
  | 'CANCELLED';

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
  /** Changes whenever the requisition does; sent back with a decision on it (QA-003). */
  version: number;
  status: PurchaseRequisitionStatus;
  totalAmount: number;
  requiredDate: string | null;
  notes: string | null;
  requestedByUserId: string;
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
  unitOfMeasure?: string;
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
    ordered: number | null;
    receivedOnOrder: number | null;
    billedOnOrder: number | null;
  }>;
}

export type LandedCostMethod = 'VALUE' | 'QUANTITY' | 'WEIGHT' | 'VOLUME';

/** A kind of landed cost — freight, customs — with how it is prorated and the account it credits. */
export interface LandedCostType {
  id: string;
  name: string;
  allocationMethod: LandedCostMethod;
  glAccountId: string | null;
  isActive: boolean;
}

/** A landed cost applied to receipts (CMP-21). */
export interface LandedCostApplication {
  id: string;
  landedCostId: string;
  date: string;
  amount: string;
  allocationMethod: LandedCostMethod;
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
  lines: { lineId: string; quantity: number }[];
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
  /** Changes whenever the order does; sent back with a decision on it (QA-003). */
  version: number;
  supplierId: string;
  supplier?: { id: string; name: string } | null;
  orderDate: string;
  expectedDate: string | null;
  status: PurchaseOrderStatus;
  currencyCode: string;
  subtotal: number;
  taxTotal: number;
  total: number;
  requisitionId: string | null;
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

export type RfqStatus = 'DRAFT' | 'SENT' | 'AWARDED' | 'CANCELLED';

export interface RfqLine { id: string; productId: string | null; description: string; quantity: number; unitOfMeasure: string; sortOrder: number }

export interface SupplierQuote {
  id: string;
  supplierId: string;
  reference: string | null;
  receivedOn: string;
  validUntil: string;
  leadTimeDays: number | null;
  status: 'RECEIVED' | 'AWARDED' | 'DECLINED';
  subtotal: number;
  taxTotal: number;
  total: number;
  lines: Array<{ rfqLineId: string; unitPrice: number; taxRate: number }>;
}

export interface Rfq {
  id: string;
  number: string;
  title: string;
  status: RfqStatus;
  requisitionId: string | null;
  currencyCode: string;
  responseDueDate: string | null;
  notes: string | null;
  awardedOrderId: string | null;
  awardReason: string | null;
  cancellationReason: string | null;
  lines?: RfqLine[];
  suppliers?: Array<{ supplierId: string }>;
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

export type AgreementStatus = 'DRAFT' | 'ACTIVE' | 'CLOSED' | 'CANCELLED';

export interface PurchaseAgreement {
  id: string;
  number: string;
  title: string;
  supplierId: string;
  status: AgreementStatus;
  validFrom: string;
  validTo: string;
  currencyCode: string;
  maxAmount: number | null;
  closeReason: string | null;
  lines?: Array<{ id: string; description: string; unitPrice: number; taxRate: number; maxQuantity: number | null; unitOfMeasure: string }>;
  usage?: Array<{ agreementLineId: string; description: string; unitPrice: number; maxQuantity: number | null; usedQuantity: number; remainingQuantity: number | null }>;
  usedAmount?: number;
  remainingAmount?: number | null;
  releases?: Array<{ id: string; number: string; status: PurchaseOrderStatus; total: number; orderDate: string }>;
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

  submitRequisition(id: string): Observable<PurchaseRequisition> {
    return this.http.post<PurchaseRequisition>(`${this.requisitionsUrl}/${id}/submit`, {});
  }

  /** `expectedVersion`: the version on screen; the server refuses it if the requisition changed since (QA-003). */
  approveRequisition(id: string, expectedVersion?: number): Observable<PurchaseRequisition> {
    return this.http.post<PurchaseRequisition>(`${this.requisitionsUrl}/${id}/approve`, { expectedVersion });
  }

  rejectRequisition(id: string, reason: string, expectedVersion?: number): Observable<PurchaseRequisition> {
    return this.http.post<PurchaseRequisition>(`${this.requisitionsUrl}/${id}/reject`, { reason, expectedVersion });
  }

  reopenRequisition(id: string): Observable<PurchaseRequisition> {
    return this.http.post<PurchaseRequisition>(`${this.requisitionsUrl}/${id}/reopen`, {});
  }

  deleteRequisition(id: string): Observable<void> {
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

  /**
   * What an order being written comes to, priced by the server's tax engine (ARQ-05): each line
   * rounded to the order's currency, every rate checked against those in force on its date.
   */
  previewOrder(body: PurchaseTaxPreviewRequest): Observable<PurchaseTaxResult> {
    return this.http.post<PurchaseTaxResult>(`${this.ordersUrl}/preview`, body);
  }

  /** Turn an approved requisition into an order to one supplier. */
  orderFromRequisition(requisitionId: string, supplierId: string): Observable<PurchaseOrder> {
    return this.http.post<PurchaseOrder>(`${this.ordersUrl}/from-requisition/${requisitionId}`, {
      supplierId,
    });
  }

  submitOrder(id: string): Observable<PurchaseOrder> {
    return this.http.post<PurchaseOrder>(`${this.ordersUrl}/${id}/submit`, {});
  }

  /** `expectedVersion`: the version on screen; the server refuses it if the order changed since (QA-003). */
  approveOrder(id: string, expectedVersion?: number): Observable<PurchaseOrder> {
    return this.http.post<PurchaseOrder>(`${this.ordersUrl}/${id}/approve`, { expectedVersion });
  }

  /** Sends a pending order back to draft with the approver's reason. */
  rejectOrder(id: string, reason: string, expectedVersion?: number): Observable<PurchaseOrder> {
    return this.http.post<PurchaseOrder>(`${this.ordersUrl}/${id}/reject`, { reason, expectedVersion });
  }

  reopenOrder(id: string): Observable<PurchaseOrder> {
    return this.http.post<PurchaseOrder>(`${this.ordersUrl}/${id}/reopen`, {});
  }

  sendOrder(id: string): Observable<PurchaseOrder> {
    return this.http.post<PurchaseOrder>(`${this.ordersUrl}/${id}/send`, {});
  }

  receiveOrder(
    id: string,
    lines: { lineId: string; quantity: number }[],
    extra: { receivedAt?: string; notes?: string } = {},
  ): Observable<PurchaseOrder> {
    return this.http.post<PurchaseOrder>(`${this.ordersUrl}/${id}/receive`, { lines, ...extra });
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

  createLandedCostType(body: { name: string; allocationMethod: LandedCostMethod; glAccountId: string }): Observable<LandedCostType> {
    return this.http.post<LandedCostType>(`${environment.apiUrl}/wms/landed-costs`, body);
  }

  landedCosts(): Observable<LandedCostApplication[]> {
    return this.http.get<LandedCostApplication[]>(`${environment.apiUrl}/procurement/landed-costs`);
  }

  applyLandedCost(body: { landedCostId: string; receiptIds: string[]; amount: number; reference?: string; date?: string }): Observable<LandedCostApplication> {
    return this.http.post<LandedCostApplication>(`${environment.apiUrl}/procurement/landed-costs`, body);
  }

  voidLandedCost(id: string, reason: string): Observable<LandedCostApplication> {
    return this.http.post<LandedCostApplication>(`${environment.apiUrl}/procurement/landed-costs/${id}/void`, { reason });
  }

  receipt(id: string): Observable<GoodsReceipt> {
    return this.http.get<GoodsReceipt>(`${this.receiptsUrl}/${id}`);
  }

  /** Record a delivery against an order; answers with the receipt it became. */
  createReceipt(body: CreateGoodsReceipt): Observable<GoodsReceipt> {
    return this.http.post<GoodsReceipt>(this.receiptsUrl, body);
  }

  /** Undo a receipt not yet billed: the stock goes back out and the order is owed it again. */
  voidReceipt(id: string, reason: string, reversalDate?: string): Observable<GoodsReceipt> {
    return this.http.post<GoodsReceipt>(`${this.receiptsUrl}/${id}/void`, { reason, reversalDate });
  }

  /** Close the outstanding balance of a partly delivered order (CMP-15). */
  closeOrder(id: string, reason: string): Observable<PurchaseOrder> {
    return this.http.post<PurchaseOrder>(`${this.ordersUrl}/${id}/close`, { reason });
  }

  /** Send part of a receipt back to the supplier (CMP-15). */
  returnGoods(id: string, lines: Array<{ lineId: string; quantity: number }>, reason: string): Observable<unknown> {
    return this.http.post(`${this.receiptsUrl}/${id}/return`, { lines, reason });
  }

  cancelOrder(id: string, reason: string): Observable<PurchaseOrder> {
    return this.http.post<PurchaseOrder>(`${this.ordersUrl}/${id}/cancel`, { reason });
  }

  deleteOrder(id: string): Observable<void> {
    return this.http.delete<void>(`${this.ordersUrl}/${id}`);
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

  sendRfq(id: string): Observable<Rfq> {
    return this.http.post<Rfq>(`${environment.apiUrl}/procurement/rfqs/${id}/send`, {});
  }

  cancelRfq(id: string, reason: string): Observable<Rfq> {
    return this.http.post<Rfq>(`${environment.apiUrl}/procurement/rfqs/${id}/cancel`, { reason });
  }

  recordQuote(rfqId: string, body: { supplierId: string; reference?: string; validUntil: string; leadTimeDays?: number; lines: Array<{ rfqLineId: string; unitPrice: number; taxRate?: number }> }): Observable<SupplierQuote> {
    return this.http.post<SupplierQuote>(`${environment.apiUrl}/procurement/rfqs/${rfqId}/quotes`, body);
  }

  rfqComparison(id: string): Observable<RfqComparison> {
    return this.http.get<RfqComparison>(`${environment.apiUrl}/procurement/rfqs/${id}/comparison`);
  }

  awardQuote(rfqId: string, quoteId: string, reason?: string): Observable<PurchaseOrder> {
    return this.http.post<PurchaseOrder>(`${environment.apiUrl}/procurement/rfqs/${rfqId}/award`, { quoteId, ...(reason ? { reason } : {}) });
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

  activateAgreement(id: string): Observable<PurchaseAgreement> {
    return this.http.post<PurchaseAgreement>(`${environment.apiUrl}/procurement/agreements/${id}/activate`, {});
  }

  closeAgreement(id: string, reason: string): Observable<PurchaseAgreement> {
    return this.http.post<PurchaseAgreement>(`${environment.apiUrl}/procurement/agreements/${id}/close`, { reason });
  }

  releaseAgreement(id: string, lines: Array<{ agreementLineId: string; quantity: number }>): Observable<PurchaseOrder> {
    return this.http.post<PurchaseOrder>(`${environment.apiUrl}/procurement/agreements/${id}/release`, { lines });
  }
}
