import { Ban, FileCheck, FileMinus, HandCoins, LockOpen, Pencil, Send } from 'lucide-angular';
import { MenuBlock, MenuItem, onlyInStatus } from '../../../shared/components/context-menu';
import type { VendorBill } from '../../../core/services/accounts-payable';
import { OWED_BILL_STATUSES, isOwedBill, VendorBillStatusValue } from '@virtex/shared/types';

export type VendorBillAction =
  | 'edit'
  | 'submit'
  | 'release-hold'
  | 'pay'
  | 'debit-note'
  | 'record-supplier-document'
  | 'void';

/** What the bill alone does not say: who is looking, and whether money already left for it. */
export interface VendorBillViewer {
  userId: string | null;
  /** Payments still standing. A list row does not know them; its status says as much as it can. */
  hasPayments?: boolean;
}

/**
 * What can be done with a supplier's invoice: who may, and in which status. Read by the invoice's own
 * bar and by its row in the list; the permissions are the API's (`accounts-payable.controller.ts`).
 */
export function vendorBillActions(
  bill: Pick<VendorBill, 'status' | 'balance' | 'supplierFiscalNumber' | 'selfIssuedDocumentType' | 'matchHeldBy'>,
  viewer: VendorBillViewer,
  run: (action: VendorBillAction) => void,
): MenuItem[] {
  const only = (...statuses: VendorBillStatusValue[]): MenuBlock | null =>
    onlyInStatus(bill.status, statuses, 'accounts_payable.status.');
  const owes = (): MenuBlock | null =>
    only(...OWED_BILL_STATUSES) ?? (isOwedBill(bill) ? null : { key: 'accounts_payable.detail.nothing_owed' });
  const paid = viewer.hasPayments ?? (bill.status === 'PAID' || bill.status === 'PARTIALLY_PAID');
  return [
    { id: 'edit', label: 'accounts_payable.detail.edit', icon: Pencil, permission: 'accounts_payable:edit', blocked: () => only('DRAFT'), run: () => run('edit') },
    { id: 'submit', label: 'accounts_payable.detail.submit_approval', icon: Send, permission: 'accounts_payable:approve', primary: true, blocked: () => only('DRAFT'), run: () => run('submit') },
    {
      id: 'release-hold',
      label: 'accounts_payable.detail.release_hold',
      icon: LockOpen,
      permission: 'accounts_payable:approve',
      primary: true,
      // Only a bill the match held has something to release: on any other the action means nothing.
      visible: () => bill.status === 'ON_HOLD',
      // Whoever sent it is not who lets it through (CMP-01).
      blocked: () =>
        bill.matchHeldBy && bill.matchHeldBy === viewer.userId
          ? { key: 'accounts_payable.match_hold_release_requires_another_person' }
          : null,
      run: () => run('release-hold'),
    },
    { id: 'pay', label: 'accounts_payable.detail.pay', icon: HandCoins, permission: 'accounts_payable:pay', primary: true, blocked: owes, run: () => run('pay') },
    { id: 'debit-note', label: 'accounts_payable.detail.debit_note', icon: FileMinus, occasional: true, permission: 'accounts_payable:create', blocked: owes, run: () => run('debit-note') },
    {
      id: 'record-supplier-document',
      label: 'accounts_payable.detail.record_document',
      icon: FileCheck,
      permission: 'accounts_payable:edit',
      // One the company issues itself is numbered when it is posted: there is no supplier's to wait for.
      visible: () => !bill.selfIssuedDocumentType && !bill.supplierFiscalNumber,
      blocked: () => only('PENDING_APPROVAL', 'ON_HOLD', 'OPEN', 'PARTIALLY_PAID', 'PAID'),
      run: () => run('record-supplier-document'),
    },
    {
      id: 'void',
      label: 'accounts_payable.detail.void',
      icon: Ban,
      danger: true,
      occasional: true,
      permission: 'accounts_payable:void',
      visible: () => bill.status !== 'VOID',
      blocked: () => (paid ? { key: 'accounts_payable.detail.void_needs_no_payments' } : null),
      run: () => run('void'),
    },
  ];
}
