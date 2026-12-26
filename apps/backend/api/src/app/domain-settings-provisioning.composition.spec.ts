import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from './common/database/testing/integration-db';
import { DomainSettingsRegistry } from './contracts/settings/domain-settings.contract';
import { TenantProvisioningPhase, TenantProvisioningRegistry } from './contracts/tenant-provisioning/tenant-provisioning.contract';
import { TenantUnitOfWork } from './shared/tenancy/tenant-unit-of-work';
import { AccountDefaultsService } from './chart-of-accounts/services/account-defaults.service';
import { LedgerSettingsService } from './accounting/settings/ledger-settings.service';
import { FixedAssetSettingsService } from './fixed-assets/settings/fixed-asset-settings.service';
import { ProcurementSettingsService } from './procurement/settings/procurement-settings.service';
import { BudgetSettingsService } from './budgets/settings/budget-settings.service';
import { CollectionsSettingsService } from './collections/settings/collections-settings.service';
import { InvoicingSettingsService } from './invoices/settings/invoicing-settings.service';
import { ComplianceSettingsService } from './compliance/settings/compliance-settings.service';
import { organizationEmissionMode } from './invoices/settings/fiscal-emission-mode';
import { ensureOrganizationSettings } from './organizations/contracts/base-currency.contract';
import { OrganizationSettings } from './organizations/entities/organization-settings.entity';
import { DomainSettingsProvisioning } from './organizations/provisioning/domain-settings.provisioning';
import { OrgSettingsService } from './organizations/services/org-settings.service';
import { OrganizationProfileSettingsStore } from './organizations/services/organization-profile-settings.store';

/**
 * A new company gets its row in every domain's settings, at its schema's defaults, as a step of its
 * fiscal package (`settings.domains`, ADR-0040).
 *
 * It lives where the application is composed: the step reaches every domain's store through the
 * settings registry, and only the composition root may build them all (`verify:boundaries`). The
 * stores are the real ones, on PostgreSQL, as the application role.
 */
describeWithDb('a new company opens its settings in every domain', () => {
  jest.setTimeout(120_000);

  const TABLES = [
    'account_defaults',
    'ledger_settings',
    'fixed_asset_settings',
    'procurement_settings',
    'budget_settings',
    'collections_settings',
    'invoicing_settings',
    'compliance_settings',
  ];

  let db: AppRoleHarness;
  let settings: DomainSettingsRegistry;
  let provisioning: TenantProvisioningRegistry;
  const organizations: string[] = [];

  const company = async (): Promise<string> => {
    const id = await createTestOrganization(db.admin, 'QA-domain-settings');
    organizations.push(id);
    return id;
  };
  const provision = (organizationId: string) =>
    db.asTenant(organizationId, (manager) =>
      provisioning.provision(TenantProvisioningPhase.FISCAL_PACKAGE, { id: organizationId, countryCode: 'DO', fiscalRegionId: null }, manager),
    );
  const rowsOf = async (organizationId: string) => {
    const counts: Record<string, number> = {};
    for (const table of TABLES) {
      const [row] = await db.admin.query<{ n: number }[]>(`SELECT count(*)::int AS "n" FROM "${table}" WHERE "organization_id" = $1`, [organizationId]);
      counts[table] = row.n;
    }
    return counts;
  };

  beforeAll(async () => {
    db = await openAppRoleHarness();
    settings = new DomainSettingsRegistry();
    for (const provider of [
      new AccountDefaultsService(new TenantUnitOfWork(db.admin), settings),
      new LedgerSettingsService(new TenantUnitOfWork(db.admin), settings),
      new FixedAssetSettingsService(new TenantUnitOfWork(db.admin), settings),
      new ProcurementSettingsService(new TenantUnitOfWork(db.admin), settings),
      new BudgetSettingsService(new TenantUnitOfWork(db.admin), settings),
      new CollectionsSettingsService(new TenantUnitOfWork(db.admin), settings),
      new InvoicingSettingsService(new TenantUnitOfWork(db.admin), settings),
      new ComplianceSettingsService(new TenantUnitOfWork(db.admin), settings),
      new OrganizationProfileSettingsStore(settings, new OrgSettingsService(db.uow.getRepository(OrganizationSettings))),
    ]) {
      provider.onModuleInit();
    }
    provisioning = new TenantProvisioningRegistry();
    // The step alone, after the books' own settings as the phase orders it: the books step writes
    // the organization's row with its currency, which is all this step needs of it.
    new DomainSettingsProvisioning(provisioning, settings).onModuleInit();
  });

  afterAll(async () => {
    if (db) await deleteTestOrganizations(db.admin, ...organizations);
    await db?.close();
  });

  it("gives the company every domain's row, each at its schema's defaults", async () => {
    const org = await company();
    await db.asTenant(org, (manager) => ensureOrganizationSettings(manager, org, 'DOP'));
    // Before: the returns engine cannot tell what the company issues.
    expect(await db.asTenant(org, (manager) => organizationEmissionMode(manager, org))).toBeNull();

    await provision(org);

    expect(await rowsOf(org)).toEqual(Object.fromEntries(TABLES.map((table) => [table, 1])));
    for (const store of settings.all()) {
      expect({ owner: store.owner, values: await db.asTenant(org, (manager) => store.read(manager, org)) }).toEqual({
        owner: store.owner,
        values: store.owner === 'organizations' ? { taxpayerType: null } : expect.objectContaining(store.defaults()),
      });
    }
    expect(await db.asTenant(org, (manager) => organizationEmissionMode(manager, org))).toBe('BOTH');
  });

  it('keeps what the company chose, and opens nothing twice', async () => {
    const org = await company();
    await db.asTenant(org, (manager) => ensureOrganizationSettings(manager, org, 'DOP'));
    await provision(org);
    const invoicing = settings.requireStoreOf('fiscalEmissionMode');
    await db.asTenant(org, (manager) => invoicing.write(manager, org, { fiscalEmissionMode: 'ELECTRONIC' }));

    await provision(org);

    expect(await rowsOf(org)).toEqual(Object.fromEntries(TABLES.map((table) => [table, 1])));
    expect(await db.asTenant(org, (manager) => organizationEmissionMode(manager, org))).toBe('ELECTRONIC');
  });

  it("refuses a company whose own settings are not written yet, and opens none of its domains'", async () => {
    const org = await company();

    await expect(provision(org)).rejects.toThrow(/has no settings of its own/);

    expect(await rowsOf(org)).toEqual(Object.fromEntries(TABLES.map((table) => [table, 0])));
  });
});
