import { hasPermission } from '@virtex/shared/util-auth';
import { ALL_PERMISSIONS, PERMISSIONS } from '@virtex/shared/types';
import { readStoredPermissions } from './stored-permissions';

/**
 * ARQ-10: `procurement:manage` was one word for six resources, so a warehouse clerk who had to
 * receive goods could also create, approve-ready and send purchase orders. It is split by resource,
 * and the word is retired (ProcurementManageRetired1790202800000): a role stores the six it holds,
 * and the word grants nothing to whatever still carries it.
 */
describe('stored permissions (ARQ-10)', () => {
  const SIX = [
    PERMISSIONS.REQUISITIONS_MANAGE,
    PERMISSIONS.PURCHASE_ORDERS_MANAGE,
    PERMISSIONS.GOODS_RECEIPTS_MANAGE,
    PERMISSIONS.RFQS_MANAGE,
    PERMISSIONS.PURCHASE_AGREEMENTS_MANAGE,
    PERMISSIONS.LANDED_COSTS_MANAGE,
  ];

  it('a receipts-only role cannot manage purchase orders, requisitions or landed costs', () => {
    const clerk = [PERMISSIONS.GOODS_RECEIPTS_MANAGE, PERMISSIONS.PROCUREMENT_VIEW];
    expect(hasPermission(clerk, [PERMISSIONS.GOODS_RECEIPTS_MANAGE])).toBe(true);
    expect(hasPermission(clerk, [PERMISSIONS.PURCHASE_ORDERS_MANAGE])).toBe(false);
    expect(hasPermission(clerk, [PERMISSIONS.REQUISITIONS_MANAGE])).toBe(false);
    expect(hasPermission(clerk, [PERMISSIONS.LANDED_COSTS_MANAGE])).toBe(false);
  });

  it('the retired word is not in the vocabulary and grants none of the six', () => {
    expect(ALL_PERMISSIONS).not.toContain('procurement:manage');
    for (const permission of SIX) {
      expect(ALL_PERMISSIONS).toContain(permission);
      expect(hasPermission(['procurement:manage'], [permission])).toBe(false);
    }
    // Nor reading a role that still stored it: what is read is what is stored, and it grants nothing.
    expect(readStoredPermissions('procurement:view,procurement:manage')).toEqual([PERMISSIONS.PROCUREMENT_VIEW, 'procurement:manage']);
    expect(hasPermission(readStoredPermissions('procurement:view,procurement:manage'), [PERMISSIONS.PURCHASE_ORDERS_MANAGE])).toBe(false);
  });

  it('a stored role reads as it was granted: each name once, in its place, blanks are nothing', () => {
    expect(readStoredPermissions(`procurement:view,${SIX.join(',')},bills:view`)).toEqual(['procurement:view', ...SIX, 'bills:view']);
    expect(readStoredPermissions(' goods_receipts:manage, ,procurement:view,goods_receipts:manage')).toEqual([
      PERMISSIONS.GOODS_RECEIPTS_MANAGE,
      PERMISSIONS.PROCUREMENT_VIEW,
    ]);
    expect(readStoredPermissions(null)).toEqual([]);
    expect(readStoredPermissions('')).toEqual([]);
    // What TypeORM's simple-array hands the entity.
    expect(readStoredPermissions(['purchase_orders:manage', ''])).toEqual([PERMISSIONS.PURCHASE_ORDERS_MANAGE]);
  });

  it('a platform permission is satisfied by itself only, never by a tenant wildcard', () => {
    expect(hasPermission(['*'], ['platform:extensions:publish'])).toBe(false);
    expect(hasPermission(['platform:extensions:publish'], ['platform:extensions:publish'])).toBe(true);
  });

  it('the vocabulary has no duplicated value (two constants, one word)', () => {
    expect(new Set(ALL_PERMISSIONS).size).toBe(ALL_PERMISSIONS.length);
  });
});
