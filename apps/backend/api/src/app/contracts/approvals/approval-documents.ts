import { asDestination, type Destination, type DestinationType } from '@virtex/shared/types';

/**
 * What each kind of document an approval can be about IS, for whoever reads it before deciding and
 * for whoever is told the answer.
 *
 * The inbox and the bell had a table each, and they disagreed: the entry waiting for approval opened
 * from the bell and read «Page not found» from the inbox (audit V-34).
 */
const APPROVAL_DOCUMENTS: Readonly<Record<string, DestinationType>> = {
  VENDOR_BILL: 'vendor_bill',
  JOURNAL_ENTRY: 'journal_entry',
  PAYMENT_BATCH: 'payment_batch',
  PERIOD_REOPENING: 'accounting_period',
  AUDIT_ADJUSTMENT: 'audit_adjustment',
  PURCHASE_ORDER: 'purchase_order',
  PURCHASE_REQUISITION: 'purchase_requisition',
};

/** The document behind an approval request; null for a kind that has no screen of its own. */
export function approvalDocument(documentType: string, documentId: string): Destination | null {
  return asDestination(APPROVAL_DOCUMENTS[documentType], documentId);
}
