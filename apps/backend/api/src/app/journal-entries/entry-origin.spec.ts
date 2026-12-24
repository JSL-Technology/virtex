import { describeEntryOrigin } from './entry-origin';

const ID = '11111111-1111-4111-8111-111111111111';
const origin = (entry: Partial<Parameters<typeof describeEntryOrigin>[0]>) =>
  describeEntryOrigin({ systemReason: null, sourceType: null, sourceId: null, reversesEntryId: null, ...entry });

describe('describeEntryOrigin', () => {
  it('locks the accounting of a document and links to it', () => {
    const invoice = origin({ systemReason: 'invoice-issued', sourceType: 'SALES_INVOICE', sourceId: ID });
    expect(invoice.locked).toBe(true);
    expect(invoice.document).toEqual({ type: 'SALES_INVOICE', id: ID, route: `/invoices/${ID}` });
  });

  it('keeps a manual entry editable', () => {
    expect(origin({})).toEqual({ locked: false, reason: null, document: null });
  });

  it('keeps editable what a person wrote and the product only posted', () => {
    for (const sourceType of ['JOURNAL_ENTRY_IMPORT', 'RECURRING_ENTRY', 'OPENING_BALANCES'] as const) {
      expect(origin({ systemReason: 'any', sourceType, sourceId: ID }).locked).toBe(false);
    }
  });

  it('locks a reversal, even that of a manual entry: correcting it would undo half a correction', () => {
    expect(origin({ systemReason: 'reversal', sourceType: 'JOURNAL_ENTRY', sourceId: ID, reversesEntryId: ID }).locked).toBe(true);
  });

  it('locks an entry of a process whose document an old record does not name', () => {
    const unknown = origin({ systemReason: 'fx-revaluation' });
    expect(unknown.locked).toBe(true);
    expect(unknown.document).toBeNull();
  });

  it('names a document that has no page of its own, without a link', () => {
    expect(origin({ systemReason: 'bank-transfer', sourceType: 'BANK_TRANSFER', sourceId: ID }).document).toEqual({
      type: 'BANK_TRANSFER',
      id: ID,
      route: null,
    });
  });
});
