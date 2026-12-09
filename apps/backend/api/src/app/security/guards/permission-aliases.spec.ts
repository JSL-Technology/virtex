import { hasPermission } from '@virtex/shared/util-auth';
import { ALL_PERMISSIONS, PERMISSION_ALIASES, PERMISSIONS } from '@virtex/shared/types';

/**
 * ARQ-10: `procurement:manage` was one word for six resources, so a warehouse clerk who had to
 * receive goods could also create, approve-ready and send purchase orders. It is split by resource,
 * the migration rewrites stored roles, and the alias keeps a session issued before the cutover
 * working — but only for what the retired word already granted.
 */
describe('permission aliases (ARQ-10)', () => {
  it('a receipts-only role cannot manage purchase orders, requisitions or landed costs', () => {
    const clerk = [PERMISSIONS.GOODS_RECEIPTS_MANAGE, PERMISSIONS.PROCUREMENT_VIEW];
    expect(hasPermission(clerk, [PERMISSIONS.GOODS_RECEIPTS_MANAGE])).toBe(true);
    expect(hasPermission(clerk, [PERMISSIONS.PURCHASE_ORDERS_MANAGE])).toBe(false);
    expect(hasPermission(clerk, [PERMISSIONS.REQUISITIONS_MANAGE])).toBe(false);
    expect(hasPermission(clerk, [PERMISSIONS.LANDED_COSTS_MANAGE])).toBe(false);
  });

  it('a session holding the retired word keeps exactly what it granted', () => {
    const legacy = ['procurement:manage'];
    for (const granted of PERMISSION_ALIASES['procurement:manage']) {
      expect(hasPermission(legacy, [granted])).toBe(true);
    }
    // …and nothing more: not approval, not bills, not the view it never included.
    expect(hasPermission(legacy, [PERMISSIONS.PROCUREMENT_APPROVE])).toBe(false);
    expect(hasPermission(legacy, [PERMISSIONS.BILLS_CREATE])).toBe(false);
  });

  it('an alias never stands in for a platform permission', () => {
    expect(hasPermission(['procurement:manage'], ['platform:extensions:publish'])).toBe(false);
  });

  it('a name on Object.prototype is not mistaken for an alias', () => {
    expect(hasPermission(['toString', 'constructor'], [PERMISSIONS.PURCHASE_ORDERS_MANAGE])).toBe(false);
  });

  it('retired words are not part of the grantable vocabulary, and their targets are', () => {
    for (const [retired, grants] of Object.entries(PERMISSION_ALIASES)) {
      expect(ALL_PERMISSIONS).not.toContain(retired);
      for (const g of grants) expect(ALL_PERMISSIONS).toContain(g);
    }
  });

  it('the vocabulary has no duplicated value (two constants, one word)', () => {
    expect(new Set(ALL_PERMISSIONS).size).toBe(ALL_PERMISSIONS.length);
  });
});
