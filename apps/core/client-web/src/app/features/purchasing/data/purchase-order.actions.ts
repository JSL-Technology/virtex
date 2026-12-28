import { Ban, CheckCircle, FileText, Mail, PackageCheck, PackageX, RotateCcw, Send, XCircle } from 'lucide-angular';
import type { PurchaseOrderStatusValue } from '@virtex/shared/types';
import { MenuBlock, MenuItem, onlyInStatus } from '../../../shared/components/context-menu';
import type { PurchaseOrder } from '../../../core/api/purchasing.service';
import { exceedsQuantity } from '@virtex/shared/money';

export type PurchaseOrderAction =
  | 'submit'
  | 'approve'
  | 'send'
  | 'receive'
  | 'create-bill'
  | 'close'
  | 'reject'
  | 'withdraw'
  | 'cancel';

/**
 * What can be done with a purchase order: who may, and in which status.
 *
 * The one declaration, read by the order's own bar and by its row in the list. The permissions are the
 * ones the API asks for (`purchase-orders.controller.ts`), and CI compares them (`verify:screen-permissions`).
 */
export function purchaseOrderActions(
  order: Pick<PurchaseOrder, 'status' | 'lines' | 'approvalBlockedKey'>,
  run: (action: PurchaseOrderAction) => void,
): MenuItem[] {
  const only = (...statuses: PurchaseOrderStatusValue[]): MenuBlock | null =>
    onlyInStatus(order.status, statuses, 'purchasing.orders.status_label.');
  return [
    { id: 'submit', label: 'purchasing.orders.form.submit', icon: Send, permission: 'procurement:manage', primary: true, blocked: () => only('DRAFT'), run: () => run('submit') },
    { id: 'approve', label: 'purchasing.orders.form.approve', icon: CheckCircle, permission: 'procurement:approve', primary: true, blocked: () => only('PENDING_APPROVAL') ?? ownRequest(order), run: () => run('approve') },
    { id: 'send', label: 'purchasing.orders.form.send', icon: Mail, permission: 'procurement:manage', primary: true, blocked: () => only('APPROVED'), run: () => run('send') },
    { id: 'receive', label: 'purchasing.orders.form.receive', icon: PackageCheck, permission: 'procurement:manage', primary: true, blocked: () => only('SENT', 'PARTIALLY_RECEIVED'), run: () => run('receive') },
    { id: 'create-bill', label: 'purchasing.orders.form.create_bill', icon: FileText, permission: 'accounts_payable:create', blocked: () => only('SENT', 'PARTIALLY_RECEIVED', 'RECEIVED') ?? nothingToBill(order), run: () => run('create-bill') },
    { id: 'close', label: 'purchasing.orders.form.close_order', icon: PackageX, occasional: true, permission: 'procurement:approve', blocked: () => only('SENT', 'PARTIALLY_RECEIVED'), run: () => run('close') },
    { id: 'withdraw', label: 'purchasing.orders.form.withdraw', icon: RotateCcw, occasional: true, permission: 'procurement:manage', blocked: () => only('PENDING_APPROVAL'), run: () => run('withdraw') },
    { id: 'reject', label: 'purchasing.orders.form.reject', icon: XCircle, danger: true, permission: 'procurement:approve', blocked: () => only('PENDING_APPROVAL'), run: () => run('reject') },
    { id: 'cancel', label: 'purchasing.orders.form.cancel_order', icon: Ban, danger: true, occasional: true, permission: 'procurement:approve', blocked: () => only('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT', 'PARTIALLY_RECEIVED'), run: () => run('cancel') },
  ];
}

/** Nobody approves what they asked for; the API says so with the order, before anybody presses. */
function ownRequest(order: Pick<PurchaseOrder, 'approvalBlockedKey'>): MenuBlock | null {
  return order.approvalBlockedKey ? { key: order.approvalBlockedKey } : null;
}

/** A line still waits for its supplier invoice. A list row carries no lines: it is asked on opening. */
function nothingToBill(order: Pick<PurchaseOrder, 'lines'>): MenuBlock | null {
  if (!order.lines?.length) return null;
  const pending = order.lines.some((line) => exceedsQuantity(Number(line.quantity), Number(line.billedQuantity ?? 0)));
  return pending ? null : { key: 'purchasing.orders.form.nothing_to_bill' };
}
