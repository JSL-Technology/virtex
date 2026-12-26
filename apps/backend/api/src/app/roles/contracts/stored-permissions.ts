import type { ValueTransformer } from 'typeorm';
import { expandRetiredPermissions } from '@virtex/shared/util-auth';

/**
 * A role's permissions as the application holds them, from `roles.permissions` as it stores them.
 *
 * The column is comma-separated text (TypeORM `simple-array`), and it may hold a permission retired
 * by a split: the database stores `procurement:manage` for a role that holds all six that replace it
 * (1790140300000-SplitProcurementManage), the word the previous version checks. Every reader of the
 * column goes through here — the entity, and the queries that read roles without it — so none of
 * them sees a word the vocabulary no longer has.
 */
export function readStoredPermissions(stored: string | readonly string[] | null | undefined): string[] {
  const listed = typeof stored === 'string' || stored == null ? String(stored ?? '').split(',') : [...stored];
  return expandRetiredPermissions(listed.map((permission) => permission.trim()).filter(Boolean));
}

/**
 * The column as the role entity reads it. Written as given: the compact form is the database's to
 * keep, whoever writes — the application, a migration, the previous version.
 */
export const STORED_PERMISSIONS: ValueTransformer = {
  to: (permissions: string[] | null | undefined) => permissions,
  from: (stored: string[] | null | undefined) => (stored == null ? stored : readStoredPermissions(stored)),
};
