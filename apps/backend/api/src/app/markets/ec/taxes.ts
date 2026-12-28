// Market package — see docs/ARQUITECTURA_MERCADOS.md. Every market has these same files.
import type { MarketTaxes } from '../contracts';
import { withholdingConfiguredByTenant } from '../kit/taxes';
import { TENANT_CONFIGURED_WITHHOLDING, implemented } from '../kit/coverage';

/** Ecuador: how a sale is taxed. Its consumption-tax rates, with their dates and laws, are rows of `statutory_tax_rates`. */
export const taxes: MarketTaxes = {
  nameKey: 'localization.country_pack.tax_name.vat',
  principalTaxName: 'IVA',
  consumption: { model: 'NATIONAL_RATES' },
  withholding: withholdingConfiguredByTenant(
    'En Ecuador la retención en la fuente de IVA y de Renta depende del tipo de contribuyente del agente de retención y del bien o servicio. Configura los porcentajes vigentes conforme al SRI.',
  ),
  serviceChargeRate: 0,
  coverage: {
    taxDetermination: implemented('IVA general y tarifa cero, cada uno a la tasa de la fecha del documento; sin detracciones, percepciones ni retenciones especiales'),
    withholding: TENANT_CONFIGURED_WITHHOLDING,
  },
};
