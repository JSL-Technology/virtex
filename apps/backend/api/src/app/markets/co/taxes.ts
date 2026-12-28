// Market package — see docs/ARQUITECTURA_MERCADOS.md. Every market has these same files.
import type { MarketTaxes } from '../contracts';
import { withholdingConfiguredByTenant } from '../kit/taxes';
import { TENANT_CONFIGURED_WITHHOLDING, implemented } from '../kit/coverage';

/** Colombia: how a sale is taxed. Its consumption-tax rates, with their dates and laws, are rows of `statutory_tax_rates`. */
export const taxes: MarketTaxes = {
  nameKey: 'localization.country_pack.tax_name.vat',
  principalTaxName: 'IVA',
  consumption: { model: 'NATIONAL_RATES' },
  withholding: withholdingConfiguredByTenant(
    'En Colombia la ReteFuente depende del concepto y de la calidad del beneficiario, la ReteIVA de si el pagador es agente de retención, y la ReteICA de la actividad y del municipio donde se realiza el hecho generador. Configura los conceptos y tarifas que apliquen a tu actividad y a los municipios donde tributas antes de facturar con retención.',
  ),
  serviceChargeRate: 0,
  coverage: {
    taxDetermination: implemented('IVA general, reducido y excluido, cada uno a la tasa de la fecha del documento'),
    withholding: TENANT_CONFIGURED_WITHHOLDING,
  },
};
