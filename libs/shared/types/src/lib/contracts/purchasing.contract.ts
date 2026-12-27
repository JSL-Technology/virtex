/** What a requisition, an order and what follows from it can be. */

/** Where a requisition stands between its draft and the order it became. */
export enum PurchaseRequisitionStatus {
  DRAFT = 'DRAFT',
  PENDING_APPROVAL = 'PENDING_APPROVAL',
  APPROVED = 'APPROVED',
  REJECTED = 'REJECTED',
  CONVERTED_TO_PO = 'CONVERTED_TO_PO',
}
export type PurchaseRequisitionStatusValue = `${PurchaseRequisitionStatus}`;

/** Where a purchase order stands between its draft and the last goods received. */
export enum PurchaseOrderStatus {
  DRAFT = 'DRAFT',
  PENDING_APPROVAL = 'PENDING_APPROVAL',
  APPROVED = 'APPROVED',
  /** Sent to the supplier. From here on it is a commitment they have seen. */
  SENT = 'SENT',
  PARTIALLY_RECEIVED = 'PARTIALLY_RECEIVED',
  RECEIVED = 'RECEIVED',
  /**
   * Closed short (audit 2026-11-07, CMP-15): the outstanding balance will not be delivered. What
   * was received stays received and can still be billed; nothing more can be received.
   */
  CLOSED = 'CLOSED',
  CANCELLED = 'CANCELLED',
}
export type PurchaseOrderStatusValue = `${PurchaseOrderStatus}`;

/** Whether a goods receipt counts or was undone. */
export enum GoodsReceiptStatus {
  POSTED = 'POSTED',
  /** Undone: the stock went back out and the entry was reversed. The row and its number stay. */
  VOID = 'VOID',
}
export type GoodsReceiptStatusValue = `${GoodsReceiptStatus}`;

/** Whether an agreement with a supplier is being written, in force, or over. */
export enum PurchaseAgreementStatus {
  DRAFT = 'DRAFT',
  /** In force: orders can be released against it inside its validity. */
  ACTIVE = 'ACTIVE',
  /** Ended early, with a reason; what was released stays. */
  CLOSED = 'CLOSED',
  CANCELLED = 'CANCELLED',
}
export type PurchaseAgreementStatusValue = `${PurchaseAgreementStatus}`;

/** Where a request for quotations stands: with the suppliers, awarded, or called off. */
export enum RfqStatus {
  DRAFT = 'DRAFT',
  /** Sent to the invited suppliers; their quotations are recorded against it. */
  SENT = 'SENT',
  /** One quotation won, and became a purchase order. */
  AWARDED = 'AWARDED',
  CANCELLED = 'CANCELLED',
}
export type RfqStatusValue = `${RfqStatus}`;

/** What became of the offer a supplier sent. */
export enum SupplierQuoteStatus {
  RECEIVED = 'RECEIVED',
  AWARDED = 'AWARDED',
  /** Another quotation won. */
  DECLINED = 'DECLINED',
}
export type SupplierQuoteStatusValue = `${SupplierQuoteStatus}`;

/** By what measure of the goods an import's extra costs are spread over them. */
export enum LandedCostAllocationMethod {
  VALUE = 'VALUE',
  QUANTITY = 'QUANTITY',
  WEIGHT = 'WEIGHT',
  VOLUME = 'VOLUME',
}
export type LandedCostAllocationMethodValue = `${LandedCostAllocationMethod}`;

/** Whether a spread of extra costs counts or was undone. */
export enum LandedCostAllocationStatus {
  POSTED = 'POSTED',
  VOID = 'VOID',
}
