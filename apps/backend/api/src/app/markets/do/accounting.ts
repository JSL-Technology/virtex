// Market package — see docs/ARQUITECTURA_MERCADOS.md. Every market has these same files.
import type { MarketAccounting } from '../contracts';
import { officialRateFeed } from './accounting/official-rates';

/**
 * Dominican Republic: what the market adds to the neutral starting plan. Every name is a starting point a local
 * accountant confirms: it names the institution an account is remitted to, which is a legal fact of
 * the country.
 */
export const accounting: MarketAccounting = {
  statutoryPlanRequired: null,
  segments: null,
  payrollAccounts: {
    pension: 'AFP por Pagar (TSS)',
    health: 'SFS por Pagar (TSS)',
    otherContributions: 'SRL e INFOTEP por Pagar',
    incomeTaxWithheld: 'ISR de Empleados Retenido por Pagar',
    employerContributions: 'Aportes Patronales (TSS/INFOTEP)',
  },
  exciseTaxAccount: 'Impuesto Selectivo al Consumo por Pagar',
  // Ley 16-92, art. 228: the 10 % legal tip on hospitality services.
  serviceChargeAccount: 'Propina Legal por Pagar',
  fiscalGroupingCodes: null,
  exclusiveTerms: [/\bTSS\b/, /\bAFP\b/, /\bSFS\b/, /\bSRL\b/, /INFOTEP/, /Propina Legal/, /ITBIS/, /Selectivo/],
  inflationAccounting: null,
  officialExchangeRates: {
    publisher: 'Banco Central de la República Dominicana',
    quoteCurrency: 'DOP',
    legalBasis: 'Tasa de cambio de referencia de compra del Banco Central, la que la DGII publica para fines fiscales: rige desde el día laborable siguiente.',
    feed: officialRateFeed,
  },
  // Ley 11-92 (Código Tributario), art. 287: three categories, each depreciated on what is left of
  // it at the close of the year. A starting point — verificar con contador local.
  taxDepreciation: {
    authority: 'DGII',
    categories: [
      { code: 'DO-1', nameKey: 'fixed_assets.tax_categories.do_1', method: 'DECLINING_BALANCE', annualRate: 0.05, legalBasis: 'Ley 11-92, art. 287, categoría 1' },
      { code: 'DO-2', nameKey: 'fixed_assets.tax_categories.do_2', method: 'DECLINING_BALANCE', annualRate: 0.25, legalBasis: 'Ley 11-92, art. 287, categoría 2' },
      { code: 'DO-3', nameKey: 'fixed_assets.tax_categories.do_3', method: 'DECLINING_BALANCE', annualRate: 0.15, legalBasis: 'Ley 11-92, art. 287, categoría 3' },
      // Ley 30-26, art. 24 (CT art. 287 e) IX): new industrial machinery and equipment of chapters 84
      // and 85 of the tariff, with a normal life of five years or more and not parts, may depreciate at
      // twice its category's rate. The DGII lists the goods by norma general.
      { code: 'DO-2-ACC', nameKey: 'fixed_assets.tax_categories.do_2_accelerated', method: 'DECLINING_BALANCE', annualRate: 0.5, legalBasis: 'Ley 11-92, art. 287 e) IX (Ley 30-26, art. 24), doble de la categoría 2', conditional: true },
      { code: 'DO-3-ACC', nameKey: 'fixed_assets.tax_categories.do_3_accelerated', method: 'DECLINING_BALANCE', annualRate: 0.3, legalBasis: 'Ley 11-92, art. 287 e) IX (Ley 30-26, art. 24), doble de la categoría 3', conditional: true },
    ],
    caveat: 'fixed_assets.tax_categories.do_caveat',
  },
};
