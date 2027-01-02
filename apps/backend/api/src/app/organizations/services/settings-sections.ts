/**
 * The sections of «Configuración», as a person looks for them (QA M-09; ARQ-03, ADR-0040).
 *
 * A section is a grouping of the screen and nothing else: it names fields, and each field belongs
 * to the domain that owns it — the receivable account to the chart of accounts, the purchasing
 * tolerances to purchasing, the reminder days to collections. `OrganizationSettingsSectionsService`
 * resolves every field to its owner through `DomainSettingsRegistry`, which also carries the rule
 * each value must satisfy; this file knows no table and no rule.
 *
 * A section can never write a field it does not name: the API is this list, not "any column".
 */
export interface SettingsSection {
  /** Default-account fields the section shows. */
  readonly accounts: readonly string[];
  /** Policy fields the section shows. */
  readonly fields: readonly string[];
}

export const SETTINGS_SECTIONS = {
  accounting: {
    accounts: [
      'defaultAccountsReceivableId',
      'defaultAccountsPayableId',
      'defaultSalesRevenueId',
      'defaultServiceRevenueId',
      'defaultSalesDiscountsId',
      'defaultGiveawayExpenseAccountId',
      'defaultCashId',
      'defaultBankId',
      'defaultBankFeesAccountId',
      'defaultCustomerAdvancesAccountId',
      'defaultOpeningBalanceEquityAccountId',
      'defaultDepreciationExpenseAccountId',
      'defaultAccumulatedDepreciationAccountId',
      'defaultInflationAdjustmentAccountId',
    ],
    // How a new asset's first and last months are charged (FINB-12).
    fields: ['defaultDepreciationConvention'],
  },
  currencies: {
    // Realised on settlement, and unrealised at a period end (IAS 21): kept apart.
    accounts: ['defaultForexGainLossAccountId', 'defaultUnrealizedForexGainLossAccountId'],
    fields: ['exchangeRateType', 'fxRateMaxAgeDays', 'fxRateTolerance'],
  },
  taxes: {
    accounts: [
      'defaultSalesTaxId',
      'defaultPurchaseTaxId',
      'defaultTaxWithheldReceivableId',
      'defaultTaxWithheldPayableId',
      'defaultExciseTaxPayableId',
      'defaultServiceChargePayableId',
    ],
    fields: ['taxpayerType'],
  },
  // How the company issues its comprobantes: traditional NCF, electronic e-CF, or both (invoicing);
  // and whether it takes the dispensations its authority grants from a filing (compliance, R-19).
  fiscal: { accounts: [], fields: ['fiscalEmissionMode', 'returnDispensations'] },
  closing: {
    accounts: ['defaultRetainedEarningsAccountId'],
    // Restatement for inflation (FIN-AC-04): when the close runs it, and with which index.
    fields: ['fiscalArchiveAfterYears', 'maxFuturePostingDays', 'inflationAdjustmentPolicy', 'inflationIndexSeriesCode'],
  },
  intercompany: {
    accounts: ['defaultIntercompanyReceivableAccountId', 'defaultIntercompanyPayableAccountId'],
    fields: [],
  },
  // What a posting past its budget line does, and how far past it may go first (FINB-20).
  budgets: { accounts: [], fields: ['budgetControlMode', 'budgetToleranceBps'] },
  // Reminders that go out on their own, and on which days from the due date (TES-13).
  collections: { accounts: [], fields: ['collectionsAutomaticReminders', 'collectionsReminderDays'] },
  inventory: {
    accounts: [
      'defaultInventoryId',
      'defaultCostOfGoodsSoldId',
      'defaultInventoryAdjustmentAccountId',
      'defaultGoodsReceivedNotInvoicedAccountId',
    ],
    // Purchasing tolerances (CMP-01, CMP-15), shown beside the stock accounts they guard.
    fields: ['poReceiptOverToleranceBps', 'apMatchPriceToleranceBps'],
  },
} as const satisfies Record<string, SettingsSection>;

export type SettingsSectionId = keyof typeof SETTINGS_SECTIONS;

export function isSettingsSection(id: string): id is SettingsSectionId {
  return Object.prototype.hasOwnProperty.call(SETTINGS_SECTIONS, id);
}
