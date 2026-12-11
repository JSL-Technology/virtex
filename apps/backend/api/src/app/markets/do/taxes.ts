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
 *   the ITBIS of Norma General 02-05 «y sus modificaciones» (07-09, 13-07) when it pays a company
 *   that is an authorised electronic issuer for an operation invoiced with an e-CF. Every 02-05
 *   regime below carries that waiver; the ones of other instruments (Decreto 293-11 for natural
 *   persons, the State's) do not, as its párrafo says.
 *
 * ## Withholding of ITBIS between companies (Norma General 02-05 and its amendments)
 *
 * Limited to the kinds of service the norm names, which the bill states (`serviceCategories`, the
 * purchase attribute `withholdingServiceCategory`): a service of another kind is not withheld.
 *
 * - 30 % of the ITBIS on liberal professional services (arts. 1–2: engineering, architecture,
 *   accounting, audit, law, computing, administration, design, advisory and consulting) and on the
 *   rental of movable goods (arts. 3–4: equipment other than telephones, machinery, motor
 *   vehicles, goods for events), art. 5.
 * - 100 % on security and surveillance services: Norma General 07-09, which amended arts. 1 and 5.
 * - 100 % on the commissions airlines, hotels and insurers pay to travel agencies and insurance
 *   intermediaries: art. 6 as amended by Norma General 13-07.
 *
 * Neither 07-09 nor 13-07 is in the repository; their content was taken from the DGII's own
 * answers and the press of the time (audit 2026-12-10). Verificar con contabilidad/legal.
 */
/** Norma General 02-2026: the 02-05 withholdings are lifted for e-CF issued by a company. */
const NG_02_2026 = {
  effectiveFrom: '2026-09-16',
  legalBasis: 'Norma General 02-2026 (DGII), artículo único',
} as const;

/** The kinds of service Norma General 02-05 and its amendments withhold on. */
const NG_02_05_SERVICES = [
  { code: 'PROFESSIONAL', label: 'Servicios profesionales liberales (NG 02-05, art. 2)', labelKey: 'localization.withholding_service.professional' },
  { code: 'MOVABLE_RENTAL', label: 'Alquiler de bienes muebles (NG 02-05, art. 4)', labelKey: 'localization.withholding_service.movable_rental' },
  { code: 'SECURITY', label: 'Servicios de seguridad y vigilancia (NG 07-09)', labelKey: 'localization.withholding_service.security' },
  { code: 'COMMISSIONS', label: 'Comisiones de líneas aéreas, hoteles y aseguradoras (NG 13-07)', labelKey: 'localization.withholding_service.commissions' },
] as const;

const BETWEEN_COMPANIES = ['COMPANY', 'WITHHOLDING_AGENT'] as const;

const WITHHOLDING: MarketWithholding = {
  applies: true,
  configurationRequired: false,
  serviceCategories: NG_02_05_SERVICES,
  regimes: [
    {
      code: 'DO-ITBIS-30-PROF',
      kind: 'VAT',
      rate: 0.3,
      payers: BETWEEN_COMPANIES,
      payees: BETWEEN_COMPANIES,
      scope: 'SERVICES',
      serviceCategory: 'PROFESSIONAL',
      label: 'ITBIS retenido 30 % — servicios profesionales entre sociedades',
      legalBasis: 'Norma General 02-05 (DGII), arts. 1, 2 y 5, modificada por la NG 07-09',
      effectiveFrom: '2005-01-17',
      effectiveTo: null,
      waivedForElectronicCompanyPayee: NG_02_2026,
    },
    {
      code: 'DO-ITBIS-30-ALQ',
      kind: 'VAT',
      rate: 0.3,
      payers: BETWEEN_COMPANIES,
      payees: BETWEEN_COMPANIES,
      scope: 'SERVICES',
      serviceCategory: 'MOVABLE_RENTAL',
      label: 'ITBIS retenido 30 % — alquiler de bienes muebles entre sociedades',
      legalBasis: 'Norma General 02-05 (DGII), arts. 3, 4 y 5',
      effectiveFrom: '2005-01-17',
      effectiveTo: null,
      waivedForElectronicCompanyPayee: NG_02_2026,
    },
    {
      code: 'DO-ITBIS-100-SEG',
      kind: 'VAT',
      rate: 1,
      payers: BETWEEN_COMPANIES,
      payees: BETWEEN_COMPANIES,
      scope: 'SERVICES',
      serviceCategory: 'SECURITY',
      label: 'ITBIS retenido 100 % — servicios de seguridad y vigilancia',
      legalBasis: 'Norma General 07-09 (DGII), que modifica los arts. 1 y 5 de la NG 02-05',
      effectiveFrom: '2009-09-01',
      effectiveTo: null,
      waivedForElectronicCompanyPayee: NG_02_2026,
    },
    {
      code: 'DO-ITBIS-100-COM',
      kind: 'VAT',
      rate: 1,
      payers: BETWEEN_COMPANIES,
      payees: BETWEEN_COMPANIES,
      scope: 'SERVICES',
      serviceCategory: 'COMMISSIONS',
      label: 'ITBIS retenido 100 % — comisiones a agencias de viaje y corredores de seguros',
      legalBasis: 'Norma General 02-05 (DGII), art. 6, modificado por la NG 13-07',
      effectiveFrom: '2007-09-01',
      effectiveTo: null,
      waivedForElectronicCompanyPayee: NG_02_2026,
    },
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
  // DGII Consulta 18-2024 (G. L. 3961, 03-05-2024): past thirty days from the sale «la restitución
  // al cliente conllevará únicamente el precio pagado sin incluir el ITBIS»; Consulta 5-2025
  // (G. L. 4894, 12-11-2025): within them the note annuls the ITBIS of what it annuls and carries it.
  // Both in docs/fiscal/do-republica-dominicana/12-declaraciones/.
  creditNoteTaxRefundWindowDays: {
    days: 30,
    legalBasis: 'Reglamento 293-11, arts. 8 y 28; Código Tributario, art. 338, párrafo',
  },
  coverage: {
    taxDetermination: implemented('ITBIS 18 % / 16 % / exento'),
    withholding: implemented('ITBIS e ISR retenidos a personas físicas (ISR 15 % desde 01-07-2026, Ley 30-26); ITBIS entre sociedades por tipo de servicio (NG 02-05, 07-09, 13-07) con la excepción del e-CF (NG 02-2026), en compras'),
  },
};
