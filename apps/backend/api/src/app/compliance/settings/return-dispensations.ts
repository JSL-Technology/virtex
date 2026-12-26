import type { EntityManager } from 'typeorm';

/**
 * Whether the company takes the dispensations its authority grants from a filing (R-19): `APPLY`
 * keeps each market's rule (`MarketReturnFiling.dispensation`); `IGNORE` treats every filing as owed.
 * See `ComplianceSettings.returnDispensations`.
 */
export const RETURN_DISPENSATION_POLICIES = ['APPLY', 'IGNORE'] as const;
export type ReturnDispensationPolicy = (typeof RETURN_DISPENSATION_POLICIES)[number];

/** The company's policy, `APPLY` where its settings are not written: what the product always did. */
export async function organizationReturnDispensations(
  manager: EntityManager,
  organizationId: string,
): Promise<ReturnDispensationPolicy> {
  const [row]: Array<{ policy: ReturnDispensationPolicy | null }> = await manager.query(
    `SELECT "return_dispensations" AS "policy" FROM "compliance_settings" WHERE "organization_id" = $1`,
    [organizationId],
  );
  return row?.policy === 'IGNORE' ? 'IGNORE' : 'APPLY';
}
