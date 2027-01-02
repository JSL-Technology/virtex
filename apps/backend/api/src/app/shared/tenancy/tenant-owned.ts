import { JoinColumn, ManyToOne } from 'typeorm';

/**
 * The tenant a row belongs to, as a constraint and not only a column.
 *
 * A tenant table whose `organization_id` nothing enforces survives its tenant: deleting the tenant
 * — offboarding, a privacy-erasure request — leaves the row behind, owned by nobody and visible to
 * no row-level-security policy, so it can never be found, exported or erased afterwards. Every
 * tenant table therefore declares the relation, and it always means the same thing:
 * `organization_id → organizations ON DELETE CASCADE`.
 *
 * Tenancy is platform: a platform table is tenant-owned too (idempotency keys, number series), and
 * platform may not import Identity (ARQ-01). So the relation names its target by entity name,
 * `'Organization'`, instead of importing the class. TypeORM resolves it at boot, and a misspelled or
 * renamed target fails the boot rather than a request; `tenant-deletion.spec.ts` fails for any
 * tenant table that does not cascade.
 *
 *     @TenantOwned('FK_payslips_organization')
 *     organization?: TenantRef;
 */
export function TenantOwned(constraintName: string): PropertyDecorator {
  const relation = ManyToOne(TENANT_ENTITY, { onDelete: 'CASCADE' });
  const join = JoinColumn({ name: 'organization_id', foreignKeyConstraintName: constraintName });
  return (target, propertyKey) => {
    join(target, propertyKey);
    relation(target, propertyKey);
  };
}

/** The entity a tenant is, by name: `organizations/entities/organization.entity.ts`. */
export const TENANT_ENTITY = 'Organization';

/** What a tenant-owned row can know about its tenant without importing identity's entity. */
export interface TenantRef {
  readonly id: string;
}
