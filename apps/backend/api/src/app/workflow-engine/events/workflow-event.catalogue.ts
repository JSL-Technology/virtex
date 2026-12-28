import type { DestinationType, WorkflowVariable, WorkflowVariableType } from '@virtex/shared/types';
import type { DomainEvent } from '../../common/events/domain-event';
import { BUSINESS_EVENTS, type BusinessEvent } from '../../contracts/business-events/business-events.contract';
import type { VendorBillPostedEvent, VendorBillVoidedEvent } from '../../contracts/business-events/purchasing.events';
import type { InvoiceEvent, QuoteEvent } from '../../contracts/business-events/sales.events';
import type { WorkflowSubject } from '../contracts/workflow-graph';

/** What an event contributes to a new instance: its context, what it is about, and who caused it. */
export interface WorkflowEventStart {
  context: Record<string, unknown>;
  subject: WorkflowSubject | null;
  actorUserId: string | null;
}

export interface WorkflowEventDefinition {
  key: string;
  /** The functional area, for grouping in the designer (`sales`, `purchasing`, …). */
  group: 'sales' | 'purchasing' | 'accounting' | 'approvals' | 'customers' | 'integration';
  /** The variables an instance started by this event receives — the designer offers them. */
  fields: WorkflowVariable[];
  /** The document the instance is about, when the event leaves it waiting for a decision a step can take. */
  subjectType?: string;
  start(payload: BusinessEvent): WorkflowEventStart;
}

/** Events an integration may fire through the API without a domain module behind them. */
export const CUSTOM_EVENT_PREFIX = 'custom.';
const CUSTOM_EVENT = /^custom\.[a-z0-9][a-z0-9_.-]{0,100}$/;

/** One variable: what the designer is told it is, and where its value comes from. */
interface Variable<P> extends Pick<WorkflowVariable, 'currencyVariable' | 'decisionAmount'> {
  type: Extract<WorkflowVariableType, 'string' | 'amount' | 'currency' | 'date'>;
  read: (payload: P) => string | number | null | undefined;
}
const text = <P>(read: (payload: P) => string | null | undefined): Variable<P> => ({ type: 'string', read });
const date = <P>(read: (payload: P) => string | null | undefined): Variable<P> => ({ type: 'date', read });
const currency = <P>(read: (payload: P) => string | null | undefined): Variable<P> => ({ type: 'currency', read });
/** Money, in the currency the event states beside it as `currencyCode`. */
const amount = <P>(read: (payload: P) => number | null | undefined): Variable<P> => ({ type: 'amount', read, currencyVariable: 'currencyCode' });
/** … and what the document comes to: the figure whoever decides something about it looks at. */
const documentAmount = <P>(read: (payload: P) => number | null | undefined): Variable<P> => ({ ...amount(read), decisionAmount: true });

/**
 * One event a process can be started from.
 *
 * The variables are written ONCE: the list the designer offers and the values the instance receives
 * come out of the same entry. They used to be two lists side by side, and `invoice.created` offered a
 * balance and a due date that no instance ever had (FU-05).
 *
 * Each is copied by name on purpose: only the business fields a process should reason about cross into
 * the instance's context, which anyone who can read the run can see.
 */
function startedBy<P extends BusinessEvent>(
  event: DomainEvent<P>,
  definition: {
    group: WorkflowEventDefinition['group'];
    variables: Readonly<Record<string, Variable<NoInfer<P>>>>;
    /** What the process is about: a document of the product, and how a person recognises it. */
    subject: { type: DestinationType; id: (payload: NoInfer<P>) => string; label?: (payload: NoInfer<P>) => string | null | undefined };
    /** The document waits for a decision, and a step of the process can take it. */
    awaitsDecision?: boolean;
    /** Whose process it is, when it is not whoever did it. */
    onBehalfOf?: (payload: NoInfer<P>) => string | null;
  },
): WorkflowEventDefinition {
  const { group, variables, subject, awaitsDecision, onBehalfOf } = definition;
  return {
    key: event.name,
    group,
    fields: Object.entries(variables).map(([name, { read: _read, ...variable }]) => ({ name, ...variable, label: `workflow_engine.event_field.${name}` })),
    ...(awaitsDecision && { subjectType: subject.type }),
    start: (announced) => {
      const payload = announced as P;
      const id = subject.id(payload);
      return {
        context: Object.fromEntries(Object.entries(variables).map(([name, { read }]) => [name, read(payload) ?? null])),
        subject: { type: subject.type, id, label: subject.label?.(payload) || id.slice(0, 8) },
        actorUserId: onBehalfOf ? onBehalfOf(payload) : payload.actorUserId,
      };
    },
  };
}

const INVOICE = {
  invoiceId: text((invoice: InvoiceEvent) => invoice.invoiceId),
  invoiceNumber: text((invoice: InvoiceEvent) => invoice.invoiceNumber),
  status: text((invoice: InvoiceEvent) => invoice.status),
  total: documentAmount((invoice: InvoiceEvent) => invoice.total),
  balance: amount((invoice: InvoiceEvent) => invoice.balance),
  currencyCode: currency((invoice: InvoiceEvent) => invoice.currencyCode),
  customerId: text((invoice: InvoiceEvent) => invoice.customerId),
  customerName: text((invoice: InvoiceEvent) => invoice.customerName),
  dueDate: date((invoice: InvoiceEvent) => invoice.dueDate),
};
const INVOICE_SUBJECT = { type: 'invoice', id: (invoice: InvoiceEvent) => invoice.invoiceId, label: (invoice: InvoiceEvent) => invoice.invoiceNumber } as const;

const QUOTE = {
  quoteId: text((quote: QuoteEvent) => quote.quoteId),
  quoteNumber: text((quote: QuoteEvent) => quote.quoteNumber),
  status: text((quote: QuoteEvent) => quote.status),
  total: documentAmount((quote: QuoteEvent) => quote.total),
  currencyCode: currency((quote: QuoteEvent) => quote.currencyCode),
  customerId: text((quote: QuoteEvent) => quote.customerId),
  customerName: text((quote: QuoteEvent) => quote.customerName),
};
const QUOTE_SUBJECT = { type: 'quote', id: (quote: QuoteEvent) => quote.quoteId, label: (quote: QuoteEvent) => quote.quoteNumber } as const;

type BillEvent = VendorBillPostedEvent | VendorBillVoidedEvent;
const BILL = {
  billId: text((bill: BillEvent) => bill.billId),
  billNumber: text((bill: BillEvent) => bill.billNumber),
  supplierId: text((bill: BillEvent) => bill.supplierId),
  supplierName: text((bill: BillEvent) => bill.supplierName),
  total: documentAmount((bill: BillEvent) => bill.total),
  currencyCode: currency((bill: BillEvent) => bill.currencyCode),
};
const BILL_SUBJECT = { type: 'vendor_bill', id: (bill: BillEvent) => bill.billId, label: (bill: BillEvent) => bill.billNumber } as const;

/** Every business event a process can be started from, with what it gives the process. */
export const WORKFLOW_EVENT_CATALOGUE: readonly WorkflowEventDefinition[] = [
  startedBy(BUSINESS_EVENTS.INVOICE_CREATED, { group: 'sales', subject: INVOICE_SUBJECT, variables: INVOICE }),
  startedBy(BUSINESS_EVENTS.INVOICE_ISSUED, { group: 'sales', subject: INVOICE_SUBJECT, variables: INVOICE }),
  startedBy(BUSINESS_EVENTS.INVOICE_VOIDED, {
    group: 'sales',
    subject: INVOICE_SUBJECT,
    variables: { ...INVOICE, reason: text((invoice) => invoice.reason) },
  }),
  startedBy(BUSINESS_EVENTS.CREDIT_NOTE_CREATED, {
    group: 'sales',
    subject: { type: 'credit_note', id: (note) => note.noteId, label: (note) => note.noteNumber },
    variables: {
      creditNoteId: text((note) => note.noteId),
      creditNoteNumber: text((note) => note.noteNumber),
      invoiceId: text((note) => note.invoiceId),
      invoiceNumber: text((note) => note.invoiceNumber),
      total: documentAmount((note) => note.total),
      currencyCode: currency((note) => note.currencyCode),
      customerId: text((note) => note.customerId),
      customerName: text((note) => note.customerName),
    },
  }),
  startedBy(BUSINESS_EVENTS.DEBIT_NOTE_CREATED, {
    group: 'sales',
    subject: { type: 'debit_note', id: (note) => note.noteId, label: (note) => note.noteNumber },
    variables: {
      debitNoteId: text((note) => note.noteId),
      debitNoteNumber: text((note) => note.noteNumber),
      invoiceId: text((note) => note.invoiceId),
      invoiceNumber: text((note) => note.invoiceNumber),
      total: documentAmount((note) => note.total),
      currencyCode: currency((note) => note.currencyCode),
      customerId: text((note) => note.customerId),
      customerName: text((note) => note.customerName),
    },
  }),
  startedBy(BUSINESS_EVENTS.QUOTE_CREATED, { group: 'sales', subject: QUOTE_SUBJECT, variables: QUOTE }),
  startedBy(BUSINESS_EVENTS.QUOTE_ACCEPTED, { group: 'sales', subject: QUOTE_SUBJECT, variables: QUOTE }),
  startedBy(BUSINESS_EVENTS.QUOTE_REJECTED, {
    group: 'sales',
    subject: QUOTE_SUBJECT,
    variables: { ...QUOTE, reason: text((quote) => quote.reason) },
  }),
  startedBy(BUSINESS_EVENTS.CUSTOMER_CREATED, {
    group: 'customers',
    subject: { type: 'customer', id: (customer) => customer.customerId, label: (customer) => customer.customerName },
    variables: {
      customerId: text((customer) => customer.customerId),
      customerName: text((customer) => customer.customerName),
      email: text((customer) => customer.email),
      country: text((customer) => customer.country),
    },
  }),
  startedBy(BUSINESS_EVENTS.CUSTOMER_PAYMENT_RECEIVED, {
    group: 'customers',
    subject: { type: 'customer_payment', id: (receipt) => receipt.paymentId, label: (receipt) => receipt.receiptNumber },
    variables: {
      paymentId: text((receipt) => receipt.paymentId),
      receiptNumber: text((receipt) => receipt.receiptNumber),
      total: documentAmount((receipt) => receipt.total),
      currencyCode: currency((receipt) => receipt.currencyCode),
      customerId: text((receipt) => receipt.customerId),
    },
  }),
  startedBy(BUSINESS_EVENTS.PURCHASE_ORDER_CREATED, {
    group: 'purchasing',
    awaitsDecision: true,
    subject: { type: 'purchase_order', id: (order) => order.purchaseOrderId, label: (order) => order.number },
    variables: {
      purchaseOrderId: text((order) => order.purchaseOrderId),
      number: text((order) => order.number),
      total: documentAmount((order) => order.total),
      currencyCode: currency((order) => order.currencyCode),
      supplierId: text((order) => order.supplierId),
      supplierName: text((order) => order.supplierName),
    },
  }),
  startedBy(BUSINESS_EVENTS.GOODS_RECEIPT_CREATED, {
    group: 'purchasing',
    subject: { type: 'goods_receipt', id: (receipt) => receipt.receiptId, label: (receipt) => receipt.number },
    variables: {
      receiptId: text((receipt) => receipt.receiptId),
      number: text((receipt) => receipt.number),
      purchaseOrderId: text((receipt) => receipt.purchaseOrderId),
      purchaseOrderNumber: text((receipt) => receipt.purchaseOrderNumber),
      supplierId: text((receipt) => receipt.supplierId),
      supplierName: text((receipt) => receipt.supplierName),
      currencyCode: currency((receipt) => receipt.currencyCode),
    },
  }),
  startedBy(BUSINESS_EVENTS.VENDOR_BILL_POSTED, {
    group: 'purchasing',
    subject: BILL_SUBJECT,
    variables: { ...BILL, journalEntryId: text((bill) => bill.journalEntryId) },
  }),
  startedBy(BUSINESS_EVENTS.VENDOR_BILL_VOIDED, {
    group: 'purchasing',
    subject: BILL_SUBJECT,
    variables: { ...BILL, reason: text((bill) => bill.reason) },
  }),
  startedBy(BUSINESS_EVENTS.JOURNAL_ENTRY_POSTED, {
    group: 'accounting',
    subject: { type: 'journal_entry', id: (entry) => entry.entryId },
    variables: { entryId: text((entry) => entry.entryId) },
  }),
  startedBy(BUSINESS_EVENTS.APPROVAL_REQUESTED, {
    group: 'approvals',
    awaitsDecision: true,
    subject: { type: 'approval_request', id: (request) => request.requestId, label: (request) => request.reference ?? request.documentType },
    // Of whoever asked, also when it is a second approver's turn: a step may leave them out of it.
    onBehalfOf: (request) => request.requestedByUserId,
    variables: {
      requestId: text((request) => request.requestId),
      documentType: text((request) => request.documentType),
      documentId: text((request) => request.documentId),
      amount: documentAmount((request) => request.amount),
      currencyCode: currency((request) => request.currencyCode),
      reference: text((request) => request.reference),
    },
  }),
  startedBy(BUSINESS_EVENTS.APPROVAL_DECIDED, {
    group: 'approvals',
    subject: { type: 'approval_request', id: (request) => request.requestId, label: (request) => request.reference ?? request.documentType },
    variables: {
      requestId: text((request) => request.requestId),
      documentType: text((request) => request.documentType),
      documentId: text((request) => request.documentId),
      decision: text((request) => request.decision),
      reason: text((request) => request.reason),
      reference: text((request) => request.reference),
    },
  }),
];

const BY_KEY = new Map(WORKFLOW_EVENT_CATALOGUE.map((definition) => [definition.key, definition]));

export function eventDefinition(key: string): WorkflowEventDefinition | undefined {
  return BY_KEY.get(key);
}

/** A catalogued business event, or a well-formed `custom.*` integration event. */
export function isKnownWorkflowEvent(key: string): boolean {
  return BY_KEY.has(key) || CUSTOM_EVENT.test(key);
}
