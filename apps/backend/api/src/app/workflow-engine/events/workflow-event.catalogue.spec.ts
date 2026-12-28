import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { InvoiceStatus, QuoteStatus, asDestination, composeKey } from '@virtex/shared/types';
import type { DomainEvent } from '../../common/events/domain-event';
import { BUSINESS_EVENTS } from '../../contracts/business-events/business-events.contract';
import type { InvoiceEvent, InvoiceNoteEvent, QuoteEvent } from '../../contracts/business-events/sales.events';
import { WORKFLOW_EVENT_CATALOGUE } from './workflow-event.catalogue';

const WORDS = Object.keys(JSON.parse(readFileSync(join(__dirname, '../../../../../../../libs/shared/locales/src/base/workflow_engine.json'), 'utf8')));

const ID = '7a5f3c0e-2b1d-4c8e-9f00-112233445566';
const SOMEBODY = { organizationId: 'org-1', actorUserId: 'user-1' };

const INVOICE: InvoiceEvent = {
  ...SOMEBODY,
  invoiceId: ID,
  invoiceNumber: 'FAC-1',
  status: InvoiceStatus.PENDING,
  total: 118,
  balance: 118,
  currencyCode: 'DOP',
  customerId: 'c-1',
  customerName: 'QA Cliente',
  dueDate: '2026-12-31',
};
const NOTE: InvoiceNoteEvent = {
  ...SOMEBODY,
  noteId: ID,
  noteNumber: 'NC-1',
  invoiceId: 'i-1',
  invoiceNumber: 'FAC-1',
  total: 118,
  currencyCode: 'DOP',
  customerId: 'c-1',
  customerName: 'QA Cliente',
};
const QUOTE: QuoteEvent = {
  ...SOMEBODY,
  quoteId: ID,
  quoteNumber: 'COT-1',
  status: QuoteStatus.ACCEPTED,
  total: 118,
  currencyCode: 'DOP',
  customerId: 'c-1',
  customerName: 'QA Cliente',
};
const BILL = { ...SOMEBODY, billId: ID, billNumber: 'B0100000001', supplierId: 's-1', supplierName: 'QA Proveedor', total: 118, currencyCode: 'DOP' };
const REQUEST = { ...SOMEBODY, requestId: ID, documentType: 'purchase_order', documentId: 'd-1', reference: 'OC-1', requestedByUserId: 'author' };

type Carried<E> = E extends DomainEvent<infer P> ? P : never;

/** One of each, complete: a new event does not compile here until it says what it carries. */
const ANNOUNCED: { [K in keyof typeof BUSINESS_EVENTS]: Carried<(typeof BUSINESS_EVENTS)[K]> } = {
  INVOICE_CREATED: INVOICE,
  INVOICE_ISSUED: INVOICE,
  INVOICE_VOIDED: { ...INVOICE, reason: 'Error' },
  CREDIT_NOTE_CREATED: NOTE,
  DEBIT_NOTE_CREATED: NOTE,
  QUOTE_CREATED: QUOTE,
  QUOTE_ACCEPTED: QUOTE,
  QUOTE_REJECTED: { ...QUOTE, reason: 'Precio' },
  CUSTOMER_CREATED: { ...SOMEBODY, customerId: ID, customerName: 'QA Cliente', email: 'qa@example.test', country: 'DO' },
  CUSTOMER_PAYMENT_RECEIVED: { ...SOMEBODY, paymentId: ID, receiptNumber: 'REC-1', total: 118, currencyCode: 'DOP', customerId: 'c-1' },
  PURCHASE_ORDER_CREATED: { ...SOMEBODY, purchaseOrderId: ID, number: 'OC-1', total: 118, currencyCode: 'DOP', supplierId: 's-1', supplierName: 'QA Proveedor' },
  GOODS_RECEIPT_CREATED: {
    ...SOMEBODY,
    receiptId: ID,
    number: 'RM-1',
    purchaseOrderId: 'o-1',
    purchaseOrderNumber: 'OC-1',
    supplierId: 's-1',
    supplierName: 'QA Proveedor',
    currencyCode: 'DOP',
  },
  VENDOR_BILL_POSTED: { ...BILL, journalEntryId: 'j-1' },
  VENDOR_BILL_VOIDED: { ...BILL, reason: 'Error' },
  JOURNAL_ENTRY_POSTED: { ...SOMEBODY, entryId: ID },
  APPROVAL_REQUESTED: { ...REQUEST, amount: 118, currencyCode: 'DOP' },
  APPROVAL_DECIDED: { ...REQUEST, decision: 'REJECTED', reason: 'Precio' },
};

const samples = Object.entries(ANNOUNCED).map(([key, payload]) => {
  const { name } = BUSINESS_EVENTS[key as keyof typeof BUSINESS_EVENTS];
  return [name, WORKFLOW_EVENT_CATALOGUE.find((definition) => definition.key === name), payload] as const;
});

describe('the events a process can be started from', () => {
  it.each(samples)('%s: whoever designs a process can choose it', (_name, definition) => {
    expect(definition).toBeDefined();
  });

  /**
   * What the designer offers and what the instance receives were two lists. `invoice.created` offered a
   * balance and a due date that no instance ever had, so a condition on them never held (FU-05).
   */
  it.each(samples)('%s: the process receives every variable the designer offers', (_name, definition, payload) => {
    const { context, actorUserId } = definition!.start(payload);
    expect(Object.keys(context).sort()).toEqual(definition!.fields.map((field) => field.name).sort());
    for (const { name, type } of definition!.fields) {
      expect([name, typeof context[name]]).toEqual([name, type === 'amount' ? 'number' : 'string']);
    }
    expect(actorUserId).not.toBeNull();
  });

  /** The approver of a bill was shown no amount, and the one of an invoice in dollars, pesos (SD-06). */
  it.each(samples)('%s: its money says in which currency it is, and one amount at most is what the document comes to', (_name, definition) => {
    const { fields } = definition!;
    const amounts = fields.filter((field) => field.type === 'amount');
    for (const { name, currencyVariable } of amounts) expect([name, fields.find((field) => field.name === currencyVariable)?.type]).toEqual([name, 'currency']);
    expect(amounts.filter((field) => field.decisionAmount)).toHaveLength(amounts.length ? 1 : 0);
  });

  it.each(samples)('%s: the designer has words for it and for each variable', (name, definition) => {
    expect(WORDS).toContain(composeKey('workflow_engine.event', name));
    for (const field of definition!.fields) expect(WORDS).toContain(composeKey('workflow_engine.event_field', field.name));
  });

  /**
   * The run of a process says what it is about, and the person opens it from their task. The entry's
   * address was written without its module and opened «Page not found» (auditoría V-34).
   */
  it.each(samples)('%s: is about something the client can open', (_name, definition, payload) => {
    const { subject } = definition!.start(payload);
    expect(asDestination(subject?.type, subject?.id)).toEqual({ type: subject?.type, id: ID });
    expect(subject?.label).toBeTruthy();
    expect(subject).not.toHaveProperty('route');
  });

  it('an approval starts the process of whoever asked for it, also at the turn of a second approver', () => {
    const [, definition] = samples.find(([name]) => name === BUSINESS_EVENTS.APPROVAL_REQUESTED.name)!;
    expect(definition!.start(ANNOUNCED.APPROVAL_REQUESTED).actorUserId).toBe('author');
  });
});
