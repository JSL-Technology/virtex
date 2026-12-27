import type { PlatformModule, SaasFeatureKey, RequiredPermission } from '@virtex/shared/types';
import { requiredPermissionsFor, type WindowPermission } from './module-manifest';

/** The key a route's data carries its requirement under (`buildModuleRoutes`, `permissionsGuard`). */
export const ACCESS_DATA = 'access';

/**
 * What opening a window takes:
 * - a permission, and whatever else its reading asks for (`ModuleRoute.alsoNeeds`);
 * - at least one of several, for a window that gathers several kinds of record (`ModuleRoute.anyOf`);
 * - the platform module it belongs to, which a product of the company must run on;
 * - for a step-up capability, the plan's feature.
 */
export interface AccessRequirement {
  permission: WindowPermission;
  alsoNeeds?: readonly RequiredPermission[];
  anyOf?: readonly RequiredPermission[];
  module?: PlatformModule | null;
  feature?: SaasFeatureKey | null;
}

/** The questions the access rule asks, answered by `AuthService` from the session. */
export interface AccessHolder {
  hasPermissions(permissions: readonly RequiredPermission[]): boolean;
  hasModule(module: PlatformModule): boolean;
  hasFeature(feature: SaasFeatureKey): boolean;
}

/** What stands between the person and a window: their role, no product of the company, or its plan. */
export type AccessDenial = 'permission' | 'product' | 'plan';

/**
 * Why a window cannot be opened, or null when it can.
 *
 * `permission` first: someone without the permission learns nothing about the company from being
 * refused. `product` means the person may do this and no product of the company runs on the
 * window's module: the company works under Retail and the window is payroll. `plan` means the
 * product is there and its plan does not include this. Each has its own remedy: a role, another
 * product, another plan.
 *
 * The one rule for every place that offers or opens a window: the module panel, the rail, the
 * reports hub, the overview, the tab registry and the router guard. They each asked the permission
 * alone, so the menu offered a company on the entry plan every AI screen, consolidation and the
 * manager's report, and each answered 403 when opened (IA-01, IA-02, TES-20). The tabs and the
 * guard then kept a copy of it, which every new kind of requirement had to remember: they call it.
 */
export function accessDenial(holder: AccessHolder, requirement: AccessRequirement): AccessDenial | null {
  const permissions = requiredPermissionsFor(requirement.permission, requirement.alsoNeeds);
  if (permissions.length && !holder.hasPermissions(permissions)) return 'permission';
  if (requirement.anyOf?.length && !requirement.anyOf.some((one) => holder.hasPermissions([one]))) return 'permission';
  if (requirement.module && !holder.hasModule(requirement.module)) return 'product';
  if (requirement.feature && !holder.hasFeature(requirement.feature)) return 'plan';
  return null;
}

/**
 * Whether a window can be opened: the permission held, a product of the company on its module and,
 * when it names one, the feature in the plan.
 */
export function canAccess(holder: AccessHolder, requirement: AccessRequirement): boolean {
  return accessDenial(holder, requirement) === null;
}
