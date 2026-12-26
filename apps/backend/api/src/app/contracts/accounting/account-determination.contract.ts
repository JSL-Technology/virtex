import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { AccountRole } from './account-role.contract';

/**
 * Which account a posting uses for a concept, decided in one place (ARQ-02).
 *
 * ## What was wrong
 *
 * Every subledger decided it for itself, two ways at once. Some lines read the company's settings
 * column (`settings.defaultAccountsReceivableId`); others looked for the account the chart tags
 * with the role (`systemRole = ACCOUNTS_RECEIVABLE`) and fell back to the column. Four copies of the
 * second, in sales, collections, payables and treasury, each with its own spelling. The two agree
 * for a company nobody has touched, because provisioning fills each column from the role — and
 * disagree the day a person re-points a default account on the settings screen: the invoice then
 * debited the new receivable and the collection credited the old one, and the subledger stopped
 * reconciling with the ledger without any error anywhere.
 *
 * ## The rule
 *
 * The settings screen says what a default is: the column is the person's choice, the role is what
 * the column starts as ("a person who re-pointed a field can see what it was, and put it back").
 * So the column wins, and the role-tagged account answers only when the column is empty — a role
 * with no column of its own, or a company provisioned before the column existed. That is one rule,
 * here, for every subledger; none of them reads either source directly any more.
 */

/**
 * The settings column each role defaults from. The single table both the settings screen and the
 * posting rule read: a role absent here has no column, and only the chart's tag can answer for it.
 */
export const ACCOUNT_ROLE_SETTING = {
  [AccountRole.ACCOUNTS_RECEIVABLE]: 'defaultAccountsReceivableId',
  [AccountRole.ACCOUNTS_PAYABLE]: 'defaultAccountsPayableId',
  [AccountRole.SALES_REVENUE]: 'defaultSalesRevenueId',
  [AccountRole.SERVICE_REVENUE]: 'defaultServiceRevenueId',
  [AccountRole.SALES_DISCOUNTS]: 'defaultSalesDiscountsId',
  [AccountRole.GIVEAWAY_EXPENSE]: 'defaultGiveawayExpenseAccountId',
  [AccountRole.CASH]: 'defaultCashId',
  [AccountRole.BANK]: 'defaultBankId',
  [AccountRole.CUSTOMER_ADVANCES]: 'defaultCustomerAdvancesAccountId',
  [AccountRole.OPENING_BALANCE_EQUITY]: 'defaultOpeningBalanceEquityAccountId',
  [AccountRole.DEPRECIATION_EXPENSE]: 'defaultDepreciationExpenseAccountId',
  [AccountRole.ACCUMULATED_DEPRECIATION]: 'defaultAccumulatedDepreciationAccountId',
  [AccountRole.INFLATION_ADJUSTMENT]: 'defaultInflationAdjustmentAccountId',
  [AccountRole.FOREX_GAIN_LOSS]: 'defaultForexGainLossAccountId',
  [AccountRole.UNREALIZED_FOREX_GAIN_LOSS]: 'defaultUnrealizedForexGainLossAccountId',
  [AccountRole.TAX_PAYABLE]: 'defaultSalesTaxId',
  [AccountRole.TAX_RECEIVABLE]: 'defaultPurchaseTaxId',
  [AccountRole.WITHHOLDING_RECEIVABLE]: 'defaultTaxWithheldReceivableId',
  [AccountRole.WITHHOLDING_PAYABLE]: 'defaultTaxWithheldPayableId',
  [AccountRole.EXCISE_TAX_PAYABLE]: 'defaultExciseTaxPayableId',
  [AccountRole.SERVICE_CHARGE_PAYABLE]: 'defaultServiceChargePayableId',
  [AccountRole.RETAINED_EARNINGS]: 'defaultRetainedEarningsAccountId',
  [AccountRole.INVENTORY]: 'defaultInventoryId',
  [AccountRole.COST_OF_GOODS_SOLD]: 'defaultCostOfGoodsSoldId',
  [AccountRole.INVENTORY_ADJUSTMENT]: 'defaultInventoryAdjustmentAccountId',
  [AccountRole.GOODS_RECEIVED_NOT_INVOICED]: 'defaultGoodsReceivedNotInvoicedAccountId',
  [AccountRole.SALARY_EXPENSE]: 'defaultSalaryExpenseAccountId',
  [AccountRole.EMPLOYER_CONTRIBUTIONS_EXPENSE]: 'defaultEmployerContributionsExpenseAccountId',
  [AccountRole.PAYROLL_NET_PAYABLE]: 'defaultPayrollNetPayableAccountId',
  [AccountRole.PENSION_CONTRIBUTIONS_PAYABLE]: 'defaultPensionContributionsPayableAccountId',
  [AccountRole.HEALTH_CONTRIBUTIONS_PAYABLE]: 'defaultHealthContributionsPayableAccountId',
  [AccountRole.OTHER_PAYROLL_CONTRIBUTIONS_PAYABLE]: 'defaultOtherPayrollContributionsPayableAccountId',
  [AccountRole.PAYROLL_TAX_WITHHOLDING_PAYABLE]: 'defaultPayrollTaxWithholdingPayableAccountId',
} as const satisfies Partial<Record<AccountRole, `default${string}Id`>>;

/** A role that has a settings column. */
export type ConfigurableAccountRole = keyof typeof ACCOUNT_ROLE_SETTING;

/**
 * Default accounts with no chart role: nothing in a chart marks «the bank-fees account» or «the
 * intercompany receivable», so they are whatever the company chose, or nothing (ARQ-03).
 */
export const ROLELESS_ACCOUNT_SETTINGS = [
  'defaultBankFeesAccountId',
  'defaultIntercompanyReceivableAccountId',
  'defaultIntercompanyPayableAccountId',
] as const;
export type RolelessAccountSetting = (typeof ROLELESS_ACCOUNT_SETTINGS)[number];

/** A settings column that defaults a role's account, e.g. `defaultAccountsReceivableId`. */
export type AccountRoleSetting = (typeof ACCOUNT_ROLE_SETTING)[ConfigurableAccountRole];

/**
 * The same table turned round — the role each settings column defaults from. What «default» means
 * on the settings screen and the account a subledger posts to when the column is empty are one
 * fact, so the screen reads this and never keeps a list of its own (ARQ-02, ARQ-03).
 */
export const ROLE_OF_ACCOUNT_SETTING: Readonly<Record<AccountRoleSetting, ConfigurableAccountRole>> = Object.freeze(
  invertRoleSettings(ACCOUNT_ROLE_SETTING),
);

/**
 * The table turned round, refusing at load a column two roles default from: `Object.fromEntries`
 * would keep the last and drop the other without a word, and the screen would then call one role's
 * default the other's. Exported for its test.
 */
export function invertRoleSettings(table: Readonly<Partial<Record<string, string>>>): Record<AccountRoleSetting, ConfigurableAccountRole> {
  const inverted: Record<string, string> = {};
  for (const [role, column] of Object.entries(table)) {
    if (column === undefined) continue;
    if (Object.prototype.hasOwnProperty.call(inverted, column)) {
      throw new Error(`The account settings column ${column} is the default of two roles: ${inverted[column]} and ${role}`);
    }
    inverted[column] = role;
  }
  return inverted as Record<AccountRoleSetting, ConfigurableAccountRole>;
}

/** What a subledger may know about an account it posts to: enough to refuse it, not to change it. */
export interface PostingAccount {
  id: string;
  code: string;
  /** By language, as the chart stores it. */
  name: Readonly<Record<string, string>>;
  isActive: boolean;
  isPostable: boolean;
  systemRole: AccountRole | null;
  /** The account's class, which a default-account field checks before accepting it. */
  type: 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE';
}

export interface AccountDeterminationGateway {
  /**
   * The account that plays `role` for the company: its settings column when set, else the account
   * the chart tags with the role, else `null`. On the caller's transaction, so a column written
   * moments ago in it counts.
   */
  accountFor(manager: EntityManager, organizationId: string, role: AccountRole): Promise<string | null>;
  /** Several roles at once, from one read of each source. */
  accountsFor<R extends AccountRole>(
    manager: EntityManager,
    organizationId: string,
    roles: readonly R[],
  ): Promise<Record<R, string | null>>;
  /** The account, if it is the company's. */
  account(manager: EntityManager, organizationId: string, accountId: string): Promise<PostingAccount | null>;
  /** The account the company chose for a default that has no chart role, or `null`. */
  configuredAccount(manager: EntityManager, organizationId: string, setting: RolelessAccountSetting): Promise<string | null>;
  /** Several of the company's accounts at once; ids that are not its accounts are absent. */
  accounts(manager: EntityManager, organizationId: string, accountIds: readonly string[]): Promise<PostingAccount[]>;
  /**
   * The account the chart itself tags with each role, ignoring the settings: what «default» means
   * for a default-account field, so a person who re-pointed one can see what it was (ARQ-03).
   */
  taggedAccounts<R extends AccountRole>(
    manager: EntityManager,
    organizationId: string,
    roles: readonly R[],
  ): Promise<Record<R, string | null>>;
}

/**
 * Accounting registers the implementation when it starts. The dependency points from accounting
 * to here, so a subledger asks without importing the chart of accounts.
 */
@Injectable()
export class AccountDeterminationRegistry implements AccountDeterminationGateway {
  private gateway: AccountDeterminationGateway | null = null;

  provide(gateway: AccountDeterminationGateway): void {
    this.gateway = gateway;
  }

  accountFor(...args: Parameters<AccountDeterminationGateway['accountFor']>): ReturnType<AccountDeterminationGateway['accountFor']> {
    return this.require().accountFor(...args);
  }

  accountsFor<R extends AccountRole>(
    manager: EntityManager,
    organizationId: string,
    roles: readonly R[],
  ): Promise<Record<R, string | null>> {
    return this.require().accountsFor(manager, organizationId, roles);
  }

  account(...args: Parameters<AccountDeterminationGateway['account']>): ReturnType<AccountDeterminationGateway['account']> {
    return this.require().account(...args);
  }

  configuredAccount(...args: Parameters<AccountDeterminationGateway['configuredAccount']>): ReturnType<AccountDeterminationGateway['configuredAccount']> {
    return this.require().configuredAccount(...args);
  }

  accounts(...args: Parameters<AccountDeterminationGateway['accounts']>): ReturnType<AccountDeterminationGateway['accounts']> {
    return this.require().accounts(...args);
  }

  taggedAccounts<R extends AccountRole>(
    manager: EntityManager,
    organizationId: string,
    roles: readonly R[],
  ): Promise<Record<R, string | null>> {
    return this.require().taggedAccounts(manager, organizationId, roles);
  }

  /** Accounting not loaded is a wiring error: posting with a guessed account would be worse. */
  private require(): AccountDeterminationGateway {
    if (!this.gateway) throw new Error('No account determination is registered: the accounting module is not loaded.');
    return this.gateway;
  }
}
