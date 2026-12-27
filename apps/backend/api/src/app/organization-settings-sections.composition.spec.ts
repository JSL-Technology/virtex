import { DataSource } from 'typeorm';
import { setCompanySettings } from './common/database/testing/company-settings';
import { accountDeterminationFor, ledgerPostingFor } from './journal-entries/contracts/ledger-posting.testing';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  dropTestOrganization,
  newId,
  openAppRoleHarness,
} from './common/database/testing/integration-db';
import { DomainSettingsRegistry } from './contracts/settings/domain-settings.contract';
import { TenantUnitOfWork } from './shared/tenancy/tenant-unit-of-work';
import { AccountDefaultsService } from './chart-of-accounts/services/account-defaults.service';
import { LedgerSettingsService } from './accounting/settings/ledger-settings.service';
import { FixedAssetSettingsService } from './fixed-assets/settings/fixed-asset-settings.service';
import { ProcurementSettingsService } from './procurement/settings/procurement-settings.service';
import { BudgetSettingsService } from './budgets/settings/budget-settings.service';
import { CollectionsSettingsService } from './collections/settings/collections-settings.service';
import { InvoicingSettingsService } from './invoices/settings/invoicing-settings.service';
import { OrganizationSettings } from './organizations/entities/organization-settings.entity';
import { OrgSettingsService } from './organizations/services/org-settings.service';
import { OrganizationSettingsSectionsService } from './organizations/services/organization-settings-sections.service';

/**
 * The «Configuración» screen as the application composes it.
 *
 * `OrganizationSettingsSectionsService` is identity's, and it knows no domain: it resolves each
 * section through the settings registry (`contracts/settings`), which every domain's own provider
 * fills. What this suite checks is that composition — accounting's default accounts and fixed-asset
 * convention, collections' reminder days, the real account determination and the real ledger
 * gateway — so it lives where the application is composed, beside `AppModule`, and not in any one
 * module: no module may depend on all of these (`verify:boundaries`, `COMPOSITION_ROOT`), and a
 * stub registry would let it agree with sections the product does not have.
 */
function domainSettingsRegistryFor(dataSource: DataSource): DomainSettingsRegistry {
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

/** «Configuración» sections that said «En desarrollo» edit the real settings row (QA M-09). */
describeWithDb('organization settings sections', () => {
  jest.setTimeout(120_000);

  let db: AppRoleHarness;
  let service: OrganizationSettingsSectionsService;
  let organizationId: string;
  let otherOrganizationId: string;
  const account: Record<string, string> = {};

  async function addAccount(org: string, code: string, type: string, postable = true): Promise<string> {
    const [row] = await db.admin.query(
      `INSERT INTO accounts (organization_id, code, name, type, category, nature, version, "isPostable", effective_from)
       VALUES ($1, $2, '{"es":"Cuenta"}', $3::accounts_type_enum,
               (CASE $3 WHEN 'ASSET' THEN 'CURRENT_ASSET' WHEN 'LIABILITY' THEN 'CURRENT_LIABILITY'
                        WHEN 'EQUITY' THEN 'OWNERS_EQUITY' WHEN 'REVENUE' THEN 'OPERATING_REVENUE'
                        ELSE 'OPERATING_EXPENSE' END)::accounts_category_enum,
               (CASE WHEN $3 IN ('ASSET','EXPENSE') THEN 'DEBIT' ELSE 'CREDIT' END)::accounts_nature_enum,
               1, $4, '2000-01-01') RETURNING id`,
      [org, code, type, postable],
    );
    return row.id;
  }

  beforeAll(async () => {
    db = await openAppRoleHarness();
    organizationId = await createTestOrganization(db.admin, 'Settings');
    otherOrganizationId = await createTestOrganization(db.admin, 'Settings other');
    for (const org of [organizationId, otherOrganizationId]) {
      await setCompanySettings(db.admin, org, { baseCurrency: 'DOP' });
    }
    account['receivable'] = await addAccount(organizationId, '1102', 'ASSET');
    account['revenue'] = await addAccount(organizationId, '4101', 'REVENUE');
    account['header'] = await addAccount(organizationId, '1100', 'ASSET', false);
    account['foreign'] = await addAccount(otherOrganizationId, '1102', 'ASSET');
    // The registries as the application wires them: every domain's settings, real account
    // determination and the real ledger-posting gateway.
    service = new OrganizationSettingsSectionsService(
      domainSettingsRegistryFor(db.app),
      accountDeterminationFor(),
      // The real gateway; this screen only asks it whether the books have entries, so no posting
      // engine is behind it — a post would fail loudly instead of pretending.
      ledgerPostingFor(db.uow, {} as never),
      new OrgSettingsService(db.uow.getRepository(OrganizationSettings)),
      db.uow,
    );
  });

  afterAll(async () => {
    await deleteTestOrganizations(db?.admin, otherOrganizationId);
    await dropTestOrganization(db.admin, organizationId);
  });

  afterAll(() => db?.close());

  it('sets a default account and reads it back, named', () =>
    db.asTenant(organizationId, async () => {
      const view = await service.update('accounting', organizationId, {
        accounts: { defaultAccountsReceivableId: account['receivable'] },
        fields: { defaultDepreciationConvention: 'MID_MONTH' },
      });
      expect(view.accounts['defaultAccountsReceivableId']).toEqual(expect.objectContaining({ code: '1102' }));
      expect(view.fields['defaultDepreciationConvention']).toBe('MID_MONTH');
      expect(view.expectedTypes['defaultAccountsReceivableId']).toBe('ASSET');
    }));

  it('refuses an account of the wrong type, a header account, and another tenant’s account', () =>
    db.asTenant(organizationId, async () => {
      await expect(
        service.update('accounting', organizationId, { accounts: { defaultAccountsReceivableId: account['revenue'] } }),
      ).rejects.toMatchObject({ messageKey: 'organizations.settings.account_wrong_type' });
      await expect(
        service.update('accounting', organizationId, { accounts: { defaultAccountsReceivableId: account['header'] } }),
      ).rejects.toMatchObject({ messageKey: 'organizations.settings.account_not_usable' });
      await expect(
        service.update('accounting', organizationId, { accounts: { defaultAccountsReceivableId: account['foreign'] } }),
      ).rejects.toMatchObject({ messageKey: 'organizations.settings.account_not_usable' });
      await expect(
        service.update('accounting', organizationId, { accounts: { defaultAccountsReceivableId: 'not-a-uuid' } }),
      ).rejects.toMatchObject({ messageKey: 'organizations.settings.account_not_usable' });
    }));

  it('keeps each section to its own columns and its own rules', () =>
    db.asTenant(organizationId, async () => {
      await expect(
        service.update('taxes', organizationId, { accounts: { defaultAccountsReceivableId: account['receivable'] } }),
      ).rejects.toMatchObject({ messageKey: 'organizations.settings.unknown_field' });
      await expect(
        service.update('currencies', organizationId, { fields: { fxRateTolerance: 5 } }),
      ).rejects.toMatchObject({ messageKey: 'organizations.settings.number_between' });
      await expect(service.get('nonsense', organizationId)).rejects.toMatchObject({
        messageKey: 'organizations.settings.unknown_section',
      });
    }));

  it('the reminder schedule: off until turned on, days whole, bounded, in order (TES-13)', () =>
    db.asTenant(organizationId, async () => {
      const start = await service.get('collections', organizationId);
      expect(start.fields).toEqual({ collectionsAutomaticReminders: false, collectionsReminderDays: [-3, 1, 7, 15, 30] });
      // What «restore default» goes back to, as the array the row holds — not the text `{-3,1,7,15,30}`.
      expect(start.defaultFields).toEqual({ collectionsAutomaticReminders: false, collectionsReminderDays: [-3, 1, 7, 15, 30] });

      const saved = await service.update('collections', organizationId, {
        fields: { collectionsAutomaticReminders: true, collectionsReminderDays: [30, 1, 1, -5] },
      });
      expect(saved.fields).toEqual({ collectionsAutomaticReminders: true, collectionsReminderDays: [-5, 1, 30] });

      await expect(
        service.update('collections', organizationId, { fields: { collectionsAutomaticReminders: 'yes' } }),
      ).rejects.toMatchObject({ messageKey: 'organizations.settings.yes_or_no' });
      await expect(
        service.update('collections', organizationId, { fields: { collectionsReminderDays: [1, 400] } }),
      ).rejects.toMatchObject({ messageKey: 'organizations.settings.reminder_days_range' });
      await expect(
        service.update('collections', organizationId, { fields: { collectionsReminderDays: [1.5] } }),
      ).rejects.toMatchObject({ messageKey: 'organizations.settings.reminder_days_range' });
      await expect(
        service.update('collections', organizationId, { fields: { collectionsReminderDays: [] } }),
      ).rejects.toMatchObject({ messageKey: 'organizations.settings.reminder_days_count' });
      await expect(
        service.update('collections', organizationId, { fields: { collectionsReminderDays: [1, 2, 3, 4, 5, 6, 7, 8, 9] } }),
      ).rejects.toMatchObject({ messageKey: 'organizations.settings.reminder_days_count' });
      // The column holds the same line, for any writer the section does not see.
      await expect(
        setCompanySettings(db.admin, organizationId, { collectionsReminderDays: [1, 500] }),
      ).rejects.toThrow(/CHK_collections_settings_reminder_days/);
    }));

  it('lets the base currency change only before there are books', () =>
    db.asTenant(organizationId, async () => {
      const changed = await service.update('currencies', organizationId, { baseCurrency: 'usd' });
      expect(changed.baseCurrency).toEqual({ code: 'USD', locked: false });

      const [ledger] = await db.admin.query(
        `INSERT INTO ledgers (organization_id, name, currency) VALUES ($1, 'Principal', 'USD') RETURNING id`,
        [organizationId],
      );
      const [journal] = await db.admin.query(
        `INSERT INTO journals (organization_id, code, name, type) VALUES ($1, 'GENERAL', 'General', 'GENERAL') RETURNING id`,
        [organizationId],
      );
      await db.admin.query(
        `INSERT INTO journal_entries (id, organization_id, ledger_id, journal_id, date, description)
         VALUES ($1, $2, $3, $4, '2026-09-01', 'Apertura')`,
        [await newId(db.admin), organizationId, ledger.id, journal.id],
      );
      await expect(service.update('currencies', organizationId, { baseCurrency: 'DOP' })).rejects.toMatchObject({
        messageKey: 'organizations.settings.base_currency_locked',
      });
      expect((await service.get('currencies', organizationId)).baseCurrency).toEqual({ code: 'USD', locked: true });
    }));
});
