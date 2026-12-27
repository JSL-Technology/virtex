import { PLATFORM_PERMISSION_PREFIX, type PlatformPermission } from '@virtex/shared/types';

/** The words themselves live with every other permission; what the API asks about them, here. */
export { ALL_PLATFORM_PERMISSIONS, PLATFORM_PERMISSION_PREFIX, PLATFORM_PERMISSIONS, type PlatformPermission } from '@virtex/shared/types';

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
