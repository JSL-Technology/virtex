import { PLATFORM_PERMISSION_PREFIX, type RequiredPermission } from '@virtex/shared/types';

/** Defined with the vocabulary; re-exported because every caller of the matcher needs it. */
export { PLATFORM_PERMISSION_PREFIX };

/**
 * Whether a set of held permissions covers everything another set grants.
 *
 * For words that come from stored data — another role, another person, a key — which may be a
 * wildcard or a permission retired since. When the code names the permission, ask `hasPermission`.
 *
 * `'*'` and prefix wildcards (`'sales:*'`) satisfy TENANT permissions only. A platform permission
 * is satisfied by itself and nothing else: a tenant administrator's `'*'` is total power over their
 * own tenant and no power at all over what every tenant shares. The API's platform guard already
 * compared exactly; this is the same rule in the one matcher the browser uses too, so a screen can
 * no longer offer a tenant administrator a platform action the server will refuse.
 */
export function coversPermissions(held: readonly string[] | undefined | null, granted: readonly string[]): boolean {
  if (!held) return false;

  return granted.every((one) => {
    if (one.startsWith(PLATFORM_PERMISSION_PREFIX)) return held.includes(one);
    // The super-admin wildcard, within the tenant.
    if (held.includes('*')) return true;
    // Exact, or a prefix wildcard: 'sales:*' covers 'sales:create'.
    return held.some((word) => word === one || (word.endsWith('*') && one.startsWith(word.slice(0, -1))));
  });
}

/** Whether a person holds every permission the code asks for. A word that does not exist does not compile. */
export function hasPermission(held: readonly string[] | undefined | null, required: readonly RequiredPermission[]): boolean {
  return coversPermissions(held, required);
}
