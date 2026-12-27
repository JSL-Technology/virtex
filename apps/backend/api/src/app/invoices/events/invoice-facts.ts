import type { BusinessEvent } from '../../contracts/business-events/business-events.contract';
import type { InvoiceEvent, InvoiceNoteEvent } from '../../contracts/business-events/sales.events';
import { currentActor } from '../../shared/tenancy/tenant-context';
import type { Invoice } from '../entities/invoice.entity';

/** Whose the document is, and who is doing this: the person of the request, unless the caller knows better. */
function by(invoice: Invoice, actorUserId?: string | null): BusinessEvent {
  return { organizationId: invoice.organizationId, actorUserId: actorUserId ?? currentActor()?.userId ?? null };
}

/** What is announced of an invoice: the business fields a process may reason about, never the row. */
export function invoiceFact(invoice: Invoice, actorUserId?: string | null): InvoiceEvent {
  return {
    ...by(invoice, actorUserId),
    invoiceId: invoice.id,
    invoiceNumber: invoice.invoiceNumber,
    status: invoice.status,
    total: Number(invoice.total ?? 0),
    balance: Number(invoice.balance ?? 0),
    currencyCode: invoice.currencyCode,
    customerId: invoice.customerId ?? invoice.customer.id,
    customerName: invoice.customerName,
    dueDate: invoice.dueDate ?? null,
  };
}

/** What is announced of a credit or debit note, with the invoice it modifies. */
export function noteFact(note: Invoice, original: Invoice, actorUserId?: string | null): InvoiceNoteEvent {
  return {
    ...by(note, actorUserId),
    noteId: note.id,
    noteNumber: note.invoiceNumber,
    invoiceId: original.id,
    invoiceNumber: original.invoiceNumber,
    total: Number(note.total ?? 0),
    currencyCode: note.currencyCode,
    customerId: original.customerId ?? original.customer.id,
    customerName: original.customerName,
  };
}
