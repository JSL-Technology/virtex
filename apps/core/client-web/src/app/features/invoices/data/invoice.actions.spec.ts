import { offerOf, reasonOf } from '../../../../testing/document-actions';
import type { Invoice, InvoiceStatus } from '../../../core/services/invoices';
import { invoiceActions } from './invoice.actions';

const invoice = (status: InvoiceStatus, over: Partial<Invoice> = {}, debitNotes = true) =>
  invoiceActions({ type: 'INVOICE', status, balance: 118, total: 118, creditedTotal: 0, consideration: 'ONEROUS', ...over } as Invoice, { debitNotes }, () => undefined);

const READ = ['print', 'email', 'pdf'];

describe('invoice actions', () => {
  it.each<[InvoiceStatus, Partial<Invoice>, string[]]>([
    ['Draft', {}, ['issue', 'edit-draft', 'copy-from', 'duplicate', 'delete-draft']],
    ['Pending', {}, ['collect', ...READ, 'duplicate', 'credit-note', 'debit-note', 'void']],
    ['Partially Paid', { balance: 18 }, ['collect', ...READ, 'duplicate', 'credit-note', 'debit-note', 'void']],
    ['Paid', { balance: 0 }, [...READ, 'duplicate', 'credit-note', 'debit-note', 'void']],
    ['Void', { balance: 0 }, ['print', 'pdf', 'duplicate']],
  ])('%s: %j → %j', (status, over, free) => {
    expect(offerOf(invoice(status, over)).free.sort()).toEqual([...free].sort());
  });

  it('before it is issued there is nothing to send, print or collect: it says to issue it first', () => {
    for (const id of ['print', 'email', 'pdf', 'collect', 'credit-note', 'debit-note'])
      expect([id, reasonOf(invoice('Draft'), id)]).toEqual([id, { key: 'invoices.detail.issue_first' }]);
  });

  it('what has been credited in full is not credited nor voided again', () => {
    const credited = invoice('Pending', { creditedTotal: 118 });
    expect(reasonOf(credited, 'credit-note')).toEqual({ key: 'invoices.detail.fully_credited' });
    expect(reasonOf(credited, 'void')).toEqual({ key: 'invoices.detail.fully_credited' });
  });

  it('nothing is added to what nobody owes, nor where the market has no debit notes', () => {
    expect(offerOf(invoice('Paid', { consideration: 'GRATUITOUS' })).absent).toContain('debit-note');
    expect(offerOf(invoice('Pending', {}, false)).absent).toContain('debit-note');
  });

  it('a credit note is read and sent; it is not collected, copied nor corrected', () => {
    expect(offerOf(invoice('Credit Note', { type: 'CREDIT_NOTE' })).free.sort()).toEqual([...READ].sort());
  });

  it('whoever only reads invoices reads, prints and sends them, and nothing else', () => {
    expect(offerOf(invoice('Pending'), ['invoices:view']).free.sort()).toEqual([...READ].sort());
  });
});
