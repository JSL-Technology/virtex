import type { EntityManager } from 'typeorm';
import { NotFoundError } from '../../i18n/localized.exception';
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

/**
 * The company's row, for a caller that is acting for it: a company that does not exist is an error
 * to report, never an absent company to carry on without.
 *
 * @throws NotFoundError when the company does not exist, or the caller may not see it.
 */
export async function existingCompanyOf(manager: EntityManager, organizationId: string): Promise<Readonly<Organization>> {
  const organization = await companyOf(manager, organizationId);
  if (!organization) throw new NotFoundError('organizations.organization_with_id_not_found', { id: organizationId });
  return organization;
}

/**
 * The company's market: ISO 3166-1 alpha-2, in capitals. Every company has one — a reference to the
 * fiscal catalogue (`FK_organizations_country`), whose codes are capitals — so there is no "not
 * stated" for a reader to handle.
 *
 * @throws NotFoundError when the company does not exist, or the caller may not see it.
 */
export async function companyCountryOf(manager: EntityManager, organizationId: string): Promise<string> {
  return (await existingCompanyOf(manager, organizationId)).country;
}
