import type { PurchaseOrderStatusValue, PurchaseRequisitionStatusValue } from '@virtex/shared/types';
import { offerOf, reasonOf } from '../../../../testing/document-actions';
import type { PurchaseOrder } from '../../../core/api/purchasing.service';
import { purchaseOrderActions } from './purchase-order.actions';
import { purchaseRequisitionActions } from './purchase-requisition.actions';

const line = (quantity: number, billedQuantity: number) => ({ quantity, billedQuantity }) as unknown as PurchaseOrder['lines'][number];
const order = (status: PurchaseOrderStatusValue, over: Partial<PurchaseOrder> = {}) =>
  purchaseOrderActions({ status, lines: [line(10, 0)], approvalBlockedKey: null, ...over } as PurchaseOrder, () => undefined);
const requisition = (status: PurchaseRequisitionStatusValue, approvalBlockedKey: string | null = null) =>
  purchaseRequisitionActions({ status, approvalBlockedKey }, () => undefined);

/** What can be done with a purchase order in each status: the bar and the list read this one table. */
describe('purchase order actions', () => {
  it.each<[PurchaseOrderStatusValue, string[]]>([
    ['DRAFT', ['submit', 'cancel']],
    ['PENDING_APPROVAL', ['approve', 'withdraw', 'reject', 'cancel']],
    ['APPROVED', ['send', 'cancel']],
    ['SENT', ['receive', 'create-bill', 'close', 'cancel']],
    ['PARTIALLY_RECEIVED', ['receive', 'create-bill', 'close', 'cancel']],
    ['RECEIVED', ['create-bill']],
    ['CLOSED', []],
    ['CANCELLED', []],
  ])('%s: %j', (status, free) => {
    expect(offerOf(order(status)).free.sort()).toEqual([...free].sort());
  });

  it('whoever only reads purchases is offered nothing; whoever approves, only what an approver does', () => {
    expect(offerOf(order('PENDING_APPROVAL'), ['procurement:view'])).toMatchObject({ free: [], waiting: [] });
    expect(offerOf(order('PENDING_APPROVAL'), ['procurement:view', 'procurement:approve']).free).toEqual(['approve', 'reject', 'cancel']);
  });

  it('su autor la retira de la aprobación sin permiso para aprobar', () => {
    expect(offerOf(order('PENDING_APPROVAL'), ['procurement:view', 'procurement:manage']).free).toEqual(['withdraw']);
  });

  it('whoever asked for it sees «Aprobar» waiting, with the reason the server gave', () => {
    const own = order('PENDING_APPROVAL', { approvalBlockedKey: 'procurement.own_document_cannot_be_approved' });
    expect(offerOf(own).waiting).toContain('approve');
    expect(reasonOf(own, 'approve')).toEqual({ key: 'procurement.own_document_cannot_be_approved' });
  });

  it('billing waits when every line has its invoice, and is asked on opening when the row has no lines', () => {
    expect(reasonOf(order('RECEIVED', { lines: [line(10, 10)] }), 'create-bill')).toEqual({ key: 'purchasing.orders.form.nothing_to_bill' });
    expect(reasonOf(order('RECEIVED', { lines: undefined }), 'create-bill')).toBeNull();
  });
});

describe('requisition actions', () => {
  it.each<[PurchaseRequisitionStatusValue, string[]]>([
    ['DRAFT', ['submit']],
    ['PENDING_APPROVAL', ['approve', 'reopen', 'reject']],
    ['APPROVED', ['convert']],
    ['REJECTED', ['reopen']],
  ])('%s: %j', (status, free) => {
    expect(offerOf(requisition(status)).free.sort()).toEqual([...free].sort());
  });

  it('nobody approves their own, and rejecting it stays possible', () => {
    const own = requisition('PENDING_APPROVAL', 'procurement.own_document_cannot_be_approved');
    expect(offerOf(own).waiting).toContain('approve');
    expect(offerOf(own).free).toContain('reject');
  });
});
