import { PLATFORM_PERMISSION_PREFIX } from '@virtex/shared/types';

/**
 * The platform tier's vocabulary — `PLATFORM_PERMISSIONS`, `PlatformPermission`,
 * `ALL_PLATFORM_PERMISSIONS` and why the tier exists — lives with every other permission in
 * `@virtex/shared/types` (ARQ-10): the browser names these rights too, and a name both sides use is
 * a contract, not a security-module detail. What stays here is how the API checks them.
 */
export { PLATFORM_PERMISSIONS, ALL_PLATFORM_PERMISSIONS } from '@virtex/shared/types';
export type { PlatformPermission } from '@virtex/shared/types';
import type { PlatformPermission } from '@virtex/shared/types';

/**
 * The namespace every platform permission lives in, so a new one cannot be missed by a check.
 * One definition, shared with the browser and with `hasPermission` (`@virtex/shared/util-auth`).
 */
export { PLATFORM_PERMISSION_PREFIX };

/** Whether a permission string belongs to the platform tier. */
export function isPlatformPermission(permission: string): boolean {
  return permission.startsWith(PLATFORM_PERMISSION_PREFIX);
}

/**
 * Whether a principal holds a platform permission.
 *
 * Exact match only. `hasPermission` is NOT used here on purpose: it resolves `'*'` and prefix
 * wildcards, and both would defeat the tier. A tenant administrator holding `'*'` must not reach a
 * platform right, and neither must a role that somehow acquired `platform:*`.
 */
export function hasPlatformPermission(
  userPermissions: readonly string[] | undefined | null,
  required: PlatformPermission,
): boolean {
  // permission-matcher-allow: the platform tier is exact by design (see above).
  return Boolean(userPermissions?.includes(required));
}
