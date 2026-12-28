import { CheckCircle, RotateCcw, Send, ShoppingCart, XCircle } from 'lucide-angular';
import type { PurchaseRequisitionStatusValue } from '@virtex/shared/types';
import { MenuBlock, MenuItem, onlyInStatus } from '../../../shared/components/context-menu';
import type { PurchaseRequisition } from '../../../core/api/purchasing.service';

export type PurchaseRequisitionAction = 'submit' | 'approve' | 'convert' | 'reopen' | 'reject';

/**
 * What can be done with a requisition: who may, and in which status. Read by the requisition's own bar
 * and by its row in the list; the permissions are the API's (`procurement.controller.ts`).
 */
export function purchaseRequisitionActions(
  requisition: Pick<PurchaseRequisition, 'status' | 'approvalBlockedKey'>,
  run: (action: PurchaseRequisitionAction) => void,
): MenuItem[] {
  const only = (...statuses: PurchaseRequisitionStatusValue[]): MenuBlock | null =>
    onlyInStatus(requisition.status, statuses, 'purchasing.requisitions.status_label.');
  const own = (): MenuBlock | null =>
    requisition.approvalBlockedKey ? { key: requisition.approvalBlockedKey } : null;
  return [
    { id: 'submit', label: 'purchasing.requisitions.form.submit', icon: Send, permission: 'procurement:manage', primary: true, blocked: () => only('DRAFT'), run: () => run('submit') },
    { id: 'approve', label: 'purchasing.requisitions.form.approve', icon: CheckCircle, permission: 'procurement:approve', primary: true, blocked: () => only('PENDING_APPROVAL') ?? own(), run: () => run('approve') },
    { id: 'convert', label: 'purchasing.requisitions.form.convert_to_order', icon: ShoppingCart, permission: 'procurement:manage', primary: true, blocked: () => only('APPROVED'), run: () => run('convert') },
    { id: 'reopen', label: 'purchasing.requisitions.form.reopen', icon: RotateCcw, occasional: true, permission: 'procurement:manage', blocked: () => only('REJECTED', 'PENDING_APPROVAL'), run: () => run('reopen') },
    { id: 'reject', label: 'purchasing.requisitions.form.reject', icon: XCircle, danger: true, permission: 'procurement:approve', blocked: () => only('PENDING_APPROVAL'), run: () => run('reject') },
  ];
}
