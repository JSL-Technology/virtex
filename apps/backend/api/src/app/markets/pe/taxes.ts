// Market package — see docs/ARQUITECTURA_MERCADOS.md. Every market has these same files.
import type { MarketTaxes } from '../contracts';
import { withholdingConfiguredByTenant } from '../kit/taxes';
import { TENANT_CONFIGURED_WITHHOLDING, implemented } from '../kit/coverage';

/** Peru: how a sale is taxed. Its consumption-tax rates, with their dates and laws, are rows of `statutory_tax_rates`. */
export const taxes: MarketTaxes = {
  nameKey: 'localization.country_pack.tax_name.vat',
  principalTaxName: 'IGV',
  consumption: { model: 'NATIONAL_RATES' },
  withholding: withholdingConfiguredByTenant(
    'En Perú el régimen de retenciones del IGV aplica sólo a los agentes de retención designados por la SUNAT, y las detracciones dependen del bien o servicio y de su código en el Anexo correspondiente. Configura los regímenes que la SUNAT te haya designado.',
  ),
  serviceChargeRate: 0,
  coverage: {
    taxDetermination: implemented('IGV general y exonerado, cada uno a la tasa de la fecha del documento; sin detracciones, percepciones ni retenciones especiales'),
    withholding: TENANT_CONFIGURED_WITHHOLDING,
  },
};
