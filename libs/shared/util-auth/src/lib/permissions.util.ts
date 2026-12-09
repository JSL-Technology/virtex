import { PERMISSION_ALIASES, PLATFORM_PERMISSION_PREFIX } from '@virtex/shared/types';

/** Defined with the vocabulary; re-exported because every caller of the matcher needs it. */
export { PLATFORM_PERMISSION_PREFIX };

/**
 * Whether a set of held permissions satisfies every required one.
 *
 * `'*'` and prefix wildcards (`'sales:*'`) satisfy TENANT permissions only. A platform permission
 * is satisfied by itself and nothing else: a tenant administrator's `'*'` is total power over their
 * own tenant and no power at all over what every tenant shares. The API's platform guard already
 * compared exactly; this is the same rule in the one matcher the browser uses too, so a screen can
 * no longer offer a tenant administrator a platform action the server will refuse.
 */
export function hasPermission(
  userPermissions: string[] | undefined | null,
  requiredPermissions: string[]
): boolean {
  if (!userPermissions) {
    return false;
  }

  const held = withAliases(userPermissions);

  return requiredPermissions.every((req) => {
    if (req.startsWith(PLATFORM_PERMISSION_PREFIX)) {
      // Exact, against what was granted: an alias can never stand in for a platform right.
      return userPermissions.includes(req);
    }

    // Super-admin wildcard, within the tenant.
    if (held.includes('*')) {
      return true;
    }

    return held.some((userPerm) => {
      // Exact match
      if (userPerm === req) {
        return true;
      }
      // Wildcard match (e.g. 'sales:*' matches 'sales:create')
      if (userPerm.endsWith('*')) {
        const prefix = userPerm.slice(0, -1);
        return req.startsWith(prefix);
      }
      return false;
    });
  });
}

/**
 * The held permissions plus what each retired one still grants (ARQ-10).
 *
 * A permission split by resource (`procurement:manage` into requisitions, orders, receipts…) is
 * rewritten in every stored role by its migration; this covers what a migration cannot reach, a
 * session whose permissions were read before the cutover. Expansion only ever adds the permissions
 * the retired word already covered, and only tenant ones.
 */
function withAliases(userPermissions: readonly string[]): readonly string[] {
  const retired = userPermissions.filter((p) => Object.prototype.hasOwnProperty.call(PERMISSION_ALIASES, p));
  if (retired.length === 0) {
    return userPermissions;
  }
  return [...new Set([...userPermissions, ...retired.flatMap((p) => PERMISSION_ALIASES[p])])];
}
