import { asDestination } from '@virtex/shared/types';
import { WORKFLOW_EVENT_CATALOGUE } from './workflow-event.catalogue';

/** Every identifier a payload may carry, so each mapper finds its own. */
const ID = '7a5f3c0e-2b1d-4c8e-9f00-112233445566';
const PAYLOAD = {
  id: ID,
  invoiceId: ID,
  quoteId: ID,
  customerId: ID,
  paymentId: ID,
  purchaseOrderId: ID,
  receiptId: ID,
  billId: ID,
  entryId: ID,
  requestId: ID,
  creditNote: { id: ID },
  originalInvoice: { id: ID },
};

/**
 * The run of a process says what it is about, and the person opens it from their task. The entry's
 * address was written without its module and opened «Page not found» (auditoría V-34).
 */
describe('what a process started by an event is about', () => {
  it.each(WORKFLOW_EVENT_CATALOGUE.map((event) => [event.key, event] as const))('%s: something the client can open', (_key, event) => {
    const { subject } = event.map(PAYLOAD as never);
    expect(subject).not.toBeNull();
    expect(asDestination(subject?.type, subject?.id)).toEqual({ type: subject?.type, id: ID });
    expect(subject).not.toHaveProperty('route');
  });
});
