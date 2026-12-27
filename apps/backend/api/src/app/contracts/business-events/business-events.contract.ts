import { domainEvent } from '../../common/events/domain-event';
import type { ApprovalDecidedEvent, ApprovalRequestedEvent } from './approval.events';
import type { GoodsReceiptCreatedEvent, PurchaseOrderCreatedEvent, VendorBillPostedEvent, VendorBillVoidedEvent } from './purchasing.events';
import type { CustomerCreatedEvent, CustomerPaymentReceivedEvent, InvoiceEvent, InvoiceNoteEvent, InvoiceVoidedEvent, QuoteEvent, QuoteRejectedEvent } from './sales.events';

/** The minimum every business event carries. */
export interface BusinessEvent {
  /** A listener runs outside the request that caused it, and has to know whose data it may read. */
  organizationId: string;
  /** Who did it; null when there is no person behind it. Whatever it starts, it starts on their behalf. */
  actorUserId: string | null;
}

/** An entry of the journal is in the books. */
export interface JournalEntryPostedEvent extends BusinessEvent {
  entryId: string;
}

/**
 * The business facts a process can be started from, each with what it says.
 *
 * A module that does something worth reacting to (a quote accepted, a customer registered) announces
 * one of these after its transaction has committed. Anyone may listen — the workflow engine starts
 * processes from every one of them (`WORKFLOW_EVENT_CATALOGUE`) — and nobody has to import the module
 * that announced it.
 */
export const BUSINESS_EVENTS = {
  INVOICE_CREATED: domainEvent<InvoiceEvent>('invoice.created'),
  INVOICE_ISSUED: domainEvent<InvoiceEvent>('invoice.issued'),
  INVOICE_VOIDED: domainEvent<InvoiceVoidedEvent>('invoice.voided'),
  CREDIT_NOTE_CREATED: domainEvent<InvoiceNoteEvent>('invoice.credit-note-created'),
  DEBIT_NOTE_CREATED: domainEvent<InvoiceNoteEvent>('invoice.debit-note-created'),
  QUOTE_CREATED: domainEvent<QuoteEvent>('quote.created'),
  QUOTE_ACCEPTED: domainEvent<QuoteEvent>('quote.accepted'),
  QUOTE_REJECTED: domainEvent<QuoteRejectedEvent>('quote.rejected'),
  CUSTOMER_CREATED: domainEvent<CustomerCreatedEvent>('customer.created'),
  CUSTOMER_PAYMENT_RECEIVED: domainEvent<CustomerPaymentReceivedEvent>('customer-payment.received'),
  PURCHASE_ORDER_CREATED: domainEvent<PurchaseOrderCreatedEvent>('purchase-order.created'),
  GOODS_RECEIPT_CREATED: domainEvent<GoodsReceiptCreatedEvent>('goods-receipt.created'),
  VENDOR_BILL_POSTED: domainEvent<VendorBillPostedEvent>('vendor.bill.posted'),
  VENDOR_BILL_VOIDED: domainEvent<VendorBillVoidedEvent>('vendor.bill.voided'),
  JOURNAL_ENTRY_POSTED: domainEvent<JournalEntryPostedEvent>('journal-entry.posted'),
  APPROVAL_REQUESTED: domainEvent<ApprovalRequestedEvent>('approval.requested'),
  APPROVAL_DECIDED: domainEvent<ApprovalDecidedEvent>('approval.decided'),
} as const;
