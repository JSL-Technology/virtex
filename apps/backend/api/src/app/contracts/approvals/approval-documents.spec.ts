import { approvalDocument } from './approval-documents';

/** What an approval is about, for the inbox and for the bell alike (auditoría V-34). */
describe('approvalDocument', () => {
  const kinds = {
    VENDOR_BILL: 'vendor_bill',
    PAYMENT_BATCH: 'payment_batch',
    JOURNAL_ENTRY: 'journal_entry',
    PERIOD_REOPENING: 'accounting_period',
    AUDIT_ADJUSTMENT: 'audit_adjustment',
    PURCHASE_ORDER: 'purchase_order',
    PURCHASE_REQUISITION: 'purchase_requisition',
  };

  it.each(Object.entries(kinds))('%s opens the document itself', (documentType, type) => {
    expect(approvalDocument(documentType, 'doc-1')).toEqual({ type, id: 'doc-1' });
  });

  it('a kind nobody described opens nothing, instead of a page that does not exist', () => {
    expect(approvalDocument('SOMETHING_NEW', 'doc-1')).toBeNull();
    expect(approvalDocument('VENDOR_BILL', '')).toBeNull();
  });
});
