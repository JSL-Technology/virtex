import { EntityManager } from 'typeorm';

/**
 * Which comprobantes a company issues where its market has two kinds — in the Dominican Republic,
 * traditional NCF (serie B) and electronic e-CF (serie E). See
 * `OrganizationSettings.fiscalEmissionMode`; invoicing reads it through this contract.
 */
export const FISCAL_EMISSION_MODES = ['BOTH', 'ELECTRONIC', 'TRADITIONAL'] as const;
export type FiscalEmissionMode = (typeof FISCAL_EMISSION_MODES)[number];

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
