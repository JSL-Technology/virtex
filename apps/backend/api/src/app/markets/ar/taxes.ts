// Market package — see docs/ARQUITECTURA_MERCADOS.md. Every market has these same files.
import type { MarketTaxes } from '../contracts';
import { withholdingConfiguredByTenant } from '../kit/taxes';
import { TENANT_CONFIGURED_WITHHOLDING, implemented } from '../kit/coverage';

/** Argentina: how a sale is taxed. Its consumption-tax rates, with their dates and laws, are rows of `statutory_tax_rates`. */
export const taxes: MarketTaxes = {
  nameKey: 'localization.country_pack.tax_name.vat',
  principalTaxName: 'IVA',
  consumption: { model: 'NATIONAL_RATES' },
  withholding: withholdingConfiguredByTenant(
    'En Argentina las retenciones de IVA y de Ganancias dependen del régimen en que la AFIP inscribió al pagador y de la condición del beneficiario, y las percepciones de Ingresos Brutos dependen de la jurisdicción. Configura los regímenes en los que estés designado.',
  ),
  serviceChargeRate: 0,
  coverage: {
    taxDetermination: implemented('IVA general, reducido, incrementado y exento, cada uno a la tasa de la fecha del documento; sin detracciones, percepciones ni retenciones especiales'),
    withholding: TENANT_CONFIGURED_WITHHOLDING,
  },
};
