import { EntityManager } from 'typeorm';
import type { FiscalEmissionMode } from '@virtex/shared/types';


/**
 * The company's emission mode as its settings state it, or null when the settings are not written —
 * a reader that must not guess one (the returns engine, deciding whether a filing is owed).
 */
export async function organizationEmissionMode(
  manager: EntityManager,
  organizationId: string,
): Promise<FiscalEmissionMode | null> {
  const [row]: Array<{ mode: FiscalEmissionMode | null }> = await manager.query(
    `SELECT "fiscal_emission_mode" AS "mode" FROM "organization_settings" WHERE "organization_id" = $1`,
    [organizationId],
  );
  return row?.mode ?? null;
}

/**
 * Whether the company takes the dispensations its authority grants from a filing (R-19): `APPLY`
 * keeps each market's rule (`MarketReturnFiling.dispensation`); `IGNORE` treats every filing as owed.
 * See `OrganizationSettings.returnDispensations`.
 */
export const RETURN_DISPENSATION_POLICIES = ['APPLY', 'IGNORE'] as const;
export type ReturnDispensationPolicy = (typeof RETURN_DISPENSATION_POLICIES)[number];

/** The company's policy, `APPLY` where its settings are not written: what the product always did. */
export async function organizationReturnDispensations(
  manager: EntityManager,
  organizationId: string,
): Promise<ReturnDispensationPolicy> {
  const [row]: Array<{ policy: ReturnDispensationPolicy | null }> = await manager.query(
    `SELECT "return_dispensations" AS "policy" FROM "organization_settings" WHERE "organization_id" = $1`,
    [organizationId],
  );
  return row?.policy === 'IGNORE' ? 'IGNORE' : 'APPLY';
}
