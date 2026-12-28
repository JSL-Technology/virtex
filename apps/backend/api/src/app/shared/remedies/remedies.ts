import type { Destination, DestinationType, Remedy } from '@virtex/shared/types';

/**
 * Where to go to solve what stopped the person.
 *
 * A refusal that does not say what to do about it is only a more detailed way of saying no. Someone
 * reading "period 2026-08 is closed" already knows they are blocked; what they need is the screen
 * that reopens it. The sentence named it by hand —«Settings › Accounting», a section that does not
 * exist— and left the reader to look for it (auditoría V-34).
 *
 * It travels with every refusal: with the failed condition of a preview, and with the error itself
 * (`I18nExceptionFilter`), so whatever screen shows it can offer the way there.
 *
 * ## Every code here is one the product throws
 *
 * `remedies.spec.ts` checks both directions: a code nobody throws is a promise the interface
 * silently fails to keep, and a sentence that sends the person to a section of settings without a
 * way there is the defect this exists for.
 *
 * Only conditions with one unambiguous place belong here. "Insufficient stock" has several possible
 * answers —receive goods, transfer between warehouses, change the line— and guessing one would be
 * worse than offering none, so it points at the stock screen rather than at a specific cure.
 */
const PLACES: ReadonlyArray<{ readonly destination: DestinationType; readonly labelKey: string; readonly codes: readonly string[] }> = [
  {
    destination: 'accounting_period',
    labelKey: 'remedy.open_period',
    codes: ['accounting.module_module_closed_period_name', 'accounting.transaction_date_falls_accounting_period_name'],
  },
  {
    destination: 'ledgers',
    labelKey: 'remedy.choose_default_ledger',
    codes: [
      'accounting.default_ledger_not_found',
      'accounting.no_default_ledger_has_configured_organization',
      'accounts_payable.no_default_ledger_has_configured_organization',
      'customers.no_default_ledger_has_configured_organization',
      'dashboard.no_default_ledger_has_configured_organization',
      'financial_reporting.no_ledger_specified_organization_has_no',
      'fixed_assets.no_default_ledger_has_configured_organization',
      'invoices.organization_has_no_default_ledger_create',
      'journal_entries.no_default_ledger_has_configured_organization',
      'reconciliation.no_default_ledger_has_configured_organization',
      'reports.no_default_ledger_configured_set_one',
      'treasury.no_default_ledger_has_configured_organization',
    ],
  },
  {
    destination: 'journals',
    labelKey: 'remedy.create_journal',
    codes: [
      'accounting.closing_journal_cierre_not_found_create',
      'customers.collections_journal_cobros_not_found_create',
      'fixed_assets.depreciation_journal_deprec_not_found_create',
      'invoices.no_journal_code_organization_create_under',
      'journal_entries.journal_code_not_found',
    ],
  },
  {
    destination: 'exchange_rates',
    labelKey: 'remedy.record_exchange_rate',
    codes: [
      'currencies.no_exchange_rate_from_from_force',
      'invoices.exchange_rate_configured_currency_code_not',
      'procurement.exchange_rate_unavailable',
      'sales.exchange_rate_configured_currency_code_not',
    ],
  },
  {
    destination: 'settings_default_accounts',
    labelKey: 'remedy.set_default_accounts',
    codes: [
      'accounting.retained_earnings_account_not_configured_organization',
      'accounting.revaluation.forex_account_missing',
      'accounts_payable.accounts_payable_account_not_configured',
      'accounts_payable.default_payable_account_not_configured',
      'accounts_payable.no_discount_account_configured_so_early',
      'accounts_payable.no_exchange_difference_account_configured_payment',
      'accounts_payable.no_purchase_tax_account_configured_bill',
      'accounts_payable.no_withholding_payable_account_configured_document',
      'customers.customer_advances_account_not_configured_organization',
      'customers.default_receivable_account_not_configured_organization',
      'customers.no_discount_account_configured_receipt_grants',
      'customers.no_exchange_difference_account_configured_receipt',
      'customers.no_withholding_receivable_account_configured_customer',
      'fixed_assets.retained_earnings_account_required',
      'invoices.gratuitous.no_giveaway_account',
      'invoices.no_account_configured_excise_tax_payable',
      'invoices.no_account_configured_legal_service_charge',
      'invoices.no_account_configured_withholding_suffered_document',
      'invoices.organization_accounting_setup_incomplete_accounts_receivable',
      'invoices.organization_cannot_invoice_yet',
      'journal_entries.currency_conversion_left_rounding_difference_no',
      'pos.accounting_setup_incomplete',
      'pos.cash_variance_account_missing',
      'treasury.no_bank_fees_account_has_configured',
      'treasury.no_exchange_difference_account_has_configured',
    ],
  },
  {
    destination: 'settings_inventory_accounts',
    labelKey: 'remedy.set_default_accounts',
    codes: [
      'accounts_payable.default_inventory_account_not_configured',
      'accounts_payable.grni_account_not_configured',
      'inventory.goods_receipt_accounts_not_configured',
      'inventory.organization_has_no_inventory_inventory_adjustment',
      'inventory.organization_has_no_inventory_opening_balance',
      'inventory.production_inventory_account_missing',
      'invoices.cost_accounts_not_configured',
      'procurement.landed_cost.cost_of_sales_account_not_configured',
      'procurement.landed_cost.inventory_account_not_configured',
    ],
  },
  {
    destination: 'settings_accounting_policies',
    labelKey: 'remedy.review_accounting_policies',
    codes: ['accounting.posting_date_beyond_horizon'],
  },
  {
    destination: 'taxes',
    labelKey: 'remedy.review_taxes',
    codes: ['invoices.fixed_tax_not_in_force', 'invoices.no_tax_rate_in_force_on_date'],
  },
  {
    // The company's identifier and its fiscal data, in every market with a regime.
    destination: 'settings_company',
    labelKey: 'remedy.complete_company_profile',
    codes: [
      'einvoicing.certificate.organization_has_no_tax_id',
      'einvoicing.mx.issuer_tax_regime_missing_set_under',
      'einvoicing.organization_has_no_country_set_without',
      'invoices.document_fiscal_attributes_missing',
      'invoices.document_type_undetermined',
      'invoices.issuer_tax_id_required',
      'organizations.country_not_set',
      'pos.fiscal_attributes_missing',
      'pos.issuer_tax_id_required',
    ],
  },
  {
    // A market that numbers from authorised ranges has none in force for the type: no range, the
    // range ran out, or its authorisation lapsed (`FiscalRangeService.drawNext`), in every market.
    destination: 'settings_fiscal_documents',
    labelKey: 'remedy.configure_sequences',
    codes: [
      'einvoicing.authorization_type_type_range_expired_date',
      'einvoicing.authorized_range_type_type_exhausted_range',
      'einvoicing.no_active_authorized_range_document_type',
      'pos.consumer_receipt_unavailable',
      'pos.offline_numbers_unavailable',
      'pos.taxpayer_receipt_unavailable',
    ],
  },
  {
    destination: 'settings_fiscal_documents',
    labelKey: 'remedy.review_fiscal_documents',
    codes: [
      'accounts_payable.self_issued_document_on_paper',
      'invoices.document_type_not_allowed_by_emission_mode',
      'invoices.issuing_point_missing',
      'invoices.transmission_not_configured',
      'pos.offline_signing.not_enabled',
    ],
  },
  {
    // An electronic document needs a certificate to be signed (`EcfSubmissionService.assertReadyToSign`).
    destination: 'settings_fiscal_documents',
    labelKey: 'remedy.upload_certificate',
    codes: [
      'einvoicing.certificate.belongs_to_other_company',
      'einvoicing.certificate.expired',
      'einvoicing.certificate.none_active',
      'einvoicing.certificate.self_signed',
      'pos.offline_signing.certificate_not_usable',
    ],
  },
  {
    destination: 'stock',
    labelKey: 'remedy.view_stock',
    codes: ['inventory.not_enough_lot_stock', 'inventory.not_enough_sellable_lots', 'inventory.not_enough_stock_in_warehouse'],
  },
  {
    // The SaaS layer raises its own codes rather than localized keys (`SaasErrorCode`), so the plan
    // limit is matched on the code it really carries.
    destination: 'settings_billing',
    labelKey: 'remedy.review_plan',
    codes: ['SAAS_LIMIT_REACHED'],
  },
];

const REMEDIES: ReadonlyMap<string, Remedy> = new Map(
  PLACES.flatMap(({ destination, labelKey, codes }) => codes.map((code): [string, Remedy] => [code, { labelKey, destination: { type: destination } as Destination }])),
);

/** Every code that has one, for the check that they are real. */
export const REMEDIED_CODES: readonly string[] = [...REMEDIES.keys()];

/** By the error's stable code, or by its message when the code is broader than the reason. */
export function remedyFor(error: { readonly code: string; readonly messageKey?: string }): Remedy | undefined {
  return REMEDIES.get(error.code) ?? REMEDIES.get(error.messageKey ?? '');
}
