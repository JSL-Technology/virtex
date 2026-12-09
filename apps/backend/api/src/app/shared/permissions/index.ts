/**
 * The permission vocabulary, re-exported where the API has always imported it from.
 *
 * It is defined in `@virtex/shared/types` (`lib/permissions/`), one file per bounded context
 * (ARQ-10): the client and the API read the same words, and this platform module no longer holds
 * any domain's vocabulary — it enforces whatever word a controller declares. Adding a permission is
 * an edit to its context's file there; the roles screen derives its catalogue from `ALL_PERMISSIONS`
 * (`roles/permission-catalogue.ts`).
 */
export { PERMISSIONS, ALL_PERMISSIONS, PERMISSION_ALIASES } from '@virtex/shared/types';
export type { Permission } from '@virtex/shared/types';
