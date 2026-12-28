/**
 * Every permission in the product, one file per area.
 *
 * A permission is a word three layers have to agree on: the API guard that enforces it, the roles
 * screen that grants it, and the client that hides what a person may not do. It lives here, in the
 * library the API and its clients import, for the same reason an i18n key does.
 *
 * The web client wrote 138 of these words 509 times as plain text. All of them existed, but a
 * mistyped one compiled too, and its only effect was a button nobody ever saw (audit 2026-12-27,
 * FU-05). A field that carries a permission is now typed with `Permission`, or with
 * `RequiredPermission` where a platform right is also possible, so a word that is not here does
 * not compile.
 *
 * ## Adding a permission
 *
 * In the file of its area, in this folder. The catalogue the roles screen shows is derived from
 * these constants (`roles/permission-catalogue.ts` in the API), so a permission appears there by
 * being here.
 */
import { ACCOUNTING_PERMISSIONS } from './accounting.permissions';
import { AI_PERMISSIONS } from './ai.permissions';
import { CONFIG_PERMISSIONS } from './config.permissions';
import { FINANCE_PERMISSIONS } from './finance.permissions';
import { IAM_PERMISSIONS } from './iam.permissions';
import { INVENTORY_PERMISSIONS } from './inventory.permissions';
import { PAYROLL_PERMISSIONS } from './payroll.permissions';
import type { PlatformPermission } from './platform.permissions';
import { REPORTS_PERMISSIONS } from './reports.permissions';
import { SALES_PERMISSIONS } from './sales.permissions';

export * from './platform.permissions';

export const PERMISSIONS = {
  ...IAM_PERMISSIONS,
  ...ACCOUNTING_PERMISSIONS,
  ...FINANCE_PERMISSIONS,
  ...SALES_PERMISSIONS,
  ...INVENTORY_PERMISSIONS,
  ...PAYROLL_PERMISSIONS,
  ...REPORTS_PERMISSIONS,
  ...CONFIG_PERMISSIONS,
  ...AI_PERMISSIONS,
} as const;

/** A right inside one company, granted by a role of that company. */
export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export const ALL_PERMISSIONS: readonly Permission[] = Object.values(PERMISSIONS);

/** What a route, a menu entry or a button may require: a right in the company, or a platform one. */
export type RequiredPermission = Permission | PlatformPermission;
