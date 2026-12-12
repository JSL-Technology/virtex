import { EntityManager } from 'typeorm';
import { OrganizationSettings } from '../entities/organization-settings.entity';

/** The currency a company keeps its books in — what a report with no currency of its own is in. */
export async function organizationBaseCurrency(manager: EntityManager, organizationId: string): Promise<string> {
  return (await organizationBooksCurrency(manager, organizationId)) ?? 'USD';
}

/** The books' currency on file, or `null` when the company has no settings row yet. */
export async function organizationBooksCurrency(manager: EntityManager, organizationId: string): Promise<string | null> {
  const settings = await manager.findOne(OrganizationSettings, {
    where: { organizationId },
    select: { id: true, organizationId: true, baseCurrency: true },
  });
  return settings?.baseCurrency ?? null;
}

/**
 * The company's settings row, created with `baseCurrency` when it has none; a currency already on
 * file is kept (re-provisioning never moves the books' currency). Returns the currency in force.
 *
 * Organizations owns the row, so it is the one that writes it; the books provisioner asks for it
 * here instead of saving another module's entity (ARQ-03).
 */
export async function ensureOrganizationSettings(
  manager: EntityManager,
  organizationId: string,
  baseCurrency: string,
): Promise<string> {
  const existing = await organizationBooksCurrency(manager, organizationId);
  if (existing) return existing;
  await manager
    .createQueryBuilder()
    .insert()
    .into(OrganizationSettings)
    .values({ organizationId, baseCurrency })
    .orIgnore()
    .execute();
  return (await organizationBooksCurrency(manager, organizationId)) ?? baseCurrency;
}
