import type { InvoiceStatus, QuoteStatus } from '@virtex/shared/types';
import type { BusinessEvent } from './business-events.contract';

/** An invoice, as whoever reacts to it needs it: enough to decide, and the identifier to read the rest. */
export interface InvoiceEvent extends BusinessEvent {
  invoiceId: string;
  invoiceNumber: string;
  status: InvoiceStatus;
  total: number;
  balance: number;
  currencyCode: string;
  customerId: string;
  customerName: string;
  /** `YYYY-MM-DD`. */
  dueDate: string | null;
}

/** An issued invoice stopped being worth anything: cancelled, refused by the authority, or credited in full. */
export interface InvoiceVoidedEvent extends InvoiceEvent {
  reason: string | null;
}

/** A credit or debit note was issued against an invoice. */
export interface InvoiceNoteEvent extends BusinessEvent {
  noteId: string;
  noteNumber: string;
  /** The invoice it modifies. */
  invoiceId: string;
  invoiceNumber: string;
  total: number;
  currencyCode: string;
  customerId: string;
  customerName: string;
}

export interface QuoteEvent extends BusinessEvent {
  quoteId: string;
  quoteNumber: string;
  status: QuoteStatus;
  total: number;
  currencyCode: string;
  customerId: string;
  customerName: string;
}

export interface QuoteRejectedEvent extends QuoteEvent {
  /** What the customer said: what sales needs next time. */
  reason: string;
}

export interface CustomerCreatedEvent extends BusinessEvent {
  customerId: string;
  customerName: string;
  email: string | null;
  /** ISO 3166-1. */
  country: string | null;
}

export interface CustomerPaymentReceivedEvent extends BusinessEvent {
  paymentId: string;
  receiptNumber: string | null;
  total: number;
  currencyCode: string;
  customerId: string;
}
