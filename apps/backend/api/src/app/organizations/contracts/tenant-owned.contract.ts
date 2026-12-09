/**
 * `TenantOwned` and `TenantRef`, where the domains have always imported them from: the organizations
 * module's public surface. They are defined in `shared/tenancy/tenant-owned.ts`, because tenancy is
 * platform and a platform table is tenant-owned too (ARQ-01).
 */
export { TenantOwned, TENANT_ENTITY } from '../../shared/tenancy/tenant-owned';
export type { TenantRef } from '../../shared/tenancy/tenant-owned';
