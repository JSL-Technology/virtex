import { DataSource } from 'typeorm';
import { hasPermission } from '@virtex/shared/util-auth';

export interface Recipient {
  id: string;
  language: string | null;
}

/**
 * Active, unsuspended members of a company who hold a permission there, optionally excluding one
 * person (whoever caused the notice). Roles are read as they are now, so a permission withdrawn a
 * minute ago is no longer notified.
 */
export async function membersWithPermission(
  dataSource: DataSource,
  organizationId: string,
  permission: string,
  excludeUserId: string | null = null,
): Promise<Recipient[]> {
  const rows: { id: string; language: string | null; permissions: string | null }[] = await dataSource.query(
    `SELECT u.id, u.preferred_language AS language, r.permissions
       FROM users u
       JOIN user_organizations m ON m.user_id = u.id AND m.organization_id = $1 AND m.suspended_at IS NULL
       JOIN user_roles ur ON ur.user_id = u.id
       JOIN roles r ON r.id = ur.role_id AND (r.organization_id = $1 OR r.organization_id IS NULL)
      WHERE u.status = 'ACTIVE' AND ($2::uuid IS NULL OR u.id <> $2::uuid)`,
    [organizationId, excludeUserId],
  );
  const byUser = new Map<string, { language: string | null; permissions: string[] }>();
  for (const row of rows) {
    const entry = byUser.get(row.id) ?? { language: row.language, permissions: [] };
    entry.permissions.push(...(row.permissions ?? '').split(',').map((p) => p.trim()).filter(Boolean));
    byUser.set(row.id, entry);
  }
  return [...byUser.entries()]
    .filter(([, entry]) => hasPermission(entry.permissions, [permission]))
    .map(([id, entry]) => ({ id, language: entry.language }));
}

/**
 * Active people who hold a right of the platform itself, optionally excluding one person.
 *
 * Only a role that belongs to no company grants one: a company's administrator can name their role
 * anything and put anything in it, and none of that reaches the platform. The right is matched as it
 * is written, never through a wildcard, which is how `PlatformPermissionsGuard` matches it.
 */
export async function platformOperatorsWith(dataSource: DataSource, permission: string, excludeUserId: string | null = null): Promise<Recipient[]> {
  return dataSource.query(
    `SELECT DISTINCT u.id, u.preferred_language AS language
       FROM users u
       JOIN user_roles ur ON ur.user_id = u.id
       JOIN roles r ON r.id = ur.role_id AND r.organization_id IS NULL
      WHERE u.status = 'ACTIVE' AND $1 = ANY (string_to_array(replace(r.permissions, ' ', ''), ','))
        AND ($2::uuid IS NULL OR u.id <> $2::uuid)`,
    [permission, excludeUserId],
  );
}
