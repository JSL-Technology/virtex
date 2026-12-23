import 'reflect-metadata';
import { PERMISSIONS_KEY } from '../security/decorators/permissions.decorator';
import { PERMISSIONS } from '../shared/permissions';
import { PurchaseOrdersController } from './purchase-orders.controller';

/** Auditoría V-31: who takes a request back is who made it; who answers it is who approves. */
describe('PurchaseOrdersController', () => {
  const asks = (route: 'submit' | 'reopen' | 'approve' | 'reject') => Reflect.getMetadata(PERMISSIONS_KEY, PurchaseOrdersController.prototype[route]);

  it('lets whoever sends an order for approval withdraw it', () => {
    expect(asks('submit')).toEqual([PERMISSIONS.PROCUREMENT_MANAGE]);
    expect(asks('reopen')).toEqual(asks('submit'));
  });

  it('keeps the answer for whoever approves', () => {
    expect(asks('approve')).toEqual([PERMISSIONS.PROCUREMENT_APPROVE]);
    expect(asks('reject')).toEqual([PERMISSIONS.PROCUREMENT_APPROVE]);
  });
});
