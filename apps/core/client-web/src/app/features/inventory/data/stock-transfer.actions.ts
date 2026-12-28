import { Ban, CheckCircle } from 'lucide-angular';
import { MenuBlock, MenuItem, onlyInStatus } from '../../../shared/components/context-menu';
import type { StockTransfer } from './stock.service';

export type StockTransferAction = 'post' | 'cancel';

/**
 * What can be done with a transfer between warehouses. Read by the transfer's own bar and by its row in
 * the list; the permission is the API's (`stock.controller.ts`).
 */
export function stockTransferActions(
  transfer: Pick<StockTransfer, 'status'>,
  run: (action: StockTransferAction) => void,
): MenuItem[] {
  const permission = 'inventory:transfer';
  const draft = (): MenuBlock | null => onlyInStatus(transfer.status, ['DRAFT'], 'inventory.common.status.');
  return [
    { id: 'post', label: 'inventory.transfers.post', icon: CheckCircle, permission, primary: true, blocked: draft, run: () => run('post') },
    { id: 'cancel', label: 'inventory.transfers.cancel_document', icon: Ban, danger: true, permission, blocked: draft, run: () => run('cancel') },
  ];
}
