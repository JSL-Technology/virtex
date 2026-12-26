/**
 * Purchasing: suppliers, their bills, and the procurement documents (ARQ-10). These lived in the
 * sales file, so a role screen grouped «Proveedores» under Ventas and the vocabulary had no owner
 * in the context that uses it.
 */
export const PURCHASING_PERMISSIONS = {
  BILLS_VIEW: 'bills:view',
  BILLS_CREATE: 'bills:create',
  BILLS_EDIT: 'bills:edit',
  BILLS_APPROVE: 'bills:approve',

  SUPPLIERS_VIEW: 'suppliers:view',
  SUPPLIERS_CREATE: 'suppliers:create',
  SUPPLIERS_EDIT: 'suppliers:edit',
  SUPPLIERS_DELETE: 'suppliers:delete',

  /**
   * Procurement: purchase requisitions and the supplier-portal roster. These modules used to
   * expose no controller at all, then a controller with neither tenant scoping nor validation.
   * A dedicated permission is what lets a role grant "raise a requisition" without granting the
   * ledger.
   */
  PROCUREMENT_VIEW: 'procurement:view',

  /**
   * Who may write each purchasing document, one permission per resource (ARQ-10). They replace
   * `procurement:manage`, which let whoever received the goods also raise the order they were
   * received against: the segregation of duties a purchasing control rests on. The retired word
   * grants nothing (ProcurementManageRetired1790202800000 wrote every role that stored it as the six).
   */
  REQUISITIONS_MANAGE: 'requisitions:manage',
  PURCHASE_ORDERS_MANAGE: 'purchase_orders:manage',
  GOODS_RECEIPTS_MANAGE: 'goods_receipts:manage',
  RFQS_MANAGE: 'rfqs:manage',
  PURCHASE_AGREEMENTS_MANAGE: 'purchase_agreements:manage',
  LANDED_COSTS_MANAGE: 'landed_costs:manage',
  /**
   * Approving a requisition or an order, and committing the business to a supplier.
   *
   * Separate from the `*_MANAGE` permissions on purpose: raising a request and authorising the spend are
   * the two halves of the control, and a role that can do both is not a control at all.
   */
  PROCUREMENT_APPROVE: 'procurement:approve',
} as const;
