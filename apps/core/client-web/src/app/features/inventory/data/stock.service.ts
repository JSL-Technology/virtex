import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../../environments/environment';

export type StockDocumentStatus = 'DRAFT' | 'POSTED' | 'CANCELLED';

export type StockMovementType =
  | 'OPENING'
  | 'PURCHASE_RECEIPT'
  | 'PURCHASE_RETURN'
  | 'SALE_DISPATCH'
  | 'SALE_RETURN'
  | 'ADJUSTMENT'
  | 'REVALUATION'
  | 'TRANSFER_OUT'
  | 'TRANSFER_IN'
  | 'PRODUCTION_ISSUE'
  | 'PRODUCTION_RECEIPT';

export const STOCK_MOVEMENT_TYPES: readonly StockMovementType[] = [
  'OPENING',
  'PURCHASE_RECEIPT',
  'PURCHASE_RETURN',
  'SALE_DISPATCH',
  'SALE_RETURN',
  'ADJUSTMENT',
  'REVALUATION',
  'TRANSFER_OUT',
  'TRANSFER_IN',
  'PRODUCTION_ISSUE',
  'PRODUCTION_RECEIPT',
];

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  pages: number;
}

export interface StockOnHandRow {
  productId: string;
  sku: string | null;
  name: string;
  warehouseId: string;
  warehouseName: string;
  quantityOnHand: number;
  /** Set aside for documents that will take it: accepted quotes, invoices not yet issued (INV-07). */
  quantityReserved: number;
  /** What another sale can still take: on hand less reserved, never below zero. */
  quantityAvailable: number;
  reorderLevel: number | null;
  unitCost: number;
  value: number;
}

export type StockReservationStatus = 'OPEN' | 'FULFILLED' | 'RELEASED' | 'TRANSFERRED';
export const STOCK_RESERVATION_STATUSES: readonly StockReservationStatus[] = ['OPEN', 'FULFILLED', 'RELEASED', 'TRANSFERRED'];

/** Goods set aside in a warehouse for one document, and what became of them. */
export interface StockReservationRow {
  id: string;
  productId: string;
  sku: string | null;
  productName: string;
  warehouseId: string;
  warehouseName: string;
  /** The document that holds it: `quote`, `invoice`. */
  sourceType: string;
  sourceId: string;
  reference: string;
  quantity: number;
  quantityOpen: number;
  quantityConsumed: number;
  quantityReleased: number;
  /** Passed on to the document this one became: the quote's goods, to its invoice. */
  quantityTransferred: number;
  status: StockReservationStatus;
  /** Why it closed: consumed, issued, transferred, discarded, rejected. */
  closeReason: string | null;
  createdAt: string;
  closedAt: string | null;
}

export interface StockReservationsQuery {
  /** OPEN by default; ALL for the history. */
  status?: StockReservationStatus | 'ALL' | null;
  productId?: string | null;
  warehouseId?: string | null;
  sourceType?: string | null;
  sourceId?: string | null;
  page?: number;
  limit?: number;
}

export interface StockMovementRow {
  id: string;
  date: string;
  productId: string;
  sku: string | null;
  productName: string;
  warehouseId: string;
  warehouseName: string;
  type: StockMovementType;
  reference: string;
  sourceType: string | null;
  sourceId: string | null;
  quantity: number;
  unitCost: number;
  value: number;
  balance: number;
}

export interface StockOnHandQuery {
  warehouseId?: string | null;
  productId?: string | null;
  search?: string;
  includeZero?: boolean;
  page?: number;
  limit?: number;
}

export interface StockMovementsQuery {
  productId?: string | null;
  warehouseId?: string | null;
  from?: string | null;
  to?: string | null;
  type?: StockMovementType | null;
  page?: number;
  limit?: number;
  sort?: StockMovementSort | null;
  direction?: 'asc' | 'desc' | null;
}

/** The kardex columns the server orders by; any order keeps each row's balance right. */
export type StockMovementSort = 'date' | 'product' | 'warehouse' | 'type' | 'reference' | 'quantity' | 'cost';

export interface InventoryAdjustmentLine {
  id?: string;
  productId: string;
  productName?: string;
  sku?: string | null;
  unitOfMeasure?: string | null;
  position?: number;
  countedQuantity: number | null;
  /** What the warehouse held when the count was taken. */
  expectedQuantity?: number | null;
  quantityChange: number;
  quantityBefore?: number | null;
  unitCost: number | null;
  newUnitCost: number | null;
  valueChange?: number | null;
  /** The value of the quantity moved, and of the revaluation, once posted. */
  quantityValue?: number | null;
  revaluationValue?: number | null;
  /** What the warehouse holds now; only on a draft. */
  onHand?: number | null;
  /** The product's average unit cost now; only on a draft. */
  currentUnitCost?: number | null;
}

/** Whether a date can carry an adjustment, and why not. */
export interface AdjustmentDateReadiness {
  period: { name: string; open: boolean } | null;
  problem: string | null;
  params: Record<string, unknown>;
}

export interface InventoryAdjustment {
  id: string;
  number: string;
  date: string;
  warehouseId: string;
  warehouseName: string | null;
  reason: string;
  notes: string | null;
  status: StockDocumentStatus;
  valueChange: number | null;
  journalEntryId: string | null;
  postedAt: string | null;
  createdAt?: string;
  createdByName?: string | null;
  postedByName?: string | null;
  cancelledAt?: string | null;
  cancelledByName?: string | null;
  reversesAdjustmentId?: string | null;
  reversesNumber?: string | null;
  reversedByAdjustmentId?: string | null;
  reversedByNumber?: string | null;
  readiness?: { date: AdjustmentDateReadiness; accountsConfigured: boolean } | null;
  lineCount?: number;
  lines?: InventoryAdjustmentLine[];
}

/** What to do when a count's balance moved between counting and posting. */
export type BalanceChangeDecision = 'apply_count' | 'keep_difference';

/** One line whose balance moved since the count (the body of a 409 on posting). */
export interface BalanceConflict {
  productId: string;
  productName: string;
  sku: string | null;
  counted: number;
  expected: number;
  current: number;
}

export interface SaveInventoryAdjustment {
  date: string;
  warehouseId: string;
  reason: string;
  notes?: string;
  lines: Array<{
    productId: string;
    countedQuantity?: number | null;
    expectedQuantity?: number | null;
    quantityChange?: number | null;
    unitCost?: number | null;
    newUnitCost?: number | null;
  }>;
}

export interface StockTransferLine {
  id?: string;
  productId: string;
  productName?: string;
  sku?: string | null;
  quantity: number;
  /** What the origin holds now; only on a draft. */
  available?: number | null;
}

export interface StockTransfer {
  id: string;
  number: string;
  date: string;
  fromWarehouseId: string;
  fromWarehouseName: string | null;
  toWarehouseId: string;
  toWarehouseName: string | null;
  notes: string | null;
  status: StockDocumentStatus;
  postedAt: string | null;
  lineCount?: number;
  lines?: StockTransferLine[];
}

export interface SaveStockTransfer {
  date: string;
  fromWarehouseId: string;
  toWarehouseId: string;
  notes?: string;
  lines: Array<{ productId: string; quantity: number }>;
}

function toParams(query: object): HttpParams {
  let params = new HttpParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params = params.set(key, String(value));
  }
  return params;
}

/**
 * Stock: what each warehouse holds, the kardex, and the adjustment and transfer documents.
 *
 * The quantity on hand is never written from here: it is the sum of the movements the server
 * records when a document is posted.
 */
@Injectable({ providedIn: 'root' })
export class StockService {
  private readonly http = inject(HttpClient);
  private readonly url = `${environment.apiUrl}/inventory`;

  onHand(query: StockOnHandQuery = {}): Observable<Paged<StockOnHandRow> & { totalValue: number }> {
    return this.http.get<Paged<StockOnHandRow> & { totalValue: number }>(`${this.url}/stock`, { params: toParams(query) });
  }

  /** Who holds what: the reservations per document, product and warehouse (INV-07). */
  reservations(query: StockReservationsQuery = {}): Observable<Paged<StockReservationRow>> {
    return this.http.get<Paged<StockReservationRow>>(`${this.url}/reservations`, { params: toParams(query) });
  }

  movements(query: StockMovementsQuery = {}): Observable<Paged<StockMovementRow> & { openingBalance: number | null }> {
    return this.http.get<Paged<StockMovementRow> & { openingBalance: number | null }>(`${this.url}/movements`, {
      params: toParams(query),
    });
  }

  adjustments(query: { status?: StockDocumentStatus; warehouseId?: string } = {}): Observable<InventoryAdjustment[]> {
    return this.http.get<InventoryAdjustment[]>(`${this.url}/adjustments`, { params: toParams(query) });
  }

  adjustment(id: string): Observable<InventoryAdjustment> {
    return this.http.get<InventoryAdjustment>(`${this.url}/adjustments/${id}`);
  }

  createAdjustment(body: SaveInventoryAdjustment): Observable<InventoryAdjustment> {
    return this.http.post<InventoryAdjustment>(`${this.url}/adjustments`, body);
  }

  updateAdjustment(id: string, body: SaveInventoryAdjustment): Observable<InventoryAdjustment> {
    return this.http.patch<InventoryAdjustment>(`${this.url}/adjustments/${id}`, body);
  }

  postAdjustment(id: string, onBalanceChange?: BalanceChangeDecision): Observable<InventoryAdjustment> {
    return this.http.post<InventoryAdjustment>(`${this.url}/adjustments/${id}/post`, onBalanceChange ? { onBalanceChange } : {});
  }

  reverseAdjustment(id: string, body: { reason: string; date?: string }): Observable<InventoryAdjustment> {
    return this.http.post<InventoryAdjustment>(`${this.url}/adjustments/${id}/reverse`, body);
  }

  adjustmentDateReadiness(date: string): Observable<AdjustmentDateReadiness> {
    return this.http.get<AdjustmentDateReadiness>(`${this.url}/adjustments/date-readiness`, { params: toParams({ date }) });
  }

  cancelAdjustment(id: string): Observable<InventoryAdjustment> {
    return this.http.post<InventoryAdjustment>(`${this.url}/adjustments/${id}/cancel`, {});
  }

  transfers(query: { status?: StockDocumentStatus; warehouseId?: string } = {}): Observable<StockTransfer[]> {
    return this.http.get<StockTransfer[]>(`${this.url}/transfers`, { params: toParams(query) });
  }

  transfer(id: string): Observable<StockTransfer> {
    return this.http.get<StockTransfer>(`${this.url}/transfers/${id}`);
  }

  createTransfer(body: SaveStockTransfer): Observable<StockTransfer> {
    return this.http.post<StockTransfer>(`${this.url}/transfers`, body);
  }

  updateTransfer(id: string, body: SaveStockTransfer): Observable<StockTransfer> {
    return this.http.patch<StockTransfer>(`${this.url}/transfers/${id}`, body);
  }

  postTransfer(id: string): Observable<StockTransfer> {
    return this.http.post<StockTransfer>(`${this.url}/transfers/${id}/post`, {});
  }

  cancelTransfer(id: string): Observable<StockTransfer> {
    return this.http.post<StockTransfer>(`${this.url}/transfers/${id}/cancel`, {});
  }
}
