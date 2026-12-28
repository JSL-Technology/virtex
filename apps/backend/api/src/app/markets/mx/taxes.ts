// Market package — see docs/ARQUITECTURA_MERCADOS.md. Every market has these same files.
import type { MarketTaxes } from '../contracts';
import { withholdingConfiguredByTenant } from '../kit/taxes';
import { TENANT_CONFIGURED_WITHHOLDING, implemented } from '../kit/coverage';

/** Mexico: how a sale is taxed. Its consumption-tax rates, with their dates and laws, are rows of `statutory_tax_rates`. */
export const taxes: MarketTaxes = {
  nameKey: 'localization.country_pack.tax_name.vat',
  principalTaxName: 'IVA',
  consumption: { model: 'NATIONAL_RATES' },
  withholding: withholdingConfiguredByTenant(
    'En México la retención de IVA e ISR depende del tipo de servicio (honorarios, arrendamiento, autotransporte, servicios profesionales) y de si el receptor es persona moral. El CFDI exige declarar cada retención con su impuesto y su base. Configura los supuestos que apliquen a tus operaciones.',
  ),
  serviceChargeRate: 0,
  coverage: {
    taxDetermination: implemented('IVA general, de frontera y tasa cero, cada uno a la tasa de la fecha del documento'),
    withholding: TENANT_CONFIGURED_WITHHOLDING,
  },
};
