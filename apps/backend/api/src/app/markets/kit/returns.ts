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

/**
 * A return option of kind `AMOUNT`, read as a person types it: digits, thousands commas allowed, a
 * dot before at most two decimals; never negative. Null for anything else — `1.500,00` written the
 * other way round, `-200`, `12abc` — so that a figure added to what the taxpayer pays is never read
 * loosely. The engine checks every `AMOUNT` option with this before a generator sees it, and hands
 * the generator the canonical form (`1500.00`).
 */
export function parseReturnAmount(raw: string | null | undefined): number | null {
  const text = (raw ?? '').trim();
  if (!/^(\d{1,15}|\d{1,3}(,\d{3}){1,4})(\.\d{1,2})?$/.test(text)) return null;
  return Number(text.replace(/,/g, ''));
}

/**
 * A return option of kind `PERCENT`: from 0 to 100, a dot before at most four decimals, with or
 * without its sign. Null for anything else, as with {@link parseReturnAmount}: `6,19` is refused
 * rather than read as 619.
 */
export function parseReturnPercent(raw: string | null | undefined): number | null {
  const text = (raw ?? '').trim().replace(/\s*%$/, '');
  if (!/^\d{1,3}(\.\d{1,4})?$/.test(text)) return null;
  const value = Number(text);
  return value <= 100 ? value : null;
}
