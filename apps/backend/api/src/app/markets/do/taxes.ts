// Market package — see docs/ARQUITECTURA_MERCADOS.md. Every market has these same files.
import type { MarketTaxes, MarketWithholding } from '../contracts';
import { valueAddedTax } from '../kit/taxes';
import { implemented } from '../kit/coverage';

/**
 * The regimes below are the ones that arise on an ordinary sales invoice. Withholding on
 * dividends, on payments abroad, and the rates that apply to specific professions are not here:
 * they are not sales-invoice events, and inventing entries for them would put rates in front of a
 * user for transactions this document cannot represent.
 *
 * ## 2026 changes (audit 2026-12-10, C-07)
 *
 * - Ley 30-26 (promulgated 18-06-2026) raises the ISR withheld on services of natural persons
 *   (art. 309 of the Código Tributario) from 10 % to 15 % from 01-07-2026: the 10 % regime closes
 *   the day before and a 15 % regime opens. A document is withheld at the rate of its own date.
 *   The figures were taken from DGII answers and secondary sources (the official PDF's text layer
 *   is unreadable): confirm against the Gaceta Oficial.
 * - Norma General 02-2026 (16-09-2026): a company acting as withholding agent does not withhold
 *   the ITBIS of Norma General 02-05 when it pays a company that is an authorised electronic
 *   issuer for an operation covered by an e-CF. That retention between companies (30 % on certain
 *   services) is not in this table — it was never applied automatically — so the exception changes
 *   nothing the product does. A tenant that must still withhold it from a supplier who is NOT an
 *   electronic issuer records it as a stated exception on the bill.
 */
const WITHHOLDING: MarketWithholding = {
  applies: true,
  configurationRequired: false,
  regimes: [
    {
      code: 'DO-ITBIS-100-PF',
      kind: 'VAT',
      rate: 1,
      payers: ['COMPANY', 'WITHHOLDING_AGENT'],
      payees: ['INDIVIDUAL'],
      scope: 'SERVICES',
      label: 'ITBIS retenido 100 % — servicios prestados por persona física',
      // Previously cited as Norma General 02-05 art. 2, which concerns professional services between
      // companies. Verificar con contabilidad/legal.
      legalBasis: 'Norma General 08-2004 (DGII); Reglamento de ITBIS, Decreto 293-11, art. 25',
      effectiveFrom: '2005-01-01',
      effectiveTo: null,
    },
    {
      code: 'DO-ITBIS-30-ESTADO',
      kind: 'VAT',
      rate: 0.3,
      payers: ['GOVERNMENT'],
      scope: 'ANY',
      label: 'ITBIS retenido 30 % — pagos del Estado a proveedores',
      legalBasis: 'Ley 253-12, art. 25; Norma General 07-09 (DGII)',
      effectiveFrom: '2013-01-01',
      effectiveTo: null,
    },
    {
      code: 'DO-ISR-10-SERV-PF',
      kind: 'INCOME',
      rate: 0.1,
      payers: ['COMPANY', 'WITHHOLDING_AGENT', 'GOVERNMENT'],
      payees: ['INDIVIDUAL'],
      scope: 'SERVICES',
      label: 'ISR retenido 10 % — honorarios y servicios de persona física',
      legalBasis: 'Ley 11-92 (Código Tributario), art. 309',
      effectiveFrom: '1992-05-16',
      // Raised to 15 % by Ley 30-26 from 01-07-2026.
      effectiveTo: '2026-06-30',
    },
    {
      code: 'DO-ISR-15-SERV-PF',
      kind: 'INCOME',
      rate: 0.15,
      payers: ['COMPANY', 'WITHHOLDING_AGENT', 'GOVERNMENT'],
      payees: ['INDIVIDUAL'],
      scope: 'SERVICES',
      label: 'ISR retenido 15 % — honorarios y servicios de persona física',
      legalBasis: 'Ley 11-92, art. 309, modificado por la Ley 30-26, art. 17 (confirmar con Gaceta Oficial)',
      effectiveFrom: '2026-07-01',
      effectiveTo: null,
    },
    {
      code: 'DO-ISR-5-ESTADO',
      kind: 'INCOME',
      rate: 0.05,
      payers: ['GOVERNMENT'],
      payees: ['COMPANY', 'WITHHOLDING_AGENT'],
      scope: 'ANY',
      label: 'ISR retenido 5 % — pagos del Estado a personas jurídicas',
      legalBasis: 'Ley 11-92, art. 309, párrafo; Ley 253-12',
      effectiveFrom: '2013-01-01',
      effectiveTo: null,
    },
  ],
};

/** Dominican Republic: how a sale is taxed. Rates are starting points the tenant's accountant confirms. */
export const taxes: MarketTaxes = {
  model: 'NATIONAL_RATES',
  nameKey: 'localization.country_pack.tax_name.itbis',
  principalTaxName: 'ITBIS',
  scheme: {
    configurationRequired: false,
    taxes: [
      valueAddedTax('ITBIS 18%', 18),
      valueAddedTax('ITBIS Tasa Reducida 16%', 16),
      valueAddedTax('ITBIS Exento 0%', 0),
    ],
  },
  withholding: WITHHOLDING,
  serviceChargeRate: 0.1,
  coverage: {
    taxDetermination: implemented('ITBIS 18 % / 16 % / exento'),
    withholding: implemented('ITBIS e ISR retenidos a personas físicas (ISR 15 % desde 01-07-2026, Ley 30-26); retención de ITBIS entre sociedades (NG 02-05 / NG 02-2026) no automatizada'),
  },
};
