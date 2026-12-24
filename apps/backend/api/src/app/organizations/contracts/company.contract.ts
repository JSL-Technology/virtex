import type { EntityManager } from 'typeorm';
import { onceInTransaction } from '../../shared/database/once-in-transaction';
import { OrganizationSettings } from '../entities/organization-settings.entity';
import { Organization } from '../entities/organization.entity';

/**
 * The company's row, to read and not to change. Everything a document asks of its company — country,
 * calendar, identity, address — comes from here, so that issuing one reads the row once.
 */
export function companyOf(manager: EntityManager, organizationId: string): Promise<Readonly<Organization> | null> {
  return onceInTransaction(manager, Organization, organizationId, () => manager.findOne(Organization, { where: { id: organizationId } }));
}

/** The company's settings, to read and not to change, once in a transaction as {@link companyOf}. */
export function companySettingsOf(manager: EntityManager, organizationId: string): Promise<Readonly<OrganizationSettings> | null> {
  return onceInTransaction(manager, OrganizationSettings, organizationId, () =>
    manager.findOne(OrganizationSettings, { where: { organizationId } }),
  );
}

/** ISO 3166-1 alpha-2, in capitals; null for a company that has not stated one. */
export async function companyCountryOf(manager: EntityManager, organizationId: string): Promise<string | null> {
  return (await companyOf(manager, organizationId))?.country?.toUpperCase() || null;
}
