import type { ValueTransformer } from 'typeorm';

/**
 * A role's permissions as the application holds them, from `roles.permissions` as it stores them.
 *
 * The column is comma-separated text (TypeORM `simple-array`). Every reader of the column goes
 * through here — the entity, and the queries that read roles without it — so they all read the same
 * list: each name once, in the order granted, and a blank between two commas is no permission.
 */
export function readStoredPermissions(stored: string | readonly string[] | null | undefined): string[] {
  const listed = typeof stored === 'string' || stored == null ? String(stored ?? '').split(',') : [...stored];
  return [...new Set(listed.map((permission) => permission.trim()).filter(Boolean))];
}

/** The column as the role entity reads it; written as given. */
export const STORED_PERMISSIONS: ValueTransformer = {
  to: (permissions: string[] | null | undefined) => permissions,
  from: (stored: string[] | null | undefined) => (stored == null ? stored : readStoredPermissions(stored)),
};
