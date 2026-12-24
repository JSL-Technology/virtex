import { ExchangeRateType } from '../../contracts/exchange-rates/exchange-rates.contract';
import { AccountRole } from '../../contracts/accounting/account-role.contract';
import { OrganizationSettings } from '../entities/organization-settings.entity';
import { FISCAL_EMISSION_MODES, RETURN_DISPENSATION_POLICIES } from '../contracts/fiscal-emission-mode.contract';
import { BUDGET_CONTROL_MODES } from '../../contracts/accounting/budget-control.contract';
import { normalizeReminderDays } from '../../contracts/collections/reminder-schedule.contract';
import { DEPRECIATION_CONVENTIONS, INFLATION_ADJUSTMENT_POLICIES } from '@virtex/shared/types';
import { PRICE_INDEX_SERIES_CODES } from '../../markets';

/**
 * The organization's settings, by the section of «Configuración» that edits them (QA M-09).
 *
 * Eleven sections said «En desarrollo» while the settings row already held what most of them
 * describe — every default account the posting services read, the exchange-rate policy, the
 * taxpayer type, the archive retention — with no screen to change any of it. Each section names
 * exactly which columns it owns, so a section can never write another's: the API is the list
 * below, not "any column of the settings row".
 */

/** An account type the field must have, or `null` when either side of the P&L is legitimate. */
type ExpectedType = 'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE' | null;

/**
 * What `null` admits: an income or an expense account, never a balance-sheet one. A difference
 * that can fall either way (exchange, inflation, cash over and short) is a result, and posting it
 * to an asset would hide it in the balance sheet.
 */
export const PROFIT_OR_LOSS_TYPES: ReadonlySet<string> = new Set(['REVENUE', 'EXPENSE']);

/** Whether an account of `type` may fill a field that expects `expected`. */
export function accountTypeFits(expected: ExpectedType | string | undefined, type: string): boolean {
  return expected ? type === expected : PROFIT_OR_LOSS_TYPES.has(type);
}

type AccountField = keyof OrganizationSettings & `default${string}`;

interface PolicyField<T> {
  /** Accepts the value as sent, or returns the catalogue key explaining the refusal. */
  validate(value: unknown): { ok: true; value: T } | { ok: false; key: string; params?: Record<string, unknown> };
}

export interface SettingsSection {
  /** Default accounts the posting services read, and the type each must have. */
  readonly accounts: Partial<Record<AccountField, ExpectedType>>;
  /** Other columns the section edits, each with its own rule. */
  readonly fields: Partial<Record<keyof OrganizationSettings, PolicyField<unknown>>>;
}

const enumField = <T extends string>(values: readonly T[], nullable = false): PolicyField<T | null> => ({
  validate: (value) =>
    (nullable && value === null) || values.includes(value as T)
      ? { ok: true, value: value as T | null }
      : { ok: false, key: 'organizations.settings.invalid_option', params: { options: values.join(', ') } },
});

const intField = (min: number, max: number): PolicyField<number> => ({
  validate: (value) =>
    Number.isInteger(value) && (value as number) >= min && (value as number) <= max
      ? { ok: true, value: value as number }
      : { ok: false, key: 'organizations.settings.integer_between', params: { min, max } },
});

const booleanField = (): PolicyField<boolean> => ({
  validate: (value) =>
    typeof value === 'boolean' ? { ok: true, value } : { ok: false, key: 'organizations.settings.yes_or_no' },
});

/** Days from a due date, as the reminder schedule reads them: whole, bounded, distinct, in order. */
const reminderDaysField = (): PolicyField<number[]> => ({
  validate: (value) => {
    const result = normalizeReminderDays(value);
    return result.ok ? { ok: true, value: result.days } : { ok: false, key: result.key, params: result.params };
  },
});

/** A whole number in range, or null where the policy may be left unset. */
const optionalIntField = (min: number, max: number): PolicyField<number | null> => ({
  validate: (value) =>
    value === null
      ? { ok: true, value: null }
      : Number.isInteger(value) && (value as number) >= min && (value as number) <= max
        ? { ok: true, value: value as number }
        : { ok: false, key: 'organizations.settings.integer_between', params: { min, max } },
});

const fractionField = (min: number, max: number): PolicyField<number> => ({
  validate: (value) =>
    typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
      ? { ok: true, value }
      : { ok: false, key: 'organizations.settings.number_between', params: { min, max } },
});

export const SETTINGS_SECTIONS = {
  accounting: {
    accounts: {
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
    },
    fields: {
      defaultPaymentTermDays: intField(0, 365),
      // How a new asset's first and last months are charged (FINB-12).
      defaultDepreciationConvention: enumField(DEPRECIATION_CONVENTIONS),
    },
  },
  currencies: {
    // Realised on settlement, and unrealised at a period end (IAS 21): kept apart.
    accounts: { defaultForexGainLossAccountId: null, defaultUnrealizedForexGainLossAccountId: null },
    fields: {
      exchangeRateType: enumField(Object.values(ExchangeRateType)),
      fxRateMaxAgeDays: intField(0, 90),
      fxRateTolerance: fractionField(0, 0.25),
    },
  },
  taxes: {
    accounts: {
      defaultSalesTaxId: 'LIABILITY',
      defaultPurchaseTaxId: 'ASSET',
      defaultTaxWithheldReceivableId: 'ASSET',
      defaultTaxWithheldPayableId: 'LIABILITY',
      defaultExciseTaxPayableId: 'LIABILITY',
      defaultServiceChargePayableId: 'LIABILITY',
    },
    // Spelled out against the column's own type rather than imported from localization: the
    // compiler still rejects a value the column cannot hold.
    fields: {
      taxpayerType: enumField(
        ['INDIVIDUAL', 'COMPANY', 'WITHHOLDING_AGENT', 'GOVERNMENT', 'FOREIGN'] as const satisfies readonly `${NonNullable<OrganizationSettings['taxpayerType']>}`[],
        true,
      ),
    },
  },
  // How the company issues its comprobantes: traditional NCF, electronic e-CF, or both.
  fiscal: {
    accounts: {},
    fields: { fiscalEmissionMode: enumField(FISCAL_EMISSION_MODES), returnDispensations: enumField(RETURN_DISPENSATION_POLICIES) },
  },
  closing: {
    accounts: { defaultRetainedEarningsAccountId: 'EQUITY' },
    fields: {
      fiscalArchiveAfterYears: intField(5, 30),
      maxFuturePostingDays: intField(0, 366),
      // Restatement for inflation (FIN-AC-04): when the close runs it, and with which index.
      inflationAdjustmentPolicy: enumField(INFLATION_ADJUSTMENT_POLICIES),
      inflationIndexSeriesCode: enumField(PRICE_INDEX_SERIES_CODES, true),
    },
  },
  intercompany: {
    accounts: {
      defaultIntercompanyReceivableAccountId: 'ASSET',
      defaultIntercompanyPayableAccountId: 'LIABILITY',
    },
    fields: {},
  },
  budgets: {
    accounts: {},
    // What a posting past its budget line does, and how far past it may go first (FINB-20). The
    // column CHECKs bound them too.
    fields: { budgetControlMode: enumField(BUDGET_CONTROL_MODES), budgetToleranceBps: intField(0, 5000) },
  },
  collections: {
    accounts: {},
    // Reminders that go out on their own, and on which days from the due date (TES-13). The column
    // CHECK bounds the days too.
    fields: { collectionsAutomaticReminders: booleanField(), collectionsReminderDays: reminderDaysField() },
  },
  // The till: where a drawer counted over or short is recognised, and the largest difference a
  // cashier closes without a supervisor (INV-03). Either side of the P&L may hold the difference.
  // And the largest discount a cashier grants on a line without one, in basis points (INV-04).
  pos: {
    accounts: { defaultCashOverShortAccountId: null },
    fields: {
      posCashVarianceApprovalThreshold: optionalIntField(0, 1_000_000_000),
      posCashierDiscountLimitBps: intField(0, 10_000),
      posRequireCashCountByDenomination: booleanField(),
    },
  },
  inventory: {
    accounts: {
      defaultInventoryId: 'ASSET',
      defaultCostOfGoodsSoldId: 'EXPENSE',
      defaultInventoryAdjustmentAccountId: 'EXPENSE',
      defaultGoodsReceivedNotInvoicedAccountId: 'LIABILITY',
    },
    // Purchasing tolerances, in basis points (CMP-01, CMP-15). The column CHECK bounds them too.
    fields: { poReceiptOverToleranceBps: intField(0, 5000), apMatchPriceToleranceBps: intField(0, 5000) },
  },
} as const satisfies Record<string, SettingsSection>;

export type SettingsSectionId = keyof typeof SETTINGS_SECTIONS;

export function isSettingsSection(id: string): id is SettingsSectionId {
  return Object.prototype.hasOwnProperty.call(SETTINGS_SECTIONS, id);
}

/**
 * The chart role each default account is provisioned from — what «default» means for an account
 * field. A tenant's settings start as exactly these (see `TenantBookkeepingProvisioner`); the
 * settings screen shows the account each role points at, so a person who re-pointed a field can see
 * what it was, and put it back.
 *
 * Fields with no role (bank fees, intercompany) have no default: the chart carries no such account
 * until someone creates one.
 */
export const DEFAULT_ACCOUNT_ROLES: Partial<Record<AccountField, AccountRole>> = {
  defaultAccountsReceivableId: AccountRole.ACCOUNTS_RECEIVABLE,
  defaultAccountsPayableId: AccountRole.ACCOUNTS_PAYABLE,
  defaultSalesRevenueId: AccountRole.SALES_REVENUE,
  defaultServiceRevenueId: AccountRole.SERVICE_REVENUE,
  defaultSalesDiscountsId: AccountRole.SALES_DISCOUNTS,
  defaultGiveawayExpenseAccountId: AccountRole.GIVEAWAY_EXPENSE,
  defaultCashId: AccountRole.CASH,
  defaultBankId: AccountRole.BANK,
  defaultCustomerAdvancesAccountId: AccountRole.CUSTOMER_ADVANCES,
  defaultOpeningBalanceEquityAccountId: AccountRole.OPENING_BALANCE_EQUITY,
  defaultDepreciationExpenseAccountId: AccountRole.DEPRECIATION_EXPENSE,
  defaultAccumulatedDepreciationAccountId: AccountRole.ACCUMULATED_DEPRECIATION,
  defaultInflationAdjustmentAccountId: AccountRole.INFLATION_ADJUSTMENT,
  defaultForexGainLossAccountId: AccountRole.FOREX_GAIN_LOSS,
  defaultUnrealizedForexGainLossAccountId: AccountRole.UNREALIZED_FOREX_GAIN_LOSS,
  defaultSalesTaxId: AccountRole.TAX_PAYABLE,
  defaultPurchaseTaxId: AccountRole.TAX_RECEIVABLE,
  defaultTaxWithheldReceivableId: AccountRole.WITHHOLDING_RECEIVABLE,
  defaultTaxWithheldPayableId: AccountRole.WITHHOLDING_PAYABLE,
  defaultExciseTaxPayableId: AccountRole.EXCISE_TAX_PAYABLE,
  defaultServiceChargePayableId: AccountRole.SERVICE_CHARGE_PAYABLE,
  defaultRetainedEarningsAccountId: AccountRole.RETAINED_EARNINGS,
  defaultInventoryId: AccountRole.INVENTORY,
  defaultCostOfGoodsSoldId: AccountRole.COST_OF_GOODS_SOLD,
  defaultInventoryAdjustmentAccountId: AccountRole.INVENTORY_ADJUSTMENT,
  defaultCashOverShortAccountId: AccountRole.CASH_OVER_SHORT,
  defaultGoodsReceivedNotInvoicedAccountId: AccountRole.GOODS_RECEIVED_NOT_INVOICED,
};
