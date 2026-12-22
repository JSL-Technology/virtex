// Market package — see docs/ARQUITECTURA_MERCADOS.md. Every market has these same files.
import type { MarketTaxes, MarketWithholding } from '../contracts';
import { valueAddedTax } from '../kit/taxes';
import { implemented } from '../kit/coverage';
import { excise } from './taxes/excise';

/**
 * The regimes below are the ones that arise on an ordinary invoice or bill, and on a payment abroad
 * (`FOREIGN_REGIMES`, by the concept the bill states). Withholding on dividends paid to residents
 * and the rates of specific professions are not here: they are not invoice events, and inventing
 * entries for them would put rates in front of a user for transactions a document cannot represent.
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

/**
 * What a payment abroad is for, as the income-tax withholding on it distinguishes (Código
 * Tributario arts. 305, 305-1, 305-2, 306 and 308). Stated on the bill (purchase attribute
 * `foreignWithholdingConcept`); without it nothing is withheld abroad automatically.
 */
const FOREIGN_CONCEPTS = [
  { code: 'GENERAL', label: 'Remesas y otros pagos al exterior sin tasa especial', labelKey: 'localization.do.foreign_concept.general' },
  { code: 'ROYALTIES', label: 'Regalías o derechos de propiedad intelectual (art. 305-1)', labelKey: 'localization.do.foreign_concept.royalties' },
  { code: 'DIGITAL', label: 'Licencias de software, publicidad en línea, uso o almacenamiento de datos (art. 305-2)', labelKey: 'localization.do.foreign_concept.digital' },
  { code: 'FREIGHT', label: 'Fletes y transporte (27 % sobre el 10 % del valor)', labelKey: 'localization.do.foreign_concept.freight' },
  { code: 'DIVIDENDS', label: 'Dividendos (art. 308)', labelKey: 'localization.do.foreign_concept.dividends' },
  { code: 'INTEREST', label: 'Intereses (art. 306)', labelKey: 'localization.do.foreign_concept.interest' },
  { code: 'NOT_SUBJECT', label: 'No sujeto (renta no de fuente dominicana o convenio)', labelKey: 'localization.do.foreign_concept.not_subject' },
] as const;

/** Who withholds on a payment abroad: anyone who pays it from a business (Código Tributario, art. 305). */
const FOREIGN_PAYERS = ['COMPANY', 'WITHHOLDING_AGENT', 'GOVERNMENT', 'INDIVIDUAL'] as const;

/**
 * Income tax withheld on payments abroad. Rates from the DGII's own answers and publication
 * (`docs/fiscal/do-republica-dominicana/_fuentes`, W-16 to W-18; guía «Retenciones ISR ITBIS»,
 * diciembre 2026, archived in `09-normativa-complementaria/`):
 *
 * - 27 % in general (art. 305; Ley 253-12).
 * - 15 % on royalties (art. 305-1) and on software licences, online advertising and the use or
 *   storage of data (art. 305-2), both introduced by Ley 30-26 (arts. 21 and 22) and applied by
 *   the DGII from 01-07-2026; 27 % before.
 * - 30 % on a payment abroad that exceeds RD$1,000 million, in 2026–2028: the transitional rate of
 *   art. 297, párrafo II, to which art. 20 of Ley 30-26 ties the withholding (IR-17 casilla 24).
 *   From the DGII's calendar, 01-07-2026. Only on the general concept: the DGII's answer is about
 *   remittances, and the 15 % concepts carry rates of their own. *Verificar con contabilidad.*
 * - 27 % on 10 % of the freight (2.7 % of the amount), where the carrier has no permanent
 *   establishment in the country (DGII CA4790).
 * - 10 % on dividends (art. 308) and on interest (art. 306); the 5 % of Ley 57-07 is a case the
 *   bill states by override.
 */
const FOREIGN_REGIMES: MarketWithholding['regimes'] = [
  {
    code: 'DO-ISR-27-EXTERIOR',
    kind: 'INCOME',
    rate: 0.27,
    payers: FOREIGN_PAYERS,
    payees: ['FOREIGN'],
    scope: 'ANY',
    foreignConcept: 'GENERAL',
    label: 'ISR retenido 27 % — pagos al exterior',
    legalBasis: 'Código Tributario, art. 305; Ley 253-12',
    effectiveFrom: '2013-01-01',
    effectiveTo: null,
  },
  {
    code: 'DO-ISR-30-EXTERIOR-MAYOR',
    kind: 'INCOME',
    rate: 0.3,
    payers: FOREIGN_PAYERS,
    payees: ['FOREIGN'],
    scope: 'ANY',
    foreignConcept: 'GENERAL',
    minimumBaseAmount: 1_000_000_000,
    label: 'ISR retenido 30 % — pagos al exterior mayores de RD$1.000 millones (2026-2028)',
    legalBasis: 'Ley 30-26, arts. 15 y 20 (Código Tributario, art. 297, párrafo II)',
    effectiveFrom: '2026-07-01',
    effectiveTo: '2028-12-31',
  },
  ...(['ROYALTIES', 'DIGITAL'] as const).flatMap((concept) => [
    {
      code: `DO-ISR-27-EXT-${concept}`,
      kind: 'INCOME' as const,
      rate: 0.27,
      payers: FOREIGN_PAYERS,
      payees: ['FOREIGN' as const],
      scope: 'ANY' as const,
      foreignConcept: concept,
      label: 'ISR retenido 27 % — pagos al exterior (antes de la Ley 30-26)',
      legalBasis: 'Código Tributario, art. 305',
      effectiveFrom: '2013-01-01',
      effectiveTo: '2026-06-30',
    },
    {
      code: `DO-ISR-15-EXT-${concept}`,
      kind: 'INCOME' as const,
      rate: 0.15,
      payers: FOREIGN_PAYERS,
      payees: ['FOREIGN' as const],
      scope: 'ANY' as const,
      foreignConcept: concept,
      label:
        concept === 'ROYALTIES'
          ? 'ISR retenido 15 % — regalías pagadas al exterior'
          : 'ISR retenido 15 % — software, publicidad en línea y datos pagados al exterior',
      legalBasis: concept === 'ROYALTIES' ? 'Código Tributario, art. 305-1 (Ley 30-26, art. 21)' : 'Código Tributario, art. 305-2 (Ley 30-26, art. 22)',
      effectiveFrom: '2026-07-01',
      effectiveTo: null,
    },
  ]),
  {
    code: 'DO-ISR-27-EXT-FLETES',
    kind: 'INCOME',
    // 27 % of a presumed base of 10 % of the freight.
    rate: 0.027,
    payers: FOREIGN_PAYERS,
    payees: ['FOREIGN'],
    scope: 'ANY',
    foreignConcept: 'FREIGHT',
    label: 'ISR retenido 27 % sobre el 10 % — fletes pagados al exterior',
    legalBasis: 'Código Tributario, art. 305; DGII, Comunidad de Ayuda CA4790',
    effectiveFrom: '2013-01-01',
    effectiveTo: null,
  },
  {
    code: 'DO-ISR-10-EXT-DIVIDENDOS',
    kind: 'INCOME',
    rate: 0.1,
    payers: FOREIGN_PAYERS,
    payees: ['FOREIGN'],
    scope: 'ANY',
    foreignConcept: 'DIVIDENDS',
    label: 'ISR retenido 10 % — dividendos pagados al exterior',
    legalBasis: 'Código Tributario, art. 308; Ley 253-12',
    effectiveFrom: '2013-01-01',
    effectiveTo: null,
  },
  {
    code: 'DO-ISR-10-EXT-INTERESES',
    kind: 'INCOME',
    rate: 0.1,
    payers: FOREIGN_PAYERS,
    payees: ['FOREIGN'],
    scope: 'ANY',
    foreignConcept: 'INTEREST',
    label: 'ISR retenido 10 % — intereses pagados al exterior',
    legalBasis: 'Código Tributario, art. 306; Ley 253-12',
    effectiveFrom: '2013-01-01',
    effectiveTo: null,
  },
];

const WITHHOLDING: MarketWithholding = {
  applies: true,
  configurationRequired: false,
  serviceCategories: NG_02_05_SERVICES,
  foreignConcepts: FOREIGN_CONCEPTS,
  regimes: [
    ...FOREIGN_REGIMES,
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
      // The State too: a natural person's service paid by a public institution has its ITBIS
      // withheld in full, not the State's general 30 % (DGII, «Guía técnica: retenciones realizadas
      // por instituciones del Estado», 2026, §4: servicio de fumigación y asesoría contable de una
      // persona física, ITBIS retenido = 100 % del ITBIS facturado).
      payers: ['COMPANY', 'WITHHOLDING_AGENT', 'GOVERNMENT'],
      payees: ['INDIVIDUAL'],
      scope: 'SERVICES',
      label: 'ITBIS retenido 100 % — servicios prestados por persona física',
      // Previously cited as Norma General 02-05 art. 2, which concerns professional services between
      // companies. Verificar con contabilidad/legal.
      legalBasis: 'Norma General 08-2004 (DGII); Reglamento de ITBIS, Decreto 293-11, art. 25, párrafo V; DGII Guía técnica de retenciones del Estado (2026), §4',
      effectiveFrom: '2005-01-01',
      effectiveTo: null,
    },
    {
      // Goods as well as services, and whoever pays: «los contribuyentes, cuando adquieran bienes y
      // servicios por parte de personas físicas que no estén registradas como contribuyentes»
      // (DGII, «Retenciones ISR e ITBIS», 12-2026, archived in 09-normativa-complementaria/).
      code: 'DO-ITBIS-100-COMPRAS',
      kind: 'VAT',
      rate: 1,
      payers: ['COMPANY', 'WITHHOLDING_AGENT', 'GOVERNMENT', 'INDIVIDUAL'],
      payees: ['INDIVIDUAL'],
      payeeRegistration: 'UNREGISTERED',
      scope: 'ANY',
      label: 'ITBIS retenido 100 % — compras a personas no registradas, con comprobante de compras',
      legalBasis: 'Norma General 05-19 (DGII), art. 7, párrafos II y III',
      effectiveFrom: '2019-04-08',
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
      payers: ['COMPANY', 'WITHHOLDING_AGENT'],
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
      payers: ['COMPANY', 'WITHHOLDING_AGENT'],
      payees: ['INDIVIDUAL'],
      scope: 'SERVICES',
      label: 'ISR retenido 15 % — honorarios y servicios de persona física',
      legalBasis: 'Ley 11-92 (Código Tributario), art. 309, párrafo, lit. b, modificado por la Ley 30-26, art. 17',
      effectiveFrom: '2026-07-01',
      effectiveTo: null,
    },
    {
      code: 'DO-ISR-5-ESTADO',
      kind: 'INCOME',
      rate: 0.05,
      payers: ['GOVERNMENT'],
      // Personas físicas y jurídicas (art. 309 lit. e, as rewritten by Ley 30-26, art. 17). The State
      // does NOT apply the 15 % of lit. b to a REGISTERED natural person: DGII Comunidad de Ayuda CA70,
      // edited for Ley 30-26 (audit 2026-12-12, H-06).
      payees: ['COMPANY', 'WITHHOLDING_AGENT', 'INDIVIDUAL'],
      payeeRegistration: 'REGISTERED',
      scope: 'ANY',
      label: 'ISR retenido 5 % — pagos del Estado a proveedores registrados',
      legalBasis: 'Código Tributario, art. 309, lit. e (Ley 253-12; Ley 30-26, art. 17); DGII CA70; DGII Guía técnica de retenciones del Estado (2026), §3.1',
      effectiveFrom: '2013-01-01',
      effectiveTo: null,
      // Ley 32-23, art. 34; Decreto 587-24, art. 44: a State supplier authorised as an electronic
      // issuer is not withheld the 5 % when the operation is invoiced with an accepted e-CF, of any
      // type (DGII Consultas 14-2024, G. L. 4271, and 23-2025, G. L. 4604, archived in
      // 09-normativa-complementaria/). Only this withholding is lifted: the State's 30 % of the ITBIS
      // stays.
      waivedForElectronicPayee: {
        effectiveFrom: '2023-05-16',
        legalBasis: 'Ley 32-23, art. 34; Decreto 587-24, art. 44; DGII Consultas 14-2024 y 23-2025',
      },
    },
    {
      code: 'DO-ISR-10-ESTADO-PF-NO-REG',
      kind: 'INCOME',
      rate: 0.1,
      payers: ['GOVERNMENT'],
      payees: ['INDIVIDUAL'],
      payeeRegistration: 'UNREGISTERED',
      scope: 'ANY',
      label: 'ISR retenido 10 % — pagos del Estado a personas físicas no registradas',
      legalBasis: 'Código Tributario, art. 309, lits. b y f (antes de la Ley 30-26); DGII CA70',
      effectiveFrom: '2013-01-01',
      effectiveTo: '2026-06-30',
    },
    {
      code: 'DO-ISR-15-ESTADO-PF-NO-REG',
      kind: 'INCOME',
      rate: 0.15,
      payers: ['GOVERNMENT'],
      payees: ['INDIVIDUAL'],
      payeeRegistration: 'UNREGISTERED',
      scope: 'ANY',
      label: 'ISR retenido 15 % — pagos del Estado a personas físicas no registradas',
      legalBasis: 'Código Tributario, art. 309, lits. b y f, modificado por la Ley 30-26, art. 17; DGII CA70; DGII Guía técnica de retenciones del Estado (2026), §3.1',
      effectiveFrom: '2026-07-01',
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
  // ISC and the other additional taxes of Table I of the Formato e-CF, by the product's codes
  // (audit 2026-12-12, N-03).
  excise,
  coverage: {
    taxDetermination: implemented('ITBIS 18 % / 16 % / exento'),
    withholding: implemented('ITBIS e ISR retenidos a personas físicas (ISR 15 % desde 01-07-2026, Ley 30-26); pagos del Estado: ITBIS 30 % (100 % en servicios de personas físicas), ISR 5 % a proveedores registrados (personas físicas y jurídicas) dispensado cuando la operación se ampara en un e-CF de cualquier tipo (Ley 32-23 art. 34, Decreto 587-24 art. 44, Consultas DGII 14-2024 y 23-2025), ISR 10 %/15 % a personas físicas no registradas; ITBIS entre sociedades por tipo de servicio (NG 02-05, 07-09, 13-07) con la excepción del e-CF (NG 02-2026), en compras; ISR a pagos al exterior por concepto: 27 %, 15 % regalías y servicios digitales desde 01-07-2026, 30 % sobre RD$1.000 millones (Ley 30-26), fletes, dividendos e intereses'),
  },
};
