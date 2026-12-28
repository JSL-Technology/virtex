// Market package — see docs/ARQUITECTURA_MERCADOS.md. Every market has these same files.
import type { MarketTaxes } from '../contracts';
import { withholdingConfiguredByTenant } from '../kit/taxes';
import { TENANT_CONFIGURED_WITHHOLDING, implemented } from '../kit/coverage';

/** Uruguay: how a sale is taxed. Its consumption-tax rates, with their dates and laws, are rows of `statutory_tax_rates`. */
export const taxes: MarketTaxes = {
  nameKey: 'localization.country_pack.tax_name.vat',
  principalTaxName: 'IVA Básico',
  consumption: { model: 'NATIONAL_RATES' },
  withholding: withholdingConfiguredByTenant(
    'Configura los regímenes de retención que te correspondan y sus tarifas vigentes antes de facturar con retención. Mientras no lo hagas, no se retiene nada automáticamente.',
  ),
  serviceChargeRate: 0,
  coverage: {
    // The national rates the company starts with, validated against the statutory table in force.
    taxDetermination: implemented('IVA básico, mínimo y exento, cada uno a la tasa de la fecha del documento'),
    withholding: TENANT_CONFIGURED_WITHHOLDING,
  },
};
