import { DataSource, EntityManager, EntityTarget, ObjectLiteral } from 'typeorm';
import { AccountDefaults } from '../../../chart-of-accounts/entities/account-defaults.entity';
import { SecurityPolicy } from '../../../auth/security-policy/security-policy.entity';
import { InvoicingSettings } from '../../../invoices/settings/invoicing-settings.entity';
import { ProcurementSettings } from '../../../procurement/settings/procurement-settings.entity';
import { FixedAssetSettings } from '../../../fixed-assets/settings/fixed-asset-settings.entity';
import { LedgerSettings } from '../../../accounting/settings/ledger-settings.entity';
import { BudgetSettings } from '../../../budgets/settings/budget-settings.entity';
import { CollectionsSettings } from '../../../collections/settings/collections-settings.entity';
import { OrganizationSettings } from '../../../organizations/entities/organization-settings.entity';
import { DomainSettingsRegistry } from '../../../contracts/settings/domain-settings.contract';
import { AccountDefaultsService } from '../../../chart-of-accounts/services/account-defaults.service';
import { LedgerSettingsService } from '../../../accounting/settings/ledger-settings.service';
import { FixedAssetSettingsService } from '../../../fixed-assets/settings/fixed-asset-settings.service';
import { ProcurementSettingsService } from '../../../procurement/settings/procurement-settings.service';
import { BudgetSettingsService } from '../../../budgets/settings/budget-settings.service';
import { CollectionsSettingsService } from '../../../collections/settings/collections-settings.service';
import { InvoicingSettingsService } from '../../../invoices/settings/invoicing-settings.service';
import { TenantUnitOfWork } from '../../../shared/tenancy/tenant-unit-of-work';

/**
 * The company's configuration for a test, written where each field lives (ARQ-03, ADR-0038).
 *
 * Since ARQ-03 a company's settings are spread over the general `organization_settings` and one
 * table per owning domain. A suite that sets up «a company with these accounts and this tolerance»
 * names the fields; this routes each to the entity that owns it, from TypeORM's own metadata — not
 * from a list kept by hand — and refuses a field no entity has, so a misspelt or retired field is
 * an error and not a silent no-op.
 */
const OWNERS: EntityTarget<ObjectLiteral>[] = [
  OrganizationSettings,
  AccountDefaults,
  LedgerSettings,
  FixedAssetSettings,
  ProcurementSettings,
  BudgetSettings,
  CollectionsSettings,
  InvoicingSettings,
  SecurityPolicy,
];

export type CompanySettingsFields = Partial<
  Omit<OrganizationSettings, 'organizationId' | 'id'> &
    Omit<AccountDefaults, 'organizationId' | 'updatedAt'> &
    Omit<LedgerSettings, 'organizationId' | 'updatedAt'> &
    Omit<FixedAssetSettings, 'organizationId' | 'updatedAt'> &
    Omit<ProcurementSettings, 'organizationId' | 'updatedAt'> &
    Omit<BudgetSettings, 'organizationId' | 'updatedAt'> &
    Omit<CollectionsSettings, 'organizationId' | 'updatedAt'> &
    Omit<InvoicingSettings, 'organizationId' | 'updatedAt'> &
    Omit<SecurityPolicy, 'organizationId' | 'updatedAt'>
>;

function route(manager: EntityManager, fields: Record<string, unknown>): Map<EntityTarget<ObjectLiteral>, Record<string, unknown>> {
  const byOwner = new Map<EntityTarget<ObjectLiteral>, Record<string, unknown>>();
  for (const [field, value] of Object.entries(fields)) {
    const owner = OWNERS.find((target) =>
      manager.connection.getMetadata(target).columns.some((c) => c.propertyName === field),
    );
    if (!owner) throw new Error(`No settings entity has a field "${field}"`);
    if (!byOwner.has(owner)) byOwner.set(owner, {});
    byOwner.get(owner)![field] = value;
  }
  return byOwner;
}

/**
 * Create or change the company's settings. `organization_settings` is always written (it is the
 * row every company has); each domain's row only when one of its fields is given.
 */
export async function setCompanySettings(
  target: DataSource | EntityManager,
  organizationId: string,
  fields: CompanySettingsFields,
): Promise<void> {
  const manager = target instanceof DataSource ? target.manager : target;
  const byOwner = route(manager, fields as Record<string, unknown>);
  if (!byOwner.has(OrganizationSettings)) byOwner.set(OrganizationSettings, {});
  for (const [owner, values] of byOwner) {
    // Loaded and saved, as the settings stores write: an UPDATE with its previous row, which is
    // what the audit subscriber records.
    const repository = manager.getRepository(owner);
    const existing = await repository.findOne({ where: { organizationId } });
    if (existing && !Object.keys(values).length) continue;
    await repository.save(Object.assign(existing ?? repository.create({ organizationId }), values));
  }
}

/**
 * The registry of every domain's settings, wired as the application wires it: each domain's own
 * provider registers its store. For a spec that builds the settings screen's service by hand — a
 * stub registry would let it agree with sections the product does not have.
 */
export function domainSettingsRegistryFor(dataSource: DataSource): DomainSettingsRegistry {
  const registry = new DomainSettingsRegistry();
  for (const provider of [
    new AccountDefaultsService(new TenantUnitOfWork(dataSource), registry),
    new LedgerSettingsService(new TenantUnitOfWork(dataSource), registry),
    new FixedAssetSettingsService(new TenantUnitOfWork(dataSource), registry),
    new ProcurementSettingsService(new TenantUnitOfWork(dataSource), registry),
    new BudgetSettingsService(new TenantUnitOfWork(dataSource), registry),
    new CollectionsSettingsService(new TenantUnitOfWork(dataSource), registry),
    new InvoicingSettingsService(new TenantUnitOfWork(dataSource), registry),
  ]) {
    provider.onModuleInit();
  }
  return registry;
}
