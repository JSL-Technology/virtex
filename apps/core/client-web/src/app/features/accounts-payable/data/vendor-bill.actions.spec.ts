import type { VendorBillStatusValue } from '@virtex/shared/types';
import { offerOf, reasonOf } from '../../../../testing/document-actions';
import type { VendorBill } from '../../../core/services/accounts-payable';
import { VendorBillViewer, vendorBillActions } from './vendor-bill.actions';

const bill = (status: VendorBillStatusValue, over: Partial<VendorBill> = {}, viewer: VendorBillViewer = { userId: 'luis' }) =>
  vendorBillActions({ status, balance: 100, supplierFiscalNumber: 'E310000000001', matchHeldBy: null, ...over } as VendorBill, viewer, () => undefined);

describe('supplier invoice actions', () => {
  it.each<[VendorBillStatusValue, Partial<VendorBill>, string[]]>([
    ['DRAFT', {}, ['edit', 'submit', 'void']],
    ['PENDING_APPROVAL', {}, ['void']],
    ['ON_HOLD', {}, ['release-hold', 'void']],
    ['OPEN', {}, ['pay', 'debit-note', 'void']],
    ['PARTIALLY_PAID', { balance: 40 }, ['pay', 'debit-note']],
    ['PAID', { balance: 0 }, []],
    ['REJECTED', {}, ['void']],
    ['VOID', { balance: 0 }, []],
  ])('%s: %j → %j', (status, over, free) => {
    expect(offerOf(bill(status, over)).free.sort()).toEqual([...free].sort());
  });

  it('whoever sent it to match is not who lets it through, and is told so', () => {
    expect(reasonOf(bill('ON_HOLD', { matchHeldBy: 'luis' }), 'release-hold')).toEqual({
      key: 'accounts_payable.match_hold_release_requires_another_person',
    });
  });

  it('with a payment standing it is not voided: the document knows it even when the status does not say', () => {
    const reason = { key: 'accounts_payable.detail.void_needs_no_payments' };
    expect(reasonOf(bill('PARTIALLY_PAID'), 'void')).toEqual(reason);
    expect(reasonOf(bill('OPEN', {}, { userId: 'luis', hasPayments: true }), 'void')).toEqual(reason);
  });

  it('the supplier’s document is recorded once', () => {
    expect(offerOf(bill('OPEN', { supplierFiscalNumber: null })).free).toContain('record-supplier-document');
    expect(offerOf(bill('OPEN')).absent).toContain('record-supplier-document');
  });

  it('a document the company issues itself has no supplier’s to wait for', () => {
    expect(offerOf(bill('OPEN', { supplierFiscalNumber: null, selfIssuedDocumentType: 'E41' })).absent).toContain('record-supplier-document');
  });

  it('paying, approving and voiding are not in the hands of whoever only registers invoices', () => {
    const clerk = ['accounts_payable:view', 'accounts_payable:create', 'accounts_payable:edit'];
    expect(offerOf(bill('OPEN'), clerk).free).toEqual(['debit-note']);
  });
});
