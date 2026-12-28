import type { BusinessEvent } from './business-events.contract';

export interface PurchaseOrderCreatedEvent extends BusinessEvent {
  purchaseOrderId: string;
  number: string;
  total: number;
  currencyCode: string;
  supplierId: string;
  supplierName: string | null;
}

export interface GoodsReceiptCreatedEvent extends BusinessEvent {
  receiptId: string;
  number: string;
  purchaseOrderId: string;
  purchaseOrderNumber: string;
  supplierId: string;
  supplierName: string | null;
  currencyCode: string;
}

/**
 * A supplier's bill. Stock does not hang on these: the goods enter and leave in the bill's own
 * transaction, through `GoodsReceiptPort` (AP-05).
 */
interface VendorBillEvent extends BusinessEvent {
  billId: string;
  /** The number the supplier gave it, or its fiscal one; null for a bill that carries neither. */
  billNumber: string | null;
  supplierId: string;
  supplierName: string;
  total: number;
  currencyCode: string;
}

export interface VendorBillPostedEvent extends VendorBillEvent {
  journalEntryId: string;
}

export interface VendorBillVoidedEvent extends VendorBillEvent {
  reason: string;
}
