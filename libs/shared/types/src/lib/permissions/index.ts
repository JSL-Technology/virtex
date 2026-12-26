/**
 * Every permission in the product, one file per bounded context (ARQ-10).
 *
 * A permission is a word three layers must agree on: the API guard that enforces it, the roles
 * screen that grants it, and the client that hides what a person may not do. It is a contract of
 * the front/back boundary, like an i18n key, so it lives in the contract library both sides
 * import, not in the API's platform module (which must know no domain) and not as string literals
 * copied into the client. Each context owns its file; adding a permission is an edit there.
 */
import { IAM_PERMISSIONS } from './iam.permissions';
import { ACCOUNTING_PERMISSIONS } from './accounting.permissions';
import { FINANCE_PERMISSIONS } from './finance.permissions';
import { SALES_PERMISSIONS } from './sales.permissions';
import { PURCHASING_PERMISSIONS } from './purchasing.permissions';
import { INVENTORY_PERMISSIONS } from './inventory.permissions';
import { PAYROLL_PERMISSIONS } from './payroll.permissions';
import { REPORTS_PERMISSIONS } from './reports.permissions';
import { CONFIG_PERMISSIONS } from './config.permissions';
import { AI_PERMISSIONS } from './ai.permissions';

export {
  PLATFORM_PERMISSION_PREFIX,
  PLATFORM_PERMISSIONS,
  ALL_PLATFORM_PERMISSIONS,
} from './platform.permissions';
import type { PlatformPermission } from './platform.permissions';
export type { PlatformPermission };

export {
  IAM_PERMISSIONS,
  ACCOUNTING_PERMISSIONS,
  FINANCE_PERMISSIONS,
  SALES_PERMISSIONS,
  PURCHASING_PERMISSIONS,
  INVENTORY_PERMISSIONS,
  PAYROLL_PERMISSIONS,
  REPORTS_PERMISSIONS,
  CONFIG_PERMISSIONS,
  AI_PERMISSIONS,
};

export const PERMISSIONS = {
  ...IAM_PERMISSIONS,
  ...ACCOUNTING_PERMISSIONS,
  ...FINANCE_PERMISSIONS,
  ...SALES_PERMISSIONS,
  ...PURCHASING_PERMISSIONS,
  ...INVENTORY_PERMISSIONS,
  ...PAYROLL_PERMISSIONS,
  ...REPORTS_PERMISSIONS,
  ...CONFIG_PERMISSIONS,
  ...AI_PERMISSIONS,
} as const;

export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export const ALL_PERMISSIONS: readonly Permission[] = Object.values(PERMISSIONS);

/**
 * What a route, a menu entry or a button may require: a tenant permission, a platform one, or
 * nothing beyond being signed in. The client types every permission field with it, so a word the
 * vocabulary does not contain is a compile error instead of a control that silently never shows.
 */
export type RequiredPermission = Permission | PlatformPermission;

/**
 * Permissions retired by a split, and what each still grants (ARQ-10).
 *
 * A role that holds every permission a retired word grants stores the word itself
 * (1790140300000-SplitProcurementManage keeps it so in the database): the previous version checks
 * only the word, and going back to it is how a bad release is undone. The application never sees
 * it — the role entity and every reader of stored roles expand it (`expandRetiredPermissions`), and
 * so does the matcher, for a session or token issued before the split. Nobody loses or gains access
 * on the day of the change. An alias is never offered on the roles screen and is not part of
 * `ALL_PERMISSIONS`.
 */
export const PERMISSION_ALIASES: Readonly<Record<string, readonly Permission[]>> = {
  'procurement:manage': [
    PURCHASING_PERMISSIONS.REQUISITIONS_MANAGE,
    PURCHASING_PERMISSIONS.PURCHASE_ORDERS_MANAGE,
    PURCHASING_PERMISSIONS.GOODS_RECEIPTS_MANAGE,
    PURCHASING_PERMISSIONS.RFQS_MANAGE,
    PURCHASING_PERMISSIONS.PURCHASE_AGREEMENTS_MANAGE,
    PURCHASING_PERMISSIONS.LANDED_COSTS_MANAGE,
  ],
};
