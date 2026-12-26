import { Injectable } from '@nestjs/common';
import { EntityManager, IsNull, Not } from 'typeorm';
import { ACCOUNT_ROLE_SETTING } from '../../contracts/accounting/account-determination.contract';
import { AccountRole } from '../../contracts/accounting/account-role.contract';
import { Account } from '../entities/account.entity';
import { DomainSettingsRegistry, ExpectedAccountType } from '../../contracts/settings/domain-settings.contract';
import { DomainSettingsProvider } from '../../shared/settings/domain-settings.provider';
import { AccountDefaults } from '../entities/account-defaults.entity';
import { TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';

type AccountField = Exclude<keyof AccountDefaults, 'organizationId' | 'updatedAt'> & `default${string}Id`;

/**
 * The class each default account must belong to. Every default-account column is here: a column
 * missing from this table fails the build, so a new default cannot be added without saying what
 * kind of account it accepts. `null`: either side of the P&L is legitimate (exchange differences,
 * restatement).
 */
export const DEFAULT_ACCOUNT_TYPES: Record<AccountField, ExpectedAccountType> = {
  defaultAccountsReceivableId: 'ASSET',
  defaultAccountsPayableId: 'LIABILITY',
  defaultSalesRevenueId: 'REVENUE',
  defaultServiceRevenueId: 'REVENUE',
  defaultSalesDiscountsId: 'REVENUE',
  defaultGiveawayExpenseAccountId: 'EXPENSE',
  defaultCashId: 'ASSET',
  defaultBankId: 'ASSET',
  defaultBankFeesAccountId: 'EXPENSE',
  defaultCustomerAdvancesAccountId: 'LIABILITY',
  defaultOpeningBalanceEquityAccountId: 'EQUITY',
  defaultDepreciationExpenseAccountId: 'EXPENSE',
  defaultAccumulatedDepreciationAccountId: 'ASSET',
  defaultInflationAdjustmentAccountId: null,
  defaultForexGainLossAccountId: null,
  defaultUnrealizedForexGainLossAccountId: null,
  defaultSalesTaxId: 'LIABILITY',
  defaultPurchaseTaxId: 'ASSET',
  defaultTaxWithheldReceivableId: 'ASSET',
  defaultTaxWithheldPayableId: 'LIABILITY',
  defaultExciseTaxPayableId: 'LIABILITY',
  defaultServiceChargePayableId: 'LIABILITY',
  defaultRetainedEarningsAccountId: 'EQUITY',
  defaultIntercompanyReceivableAccountId: 'ASSET',
  defaultIntercompanyPayableAccountId: 'LIABILITY',
  defaultInventoryId: 'ASSET',
  defaultCostOfGoodsSoldId: 'EXPENSE',
  defaultInventoryAdjustmentAccountId: 'EXPENSE',
  defaultGoodsReceivedNotInvoicedAccountId: 'LIABILITY',
  defaultSalaryExpenseAccountId: 'EXPENSE',
  defaultEmployerContributionsExpenseAccountId: 'EXPENSE',
  defaultPayrollNetPayableAccountId: 'LIABILITY',
  defaultPensionContributionsPayableAccountId: 'LIABILITY',
  defaultHealthContributionsPayableAccountId: 'LIABILITY',
  defaultOtherPayrollContributionsPayableAccountId: 'LIABILITY',
  defaultPayrollTaxWithholdingPayableAccountId: 'LIABILITY',
};

/**
 * The company's default accounts as the chart of accounts owns them (ARQ-03, ADR-0040). Posting
 * modules never read this: they ask the account determination for a role. It is here for the
 * «Configuración» screen, through the settings registry, and for provisioning.
 */
@Injectable()
export class AccountDefaultsService extends DomainSettingsProvider<AccountDefaults> {
  constructor(db: TenantUnitOfWork, registry: DomainSettingsRegistry) {
    super(db, registry, { owner: 'chart-of-accounts', entity: AccountDefaults, accounts: DEFAULT_ACCOUNT_TYPES });
  }
}

/**
 * Point every default account the company has not chosen at the account its chart tags with the
 * role — the same role → column table the posting rule reads (`ACCOUNT_ROLE_SETTING`), so the
 * defaults a company starts with and the accounts its subledgers fall back to are one fact. A
 * column a person re-pointed keeps their choice. Columns with no role (bank fees, intercompany)
 * stay empty until someone chooses one.
 */
export async function provisionAccountDefaults(manager: EntityManager, organizationId: string): Promise<AccountDefaults> {
  const tagged = await manager.find(Account, {
    where: { organizationId, systemRole: Not(IsNull()) },
    select: ['id', 'systemRole'],
  });
  const byRole = new Map(tagged.map((account) => [account.systemRole as AccountRole, account.id]));

  const repo = manager.getRepository(AccountDefaults);
  const row = (await repo.findOne({ where: { organizationId } })) ?? repo.create({ organizationId });
  const fields = row as unknown as Record<string, string | null | undefined>;
  for (const [role, column] of Object.entries(ACCOUNT_ROLE_SETTING) as [AccountRole, string][]) {
    fields[column] ??= byRole.get(role) ?? null;
  }
  return repo.save(row);
}
