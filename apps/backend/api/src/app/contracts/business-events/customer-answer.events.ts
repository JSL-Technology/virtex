import { domainEvent } from '../../common/events/domain-event';

/**
 * A customer told the company it does not accept a document issued to it: a formal dispute, signed
 * by the customer. Published by electronic invoicing once it is kept, so a listener finds it there.
 * The document stands until it is corrected with a credit note, which is somebody's to do (QA-16).
 */
export const CUSTOMER_REFUSED_DOCUMENT = domainEvent<CustomerRefusedDocumentEvent>('einvoicing.customer-refused-document');

export interface CustomerRefusedDocumentEvent {
  organizationId: string;
  documentNumber: string;
  customerTaxId: string;
  /** The customer's name as the refused document states it. */
  customerName: string | null;
  reason: string | null;
  /** The invoice the document was issued for; null when it was issued at a till. */
  invoiceId: string | null;
}
