import type { EcfItbisRates } from '@virtex/shared/ecf';
import type { EntityManager } from 'typeorm';
import { statutoryTaxesOn } from '../../../localization/contracts/statutory-tax-rates.contract';
import { EcfValidationError } from './ecf-validator.service';

/**
 * The ITBIS the e-CF of a sale made on `date` is written with (audit 2026-11-07, SP-03): the general
 * rate is the document's group 1 and the reduced one its group 2, by their codes in
 * `statutory_tax_rates` and never by which of them is higher.
 */
export async function itbisRatesOn(manager: EntityManager, date: string): Promise<EcfItbisRates> {
  const taxes = (await statutoryTaxesOn(manager, 'DO', date)) ?? [];
  const general = taxes.find((tax) => tax.general);
  if (!general) {
    throw new EcfValidationError([
      { field: 'IndicadorFacturacion', messageKey: 'invoices.no_tax_rate_in_force_on_date', params: { countryCode: 'DO', date } },
    ]);
  }
  return { general: general.rate, reduced: taxes.find((tax) => tax.code === 'ITBIS_REDUCED')?.rate ?? null };
}
