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
 * Permissions as the application holds them: each retired one replaced, where it stood, by what it
 * grants (`PERMISSION_ALIASES`), duplicates collapsed to their first place, the rest as they are.
 *
 * A role stores `procurement:manage` while it holds all six that replace it — the word the previous
 * version checks — and a session issued before the split carries it too. Whatever reads them reads
 * the six. Expansion only ever gives what the retired word already gave, and only tenant permissions.
 */
export function expandRetiredPermissions(permissions: readonly string[]): string[] {
  const expanded = permissions.flatMap((permission) =>
    Object.prototype.hasOwnProperty.call(PERMISSION_ALIASES, permission) ? [...PERMISSION_ALIASES[permission]] : [permission],
  );
  return [...new Set(expanded)];
}

/** The held permissions with what each retired one still grants: the word itself is kept. */
function withAliases(userPermissions: readonly string[]): readonly string[] {
  if (!userPermissions.some((p) => Object.prototype.hasOwnProperty.call(PERMISSION_ALIASES, p))) {
    return userPermissions;
  }
  return [...new Set([...userPermissions, ...expandRetiredPermissions(userPermissions)])];
}
