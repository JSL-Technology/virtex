import type { ReturnPreparationReport } from '../contracts';
import type { DestinationType, RecordDestinationType } from '@virtex/shared/types';

/** A report a return is prepared from. */
export const preparationReport = (labelKey: string, type: Exclude<DestinationType, RecordDestinationType>): ReturnPreparationReport => ({ labelKey, destination: { type } });

/**
 * Where a market has no return generator, the reports its returns are prepared from: the sales and
 * purchase registers for the consumption-tax return, the ledger for the tax accounts' balances, the
 * trial balance and income statement for the annual return.
 */
export const PREPARE_WITH_LEDGERS: readonly ReturnPreparationReport[] = [
  preparationReport('localization.country_pack.reports.sales_invoices', 'invoices'),
  preparationReport('localization.country_pack.reports.vendor_bills', 'vendor_bills'),
  preparationReport('localization.country_pack.reports.general_ledger', 'general_ledger'),
  preparationReport('localization.country_pack.reports.trial_balance', 'trial_balance'),
  preparationReport('localization.country_pack.reports.income_statement', 'income_statement'),
];
