import { toPercent } from '../../kit/money';
import { parseReturnAmount, parseReturnPercent } from '../../kit/returns';
import { CREDIT_NOTES, EXPORTS } from '../documents/comprobante-types';
import type {
  MarketReturnFiling,
  MarketReturnOption,
  MarketReturnResult,
  ReturnDataset,
  ReturnFiler,
  ReturnPurchaseRecord,
  ReturnSalesRecord,
} from '../../contracts';
import { isValidDominicanTaxId } from '../identity';
import { rstModalityOf, type RstModality } from '../taxes/simplified-regime';
import { declaredSales } from './declared-sales';
import { digitsOnly, LINE_BREAK, money, round2 } from './formats';
import { corporateIncomeTaxRate } from './income-tax-advances';
import { ir1LiquidatedTax } from './income-tax-ir1';
import { booksOf } from './income-tax-ir2';
import { incomeTypeDigit, typeOf } from './sales-607';

/**
 * The annual return of a taxpayer under the «Régimen Simplificado de Tributación» (RST): a DRAFT of
 * the boxes of its form, typed into the Oficina Virtual (audit 2026-12-18, R-11).
 *
 * One filing, four forms: the modality the company declared (`regimenTributario`) and whether it is
 * a person or a company decide which, as the Oficina Virtual does.
 *
 *   RS1  income, natural persons     scale of art. 296 on 60 % of the income (Decreto 265-19, art. 17)
 *   RS2  income, companies           7 % of the gross income, ISR and ITBIS together (art. 15)
 *   RS3  purchases, both             gross margin on the purchases: ISR on it (art. 19), ITBIS (art. 20)
 *   RS4  agriculture, both           effective rate (TET) on the gross income (art. 21)
 *
 * Boxes and formulas are those of the DGII's four «Instructivo» (April 2026), checked against the
 * worked examples of its «Revista RST», all archived in
 * `docs/fiscal/do-republica-dominicana/12-declaraciones/rst/` (RST-01 to RST-11).
 *
 * Three figures are the DGII's, by economic activity, and are ASKED: the gross margin (NG 07-14,
 * annex D), the share of the margin that bears ITBIS (annex C) and the TET (annex A). The DGII
 * updates them and shows each taxpayer its own in the Oficina Virtual; the product does not hold a
 * table that would go stale unnoticed.
 *
 * Fiscal years 2019 (Decreto 265-19, art. 23) to 2026: Ley 30-26 replaces the scale from 2027, and
 * the DGII has published drafts, not in force, of a new regulation. *Verificar con contador local.*
 */

type RstForm = 'RS1' | 'RS2' | 'RS3' | 'RS4';

const FIRST_YEAR = 2019;
const LAST_YEAR = 2026;

const COMPANY_INCOME_RATE = 0.07;
const PERSON_DEDUCTION = 0.4;
const PERSON_CAPITAL_GAIN_RATE = 0.25;
/** Art. 296 for fiscal years 2017 to 2026: what a person earns free of tax. */
const EXEMPTION = 416_220;

/**
 * The limits to be under the regime, adjusted each year for inflation (Decreto 265-19, arts. 4 and
 * 5): only those of a year whose resolution is archived. 2026: Resolución DDG-AR1-2026-00001, sexto.
 */
const LIMITS: Readonly<Record<number, { income: number; purchases: number }>> = {
  2026: { income: 12_068_181.09, purchases: 55_485_890.09 },
};
/** Over the limit by this much or more, the DGII excludes the taxpayer (art. 13, lit. g). */
const EXCLUSION_EXCESS = 0.05;

/** The form a taxpayer files; null when it is not under the regime. */
export function simplifiedRegimeForm(filer: ReturnFiler): RstForm | null {
  const modality = rstModalityOf(filer.fiscalProfile);
  return modality ? formOf(modality, isPerson(filer)) : null;
}

function formOf(modality: RstModality, person: boolean): RstForm {
  if (modality === 'PURCHASES') return 'RS3';
  if (modality === 'AGRICULTURE') return 'RS4';
  return person ? 'RS1' : 'RS2';
}

/** A person's RNC is its cédula, of eleven digits; a company's has nine. */
function isPerson(filer: ReturnFiler): boolean {
  return digitsOnly(filer.taxId).length === 11;
}

interface RstOption {
  readonly name: string;
  readonly labelKey: string;
  readonly kind: 'AMOUNT' | 'PERCENT';
  readonly forms: readonly RstForm[];
  readonly required?: boolean;
  /** Only a natural person has it. */
  readonly person?: true;
}

const RST_OPTIONS = [
  { name: 'margenBruto', labelKey: 'returns.do.option.rst_gross_margin', kind: 'PERCENT', forms: ['RS3'], required: true },
  { name: 'porcentajeGravadoItbis', labelKey: 'returns.do.option.rst_itbis_share', kind: 'PERCENT', forms: ['RS3'], required: true },
  { name: 'tasaEfectiva', labelKey: 'returns.do.option.rst_effective_rate', kind: 'PERCENT', forms: ['RS4'], required: true },
  { name: 'ventasNoAgropecuarias', labelKey: 'returns.do.option.rst_non_agricultural_sales', kind: 'AMOUNT', forms: ['RS4'] },
  { name: 'otrasCompras', labelKey: 'returns.do.option.rst_other_purchases', kind: 'AMOUNT', forms: ['RS3'] },
  { name: 'comprasSubasta', labelKey: 'returns.do.option.rst_auction_purchases', kind: 'AMOUNT', forms: ['RS3'] },
  { name: 'gananciaCapital', labelKey: 'returns.do.option.rst_capital_gain', kind: 'AMOUNT', forms: ['RS1', 'RS2', 'RS3', 'RS4'] },
  { name: 'salarios', labelKey: 'returns.do.option.rst_salaries', kind: 'AMOUNT', forms: ['RS1', 'RS3', 'RS4'], person: true },
  { name: 'ingresosExentos', labelKey: 'returns.do.option.rst_exempt_income', kind: 'AMOUNT', forms: ['RS1'] },
  { name: 'interesesFinancieros', labelKey: 'returns.do.option.rst_interest', kind: 'AMOUNT', forms: ['RS1', 'RS2', 'RS4'] },
  { name: 'dividendos', labelKey: 'returns.do.option.rst_dividends', kind: 'AMOUNT', forms: ['RS1', 'RS2', 'RS4'] },
  { name: 'exencionUsada', labelKey: 'returns.do.option.rst_exemption_used', kind: 'AMOUNT', forms: ['RS1'] },
  { name: 'gastosEducativos', labelKey: 'returns.do.option.rst_education', kind: 'AMOUNT', forms: ['RS1'] },
  { name: 'ajusteEmpleadores', labelKey: 'returns.do.option.rst_employer_adjustment', kind: 'AMOUNT', forms: ['RS1', 'RS3', 'RS4'], person: true },
  { name: 'anticiposPagados', labelKey: 'returns.do.option.rst_advances_paid', kind: 'AMOUNT', forms: ['RS1', 'RS2', 'RS3', 'RS4'] },
  { name: 'otrasRetenciones', labelKey: 'returns.do.option.rst_other_withholdings', kind: 'AMOUNT', forms: ['RS1', 'RS3', 'RS4'] },
] as const satisfies readonly RstOption[];

type RstOptionName = (typeof RST_OPTIONS)[number]['name'];

function optionConcerns(option: RstOption, filer: ReturnFiler): boolean {
  const form = simplifiedRegimeForm(filer);
  return form !== null && option.forms.includes(form) && (!option.person || isPerson(filer));
}

/** One box of a form, as the draft writes it: number, name, value and where the value comes from. */
type Row = readonly [box: number, label: string, value: number, source: string];
/** A title above its boxes. */
type Section = readonly [title: string, rows: readonly Row[]];

interface Draft {
  readonly title: string;
  readonly sections: readonly Section[];
  /** Before surcharges: what the instalments divide. */
  readonly due: number;
  readonly instalments: readonly string[];
  readonly warnings: readonly string[];
}

const BOOKS = 'Comprobantes del ejercicio';
const STATED = 'Lo indicas';
const COMPUTED = 'Cálculo';
const RECEIPTS = 'Cobros registrados';

export const simplifiedRegimeReturn: MarketReturnFiling = {
  code: 'RST',
  labelKey: 'returns.do.rst',
  periodicity: 'ANNUAL',
  // The regime's fiscal year is the calendar year (Decreto 265-19, art. 6, lit. c).
  closingMonths: [12],
  mediaType: 'text/plain; charset=utf-8',
  extension: 'txt',
  tracked: false,
  concerns: (filer) => simplifiedRegimeForm(filer) !== null,
  options: RST_OPTIONS.map(
    (option: RstOption): MarketReturnOption => ({
      name: option.name,
      labelKey: option.labelKey,
      kind: option.kind,
      ...(option.required ? { required: true } : {}),
      concerns: (filer) => optionConcerns(option, filer),
    }),
  ),
  async build(dataset: ReturnDataset, options: Readonly<Record<string, string>> = {}): Promise<MarketReturnResult> {
    const form = simplifiedRegimeForm(dataset.filer);
    if (!form) return { refusal: { messageKey: 'returns.do.rst_not_under_regime' } };
    const id = digitsOnly(dataset.filer.taxId);
    if (!isValidDominicanTaxId(id)) {
      return { refusal: { messageKey: 'returns.do.rst_tax_id_invalid', params: { taxId: dataset.filer.taxId || '—' } } };
    }
    const year = dataset.period.year;
    if (year < FIRST_YEAR || year > LAST_YEAR) {
      return { refusal: { messageKey: 'returns.do.rst_year_not_covered', params: { year, first: FIRST_YEAR, last: LAST_YEAR } } };
    }

    const person = isPerson(dataset.filer);
    const stated = statedOptions(options);
    const facts = await yearFacts(dataset);
    if (form === 'RS4' && stated.ventasNoAgropecuarias > facts.income.goods) {
      return {
        refusal: {
          messageKey: 'returns.do.rst_non_agricultural_exceeds_sales',
          params: { stated: stated.ventasNoAgropecuarias, sales: facts.income.goods },
        },
      };
    }
    const draft = DRAFTS[form]({ stated, facts, person, year, itbis: await dataset.generalTaxRate() });

    const lines = [
      `BORRADOR RST-${form} ${year} — ${person ? 'Cédula' : 'RNC'} ${id} — ejercicio ${dataset.period.from} al ${dataset.period.to}`,
      draft.title,
      'No es un archivo de la DGII: las cifras se digitan en la Oficina Virtual (Declaraciones Juradas > Declaración RST), a más tardar el último día laborable de febrero del año siguiente.',
      'Casilla|Concepto|Valor|Origen',
      ...draft.sections.flatMap(([title, rows]) => [
        '',
        title,
        ...rows.map(([box, label, value, source]) => `${box}|${label}|${money(value)}|${source}`),
      ]),
      '',
      'CUOTAS (Decreto 265-19, art. 22), sin recargos ni intereses',
      ...instalments(draft.due, draft.instalments, year + 1),
      '',
      'AVISOS',
      ...draft.warnings.map((warning) => `- ${warning}`),
      ...facts.warnings.map((warning) => `- ${warning}`),
      ...unstated(options, dataset.filer),
      ...STANDING_NOTES.map((note) => `- ${note}`),
    ];
    return { file: lines.join(LINE_BREAK), records: 1 };
  },
  fileName: (period, context) => {
    const form = context ? simplifiedRegimeForm(context.filer) : null;
    return `${form ? `RST-${form}` : 'RST'}_borrador_${period.year}.txt`;
  },
};

const STANDING_NOTES: readonly string[] = [
  'Recargos, intereses y «pago a cuenta» son casillas que solo completa la DGII: el borrador no las calcula.',
  'Las retenciones de ISR se acreditan a este ejercicio, pero no generan un crédito para los siguientes (Decreto 265-19, art. 22, párrafo V).',
  'Los formularios son los de abril de 2026. La DGII publicó en septiembre de 2026 proyectos para reemplazar el reglamento del RST; no están vigentes y el borrador no los aplica.',
];

interface DraftInput {
  readonly stated: Record<RstOptionName, number>;
  readonly facts: YearFacts;
  readonly person: boolean;
  readonly year: number;
  /** The ITBIS in force when the fiscal year closed. */
  readonly itbis: number;
}

const DRAFTS: Readonly<Record<RstForm, (input: DraftInput) => Draft>> = { RS1: rs1, RS2: rs2, RS3: rs3, RS4: rs4 };

const TWO_INSTALMENTS = ['En la fecha límite de la declaración (último día laborable de febrero)', 'Último día laborable de agosto'];
const FOUR_INSTALMENTS = ['Último día laborable de marzo', 'Último día laborable de junio', 'Último día laborable de septiembre', 'Último día laborable de diciembre'];

/** RS1: income, natural persons. */
function rs1({ stated, facts, year }: DraftInput): Draft {
  const { income, withheld } = facts;
  const warnings: string[] = [];
  const box8 = round2(income.goods + income.services + income.rentals + income.servicesAbroad + income.other);
  const box13 = round2(stated.salarios + stated.ingresosExentos + stated.interesesFinancieros + stated.dividendos);
  const box14 = stated.gananciaCapital;
  const box15 = round2(box8 + box13 + box14);
  const box16 = round2(box8 * (1 - PERSON_DEDUCTION));
  if (stated.exencionUsada > EXEMPTION) {
    warnings.push(`La exención que indicas como usada en tus salarios (${money(stated.exencionUsada)}) supera la del ejercicio (${money(EXEMPTION)}): se toma esta.`);
  }
  const box17 = round2(Math.max(0, EXEMPTION - stated.exencionUsada));
  // Box 18: at most 10 % of (16 − 17) and 25 % of the exención (Ley 179-09, as the form states it).
  const cap = round2(Math.min(Math.max(0, box16 - box17) * 0.1, EXEMPTION * 0.25));
  const box18 = Math.min(stated.gastosEducativos, cap);
  if (stated.gastosEducativos > cap) {
    warnings.push(`Los gastos educativos que indicas (${money(stated.gastosEducativos)}) superan el tope de la casilla 18: 10 % de las casillas 16 − 17 y 25 % de la exención contributiva. Se toma ${money(cap)}.`);
  }
  const box19 = round2(Math.max(0, box16 - box17 - box18));
  // The scale's brackets count from the exención: what box 17 left out is added back to find the
  // bracket. With the exención spent on salaries, the income is taxed from its first peso at 15 %.
  const box20 = personScale(round2(box19 + EXEMPTION));
  const box21 = round2(box14 * PERSON_CAPITAL_GAIN_RATE);
  const box22 = stated.ajusteEmpleadores;
  const box23 = round2(box20 + box21 + box22);
  const box24 = stated.anticiposPagados;
  const box25 = round2(withheld.incomeTaxOthers + stated.otrasRetenciones);
  const box26 = withheld.incomeTaxState;
  const box28 = round2(Math.max(0, box23 - box24 - box25 - box26));

  warnings.push(...limitWarnings('income', box15, year));
  if (facts.taxNotWithheld > 0) {
    warnings.push(
      `Facturaste ${money(facts.taxNotWithheld)} de ITBIS que tus clientes no te retuvieron. Esta modalidad es para operaciones exentas o con el 100 % del ITBIS retenido (Decreto 265-19, art. 16; DGII, Consulta 1-2024): el RS1 no tiene casilla para pagarlo. Consúltalo con la DGII antes de declarar.`,
    );
  }
  if (income.rentalsWithheld > 0) {
    warnings.push(
      `La casilla 3 incluye ${money(income.rentalsWithheld)} de alquileres con ISR retenido. Desde el 1 de julio de 2026 esa retención es pago único y definitivo (Código Tributario, art. 309, por la Ley 30-26), y lo que tributa así no entra en la renta del RST (Decreto 265-19, art. 17, párrafo II): sácalos de la casilla 3, y su retención de la 25, si te los retuvieron desde esa fecha.`,
    );
  }
  warnings.push('Los honorarios y las comisiones están en la casilla 2, porque el producto no los distingue de otros servicios: pásalos a la 4 y la 5. El impuesto no cambia.');

  return {
    title: 'Declaración jurada del RST por ingresos, personas físicas (Formulario RST-RS1)',
    sections: [
      ['II. INGRESOS SUJETOS A ESTE RÉGIMEN', [
        [1, 'Ingresos por ventas', income.goods, BOOKS],
        [2, 'Ingresos por servicios', income.services, BOOKS],
        [3, 'Ingresos por alquiler', income.rentals, BOOKS],
        [4, 'Ingresos por honorarios profesionales', 0, 'Ver la casilla 2'],
        [5, 'Ingresos por comisiones', 0, 'Ver la casilla 2'],
        [6, 'Ingresos por servicios al extranjero', income.servicesAbroad, BOOKS],
        [7, 'Otros ingresos', income.other, BOOKS],
        [8, 'Total de ingresos sujetos (1 a 7)', box8, COMPUTED],
      ]],
      ['III. INGRESOS NO SUJETOS A ESTE RÉGIMEN', [
        [9, 'Ingresos por salarios', stated.salarios, STATED],
        [10, 'Ingresos exentos', stated.ingresosExentos, STATED],
        [11, 'Intereses de entidades financieras', stated.interesesFinancieros, STATED],
        [12, 'Dividendos', stated.dividendos, STATED],
        [13, 'Total de ingresos no sujetos (9 a 12)', box13, COMPUTED],
      ]],
      ['IV y V. GANANCIA DE CAPITAL Y TOTAL', [
        [14, 'Ganancia de capital', box14, STATED],
        [15, 'Total general de los ingresos (8+13+14)', box15, COMPUTED],
      ]],
      ['VI. BASE IMPONIBLE', [
        [16, 'Renta neta sujeta a este régimen (60 % de 8)', box16, COMPUTED],
        [17, 'Exención contributiva disponible', box17, COMPUTED],
        [18, 'Deducción por gastos educativos', box18, STATED],
        [19, 'Renta neta imponible (16−17−18)', box19, COMPUTED],
      ]],
      ['VII. LIQUIDACIÓN', [
        [20, 'Impuesto del RST (escala del art. 296)', box20, COMPUTED],
        [21, 'Impuesto sobre la ganancia de capital (25 % de 14)', box21, COMPUTED],
        [22, 'Ajuste positivo por ISR no retenido por empleadores', box22, STATED],
        [23, 'Impuesto liquidado (20+21+22)', box23, COMPUTED],
        [24, 'Anticipos pagados', box24, STATED],
        [25, 'Retenciones de ISR de terceros no estatales', box25, `${RECEIPTS} y lo que indicas`],
        [26, 'Retenciones de ISR del Estado', box26, RECEIPTS],
        [28, 'Diferencia a pagar (23−24−25−26)', box28, COMPUTED],
      ]],
    ],
    due: box28,
    instalments: TWO_INSTALMENTS,
    warnings,
  };
}

/** RS2: income, companies. */
function rs2({ stated, facts, year }: DraftInput): Draft {
  const { income, withheld } = facts;
  const warnings: string[] = [];
  const box7 = round2(income.goods + income.services + income.rentals + income.servicesAbroad + income.other);
  const box10 = round2(stated.interesesFinancieros + stated.dividendos);
  const box11 = stated.gananciaCapital;
  const box12 = round2(box7 + box10 + box11);
  const box13 = round2(box7 * COMPANY_INCOME_RATE);
  const box14 = round2(box11 * corporateIncomeTaxRate(year, box12));
  const box15 = round2(box13 + box14);
  const box16 = stated.anticiposPagados;
  const box17 = withheld.incomeTaxState;
  const box19 = round2(Math.max(0, box15 - box16 - box17));

  warnings.push(...limitWarnings('income', box12, year));
  if (withheld.incomeTaxOthers > 0) {
    warnings.push(`Clientes no estatales te retuvieron ${money(withheld.incomeTaxOthers)} de ISR: el RS2 solo tiene casilla para las retenciones del Estado (17). Consulta con la DGII cómo acreditarlas.`);
  }
  if (withheld.taxOthers + withheld.taxState > 0) {
    warnings.push(`Te retuvieron ${money(withheld.taxOthers + withheld.taxState)} de ITBIS: el 7 % ya incluye el ITBIS (Decreto 265-19, art. 15) y el RS2 no tiene casilla para descontar esa retención.`);
  }
  warnings.push('Las comisiones están en la casilla 2, porque el producto no las distingue de otros servicios: pásalas a la 4. El impuesto no cambia.');

  return {
    title: 'Declaración jurada del RST por ingresos, personas jurídicas (Formulario RST-RS2)',
    sections: [
      ['II. INGRESOS SUJETOS A ESTE RÉGIMEN', [
        [1, 'Ingresos por ventas', income.goods, BOOKS],
        [2, 'Ingresos por servicios', income.services, BOOKS],
        [3, 'Ingresos por alquileres', income.rentals, BOOKS],
        [4, 'Ingresos por comisiones', 0, 'Ver la casilla 2'],
        [5, 'Ingresos por servicios al extranjero', income.servicesAbroad, BOOKS],
        [6, 'Otros ingresos', income.other, BOOKS],
        [7, 'Total de ingresos sujetos (1 a 6)', box7, COMPUTED],
      ]],
      ['III. INGRESOS NO SUJETOS A ESTE RÉGIMEN', [
        [8, 'Intereses de entidades financieras', stated.interesesFinancieros, STATED],
        [9, 'Dividendos', stated.dividendos, STATED],
        [10, 'Total de ingresos no sujetos (8+9)', box10, COMPUTED],
      ]],
      ['IV y V. GANANCIA DE CAPITAL Y TOTAL', [
        [11, 'Ganancia de capital', box11, STATED],
        [12, 'Total general de los ingresos (7+10+11)', box12, COMPUTED],
      ]],
      ['VI. LIQUIDACIÓN', [
        [13, 'Impuesto del RST (7 % de 7; incluye ISR e ITBIS)', box13, COMPUTED],
        [14, 'Impuesto sobre la ganancia de capital (27 % de 11)', box14, COMPUTED],
        [15, 'Impuesto liquidado (13+14)', box15, COMPUTED],
        [16, 'Anticipos pagados', box16, STATED],
        [17, 'Retenciones de ISR del Estado', box17, RECEIPTS],
        [19, 'Diferencia a pagar (15−16−17)', box19, COMPUTED],
      ]],
    ],
    due: box19,
    instalments: FOUR_INSTALMENTS,
    warnings,
  };
}

/** RS3: purchases, persons and companies. The DGII prepares it as a proposal to accept or reject. */
function rs3({ stated, facts, person, year, itbis }: DraftInput): Draft {
  const { income, purchases, withheld } = facts;
  const warnings: string[] = [];
  const box1 = purchases.goods;
  const box2 = purchases.imports;
  const box3 = purchases.services;
  const box4 = round2(box1 + box2 + box3);
  const box5 = stated.otrasCompras;
  const box6 = stated.comprasSubasta;
  const box7 = round2(box4 + box5 + box6 - box3);
  const box8 = stated.margenBruto;
  const box9 = round2(box7 * (1 + box8 / 100));
  const box10 = round2(income.services + income.servicesAbroad + income.rentals);
  const box11 = round2(box9 + box10);
  const box12 = round2(box11 - box7);
  const box14 = stated.gananciaCapital;
  const box15 = round2((box12 * stated.porcentajeGravadoItbis) / 100);
  const companyRate = corporateIncomeTaxRate(year, box11);
  const box16 = person ? personScaleWithoutExemption(box12) : round2(box12 * companyRate);
  const box17 = round2(box15 * itbis);
  const box18 = round2(box14 * (person ? PERSON_CAPITAL_GAIN_RATE : companyRate));
  const box19 = stated.ajusteEmpleadores;
  const box20 = round2(box16 + box17 + box18 + box19);
  const box21 = stated.anticiposPagados;
  const box22 = round2(withheld.incomeTaxOthers + stated.otrasRetenciones);
  // The form's box takes both taxes the State withheld (Instructivo RS3, box 23).
  const box23 = round2(withheld.incomeTaxState + withheld.taxState);
  const box25 = round2(Math.max(0, box20 - box21 - box22 - box23));

  warnings.push(...limitWarnings('purchases', box7, year));
  warnings.push(
    'La DGII prepara el RS3 como una propuesta, con las compras que le reportaron terceros: compara este borrador con ella y acéptala o recházala. Quien la rechaza queda sujeto a estimación de oficio en el régimen ordinario (Norma General 04-22, arts. 12 y 13).',
    `La casilla 3 lleva todas las compras de servicios (${money(box3)}): las de bienes que no guardan relación con tus ventas también van ahí y no en la 1.`,
    'Farmacias: el ITBIS se liquida sobre el 25 % del margen; comercios que venden sobre todo alimentos, sobre el 60 % (Decreto 265-19, art. 20, párrafo).',
  );
  // Sales identified at more than 10 % over the estimate may exclude the taxpayer (art. 13, lit. h).
  const sold = round2(income.goods);
  if (box9 > 0 && sold > round2(box9 * 1.1)) {
    warnings.push(`Tus ventas de bienes facturadas (${money(sold)}) superan en más de 10 % los ingresos estimados de la casilla 9 (${money(box9)}): es una causa de exclusión del régimen (Decreto 265-19, art. 13, lit. h).`);
  }
  if (withheld.taxOthers > 0) {
    warnings.push(`Clientes no estatales te retuvieron ${money(withheld.taxOthers)} de ITBIS: el RS3 no tiene casilla para esa retención. Consulta con la DGII cómo acreditarla.`);
  }

  return {
    title: 'Declaración jurada del RST por compras (Formulario RST-RS3)',
    sections: [
      ['II. COMPRAS (sin ITBIS)', [
        [1, 'Compras registradas sujetas a este régimen', box1, 'Compras del ejercicio: bienes'],
        [2, 'Importaciones', box2, 'Compras de bienes a proveedores del exterior'],
        [3, 'Compras registradas no sujetas (bancos, servicios básicos, etc.)', box3, 'Compras del ejercicio: servicios'],
        [4, 'Total de compras e importaciones registradas (1+2+3)', box4, COMPUTED],
        [5, 'Otras compras e importaciones (Anexo A)', box5, STATED],
        [6, 'Compras en subasta', box6, STATED],
        [7, 'Total de compras sujetas (4+5+6−3)', box7, COMPUTED],
      ]],
      ['III y IV. MARGEN Y BASE IMPONIBLE', [
        [8, 'Margen bruto de comercialización, % (Norma General 07-14, Anexo D)', box8, STATED],
        [9, 'Ingresos estimados (7 más el margen)', box9, COMPUTED],
        [10, 'Otros ingresos (honorarios, alquileres y comisiones)', box10, BOOKS],
        [11, 'Total de ingresos sujetos (9+10)', box11, COMPUTED],
        [12, 'Renta neta imponible (11−7)', box12, COMPUTED],
      ]],
      ['V, VI y VII. NO SUJETOS, GANANCIA DE CAPITAL Y BASE DEL ITBIS', [
        [13, 'Ingresos por salarios', stated.salarios, STATED],
        [14, 'Ganancia de capital', box14, STATED],
        [15, `Base gravada de ITBIS (${stated.porcentajeGravadoItbis} % de 12; Norma General 07-14, Anexo C)`, box15, COMPUTED],
      ]],
      ['VIII. LIQUIDACIÓN', [
        [16, person ? 'Impuesto Sobre la Renta (15 %, 20 % o 25 %, sin exención contributiva)' : `Impuesto Sobre la Renta (${toPercent(companyRate)} % de 12)`, box16, COMPUTED],
        [17, `ITBIS a pagar (${toPercent(itbis)} % de 15)`, box17, COMPUTED],
        [18, `Impuesto sobre la ganancia de capital (${toPercent(person ? PERSON_CAPITAL_GAIN_RATE : companyRate)} % de 14)`, box18, COMPUTED],
        [19, 'Ajuste positivo por ISR no retenido por empleadores', box19, STATED],
        [20, 'Impuesto liquidado (16 a 19)', box20, COMPUTED],
        [21, 'Anticipos pagados', box21, STATED],
        [22, 'Retenciones de ISR de terceros no estatales', box22, `${RECEIPTS} y lo que indicas`],
        [23, 'Retenciones del Estado (ITBIS e ISR)', box23, RECEIPTS],
        [25, 'Diferencia a pagar (20−21−22−23)', box25, COMPUTED],
      ]],
    ],
    due: box25,
    instalments: FOUR_INSTALMENTS,
    warnings,
  };
}

/** RS4: agriculture, persons and companies. */
function rs4({ stated, facts, person, year }: DraftInput): Draft {
  const { income, withheld } = facts;
  const warnings: string[] = [];
  const box1 = round2(income.goods - stated.ventasNoAgropecuarias);
  const box5 = round2(stated.salarios + stated.interesesFinancieros + stated.dividendos);
  const box9 = round2(stated.ventasNoAgropecuarias + income.other);
  const box10 = round2(income.services + income.servicesAbroad);
  const box11 = round2(income.rentals + box9 + box10);
  const box12 = stated.gananciaCapital;
  const box13 = round2(box1 + box5 + box11 + box12);
  const companyRate = corporateIncomeTaxRate(year, box13);
  const box14 = round2((box1 * stated.tasaEfectiva) / 100);
  const box15 = person ? personScaleWithoutExemption(box11) : round2(box11 * companyRate);
  const box16 = round2(box12 * (person ? PERSON_CAPITAL_GAIN_RATE : companyRate));
  const box17 = stated.ajusteEmpleadores;
  const box18 = round2(box14 + box15 + box16 + box17);
  const box19 = stated.anticiposPagados;
  const box20 = round2(withheld.incomeTaxOthers + stated.otrasRetenciones);
  // The form's box takes both taxes the State withheld (Instructivo RS4, box 21).
  const box21 = round2(withheld.incomeTaxState + withheld.taxState);
  const box23 = round2(Math.max(0, box18 - box19 - box20 - box21));

  warnings.push(...limitWarnings('income', box13, year));
  warnings.push(
    'Todas tus ventas de bienes van como agropecuarias (casilla 1), menos las que indicas como no agropecuarias (casilla 9).',
    'Los honorarios y las comisiones están en la casilla 10, porque el producto no los distingue de otros servicios: pásalos a la 7 y la 8. El impuesto no cambia.',
  );
  if (person && box11 > 0) {
    warnings.push('La casilla 15 aplica la escala sin exención contributiva: el formulario no tiene casilla para ella y el instructivo no la menciona. Compárala con la que calcula la Oficina Virtual.');
  }

  return {
    title: 'Declaración jurada del RST del sector agropecuario (Formulario RST-RS4)',
    sections: [
      ['II. INGRESOS SUJETOS A ESTE RÉGIMEN', [[1, 'Ingresos por actividad agropecuaria', box1, BOOKS]]],
      ['III. INGRESOS NO SUJETOS A ESTE RÉGIMEN', [
        [2, 'Ingresos por salarios', stated.salarios, STATED],
        [3, 'Intereses de entidades financieras', stated.interesesFinancieros, STATED],
        [4, 'Dividendos', stated.dividendos, STATED],
        [5, 'Total de ingresos no sujetos (2+3+4)', box5, COMPUTED],
      ]],
      ['IV. INGRESOS POR ACTIVIDAD NO AGROPECUARIA', [
        [6, 'Ingresos por alquileres', income.rentals, BOOKS],
        [7, 'Ingresos por honorarios profesionales', 0, 'Ver la casilla 10'],
        [8, 'Ingresos por comisiones', 0, 'Ver la casilla 10'],
        [9, 'Ingresos por ventas no agropecuarias', box9, STATED],
        [10, 'Ingresos por servicios no agropecuarios', box10, BOOKS],
        [11, 'Total por actividad no agropecuaria (6 a 10)', box11, COMPUTED],
      ]],
      ['V y VI. GANANCIA DE CAPITAL Y TOTAL', [
        [12, 'Ganancia de capital', box12, STATED],
        [13, 'Total general de los ingresos (1+5+11+12)', box13, COMPUTED],
      ]],
      ['VII. LIQUIDACIÓN', [
        [14, `Impuesto del RST (TET de ${stated.tasaEfectiva} % sobre 1; Norma General 07-14, Anexo A)`, box14, COMPUTED],
        [15, person ? 'Impuesto por actividad no agropecuaria (15 %, 20 % o 25 % de 11)' : 'Impuesto por actividad no agropecuaria (27 % de 11)', box15, COMPUTED],
        [16, `Impuesto sobre la ganancia de capital (${person ? '25' : '27'} % de 12)`, box16, COMPUTED],
        [17, 'Ajuste positivo por ISR no retenido por empleadores', box17, STATED],
        [18, 'Impuesto liquidado (14 a 17)', box18, COMPUTED],
        [19, 'Anticipos pagados', box19, STATED],
        [20, 'Retenciones de ISR de terceros no estatales', box20, `${RECEIPTS} y lo que indicas`],
        [21, 'Retenciones del Estado (ITBIS e ISR)', box21, RECEIPTS],
        [23, 'Diferencia a pagar (18−19−20−21)', box23, COMPUTED],
      ]],
    ],
    due: box23,
    instalments: TWO_INSTALMENTS,
    warnings,
  };
}

/**
 * The scale of art. 296 for fiscal years 2017 to 2026, as the RS1's own instructions print it, on
 * an annual income that still holds the exención.
 */
export function personScale(income: number): number {
  if (income <= EXEMPTION) return 0;
  if (income <= 624_329) return round2((income - EXEMPTION) * 0.15);
  if (income <= 867_123) return round2(31_216 + (income - 624_329) * 0.2);
  return round2(79_776 + (income - 867_123) * 0.25);
}

/** The same brackets from the first peso: under the RST by purchases there is no exención (Revista RST). */
function personScaleWithoutExemption(income: number): number {
  return ir1LiquidatedTax(income, false);
}

function instalments(due: number, dates: readonly string[], year: number): string[] {
  const share = round2(due / dates.length);
  return dates.map((date, index) => {
    // The last one takes the cents the division leaves.
    const amount = index === dates.length - 1 ? round2(due - share * (dates.length - 1)) : share;
    return `${index + 1}.ª|${date} de ${year}|${money(amount)}`;
  });
}

function limitWarnings(kind: 'income' | 'purchases', amount: number, year: number): string[] {
  const what = kind === 'income' ? 'ingresos' : 'compras';
  const limit = LIMITS[year]?.[kind];
  if (limit === undefined) return [`El límite de ${what} del RST para ${year} no se comprueba aquí: el producto no tiene la resolución de ese ejercicio.`];
  if (amount <= limit) return [];
  const excluded = amount >= round2(limit * (1 + EXCLUSION_EXCESS));
  return [
    `Tus ${what} (${money(amount)}) superan el límite del RST para ${year} (${money(limit)}; Resolución DDG-AR1-2026-00001).${
      excluded
        ? ' El exceso es de 5 % o más: la DGII excluye del régimen y el ejercicio se declara por el ordinario (Decreto 265-19, art. 13, lit. g y párrafo).'
        : ' El exceso es menor de 5 %, el margen a partir del cual la DGII excluye (Decreto 265-19, art. 13, lit. g).'
    }`,
  ];
}

interface YearFacts {
  readonly income: {
    readonly goods: number;
    readonly services: number;
    readonly servicesAbroad: number;
    readonly rentals: number;
    readonly other: number;
    /** Of the rentals, those a customer withheld income tax from. */
    readonly rentalsWithheld: number;
  };
  readonly purchases: { readonly goods: number; readonly services: number; readonly imports: number };
  readonly withheld: {
    readonly incomeTaxState: number;
    readonly incomeTaxOthers: number;
    readonly taxState: number;
    readonly taxOthers: number;
  };
  /** ITBIS billed in the year that no customer withheld. */
  readonly taxNotWithheld: number;
  readonly warnings: readonly string[];
}

/** What the year's own documents say, once for the four forms. */
async function yearFacts(dataset: ReturnDataset): Promise<YearFacts> {
  const [allSales, received, abroad, suffered, accounts] = await Promise.all([
    dataset.sales(),
    dataset.purchases(),
    dataset.foreignPurchases(),
    dataset.withholdingsSuffered(),
    dataset.accounts(),
  ]);
  const warnings: string[] = [];
  const { declared, onRejected } = declaredSales(allSales);
  if (onRejected.length > 0) {
    warnings.push(`${onRejected.length} nota(s) sobre comprobantes que la DGII rechazó no se restan: ${names(onRejected.map((note) => note.fiscalNumber))}.`);
  }

  const income = { goods: 0, services: 0, servicesAbroad: 0, rentals: 0, other: 0, rentalsWithheld: 0 };
  let taxBilled = 0;
  let taxWithheld = 0;
  const assetSales: string[] = [];
  for (const sale of declared) {
    const sign = CREDIT_NOTES.has(typeOf(sale.fiscalNumber, sale.documentType)) ? -1 : 1;
    // A note past the thirty days gives back the price and not the ITBIS, which stays billed.
    taxBilled += sale.lateCreditNote ? 0 : sign * sale.taxAmount;
    taxWithheld += sale.taxWithheld;
    const digit = incomeTypeDigit(sale.fiscalAttributes['tipoIngreso']) ?? OPERATIONS;
    if (digit === ASSET_SALE) {
      assetSales.push(sale.fiscalNumber);
    } else if (digit === RENTAL) {
      income.rentals += sign * sale.netAmount;
      if (sale.incomeTaxWithheld > 0) income.rentalsWithheld += sign * sale.netAmount;
    } else if (digit === OPERATIONS) {
      const services = servicesOf(sale);
      if (EXPORTS.has(typeOf(sale.fiscalNumber, sale.documentType))) income.servicesAbroad += sign * services;
      else income.services += sign * services;
      income.goods += sign * (sale.netAmount - services);
    } else {
      income.other += sign * sale.netAmount;
    }
  }
  if (assetSales.length > 0) {
    warnings.push(`La venta de activos depreciables (tipo de ingreso 05) no está en los ingresos: declara su resultado en la ganancia de capital. Comprobantes: ${names(assetSales)}.`);
  }

  const inYear = (document: ReturnPurchaseRecord) => document.date >= dataset.period.from;
  const purchases = { goods: 0, services: 0, imports: 0 };
  const home = dataset.filer.country;
  for (const document of received.filter((entry) => inYear(entry) && (entry.supplierCountry ?? home) === home)) {
    const sign = document.kind === 'credit_note' ? -1 : 1;
    purchases.goods += sign * document.goodsAmount;
    purchases.services += sign * document.servicesAmount;
  }
  for (const document of abroad.filter(inYear)) {
    const sign = document.kind === 'credit_note' ? -1 : 1;
    purchases.imports += sign * document.goodsAmount;
    purchases.services += sign * document.servicesAmount;
  }

  const sum = (key: 'incomeTaxWithheld' | 'taxWithheld', state: boolean) =>
    round2(suffered.filter((row) => (row.payerType === 'GOVERNMENT') === state).reduce((total, row) => total + row[key], 0));

  const total = round2(income.goods + income.services + income.servicesAbroad + income.rentals + income.other);
  const books = booksOf(accounts.filter((account) => account.postable !== false));
  if (!books.empty && Math.abs(books.revenue - total) >= 1) {
    warnings.push(`Los libros registran ingresos por ${money(books.revenue)} y los comprobantes del ejercicio suman ${money(total)}: revisa la diferencia (intereses, ventas de activos, ingresos sin comprobante) antes de declarar.`);
  }

  return {
    income: roundAll(income),
    purchases: roundAll(purchases),
    withheld: {
      incomeTaxState: sum('incomeTaxWithheld', true),
      incomeTaxOthers: sum('incomeTaxWithheld', false),
      taxState: sum('taxWithheld', true),
      taxOthers: sum('taxWithheld', false),
    },
    taxNotWithheld: round2(Math.max(0, taxBilled - taxWithheld)),
    warnings,
  };
}

/** «Tipo de ingreso» of the 607, as its digit. */
const OPERATIONS = '1';
const RENTAL = '4';
const ASSET_SALE = '5';

/** The services in a sale, net of ITBIS, in the proportion of its lines; none where it keeps no lines. */
function servicesOf(sale: ReturnSalesRecord): number {
  const lines = sale.lines ?? [];
  const base = lines.reduce((total, line) => total + line.base, 0);
  if (base <= 0) return 0;
  const services = lines.filter((line) => line.service).reduce((total, line) => total + line.base, 0);
  return round2((sale.netAmount * services) / base);
}

function roundAll<T extends Record<string, number>>(values: T): T {
  return Object.fromEntries(Object.entries(values).map(([key, value]) => [key, round2(value)])) as T;
}

function names(values: readonly string[]): string {
  return `${values.slice(0, 10).join(', ')}${values.length > 10 ? '…' : ''}`;
}

/** Every option as a number; the engine checked their form. Unstated is zero. */
function statedOptions(options: Readonly<Record<string, string>>): Record<RstOptionName, number> {
  return Object.fromEntries(
    RST_OPTIONS.map((option) => {
      const raw = options[option.name];
      return [option.name, (option.kind === 'PERCENT' ? parseReturnPercent(raw) : parseReturnAmount(raw)) ?? 0];
    }),
  ) as Record<RstOptionName, number>;
}

/** The figures only the taxpayer holds that it did not state: they are zero in the draft. */
function unstated(options: Readonly<Record<string, string>>, filer: ReturnFiler): string[] {
  const missing = RST_OPTIONS.filter((option) => optionConcerns(option, filer) && !options[option.name]).map(
    (option) => UNSTATED[option.name],
  );
  return missing.length === 0 ? [] : [`- No indicaste, y van en cero: ${missing.join('; ')}. Indícalas en las opciones y vuelve a generarlo si las tienes.`];
}

const UNSTATED: Readonly<Record<RstOptionName, string>> = {
  margenBruto: 'el margen bruto de comercialización',
  porcentajeGravadoItbis: 'el porcentaje gravado con ITBIS',
  tasaEfectiva: 'la tasa efectiva de tributación',
  ventasNoAgropecuarias: 'las ventas no agropecuarias',
  otrasCompras: 'otras compras e importaciones',
  comprasSubasta: 'las compras en subasta',
  gananciaCapital: 'la ganancia de capital',
  salarios: 'los salarios',
  ingresosExentos: 'los ingresos exentos',
  interesesFinancieros: 'los intereses de entidades financieras',
  dividendos: 'los dividendos',
  exencionUsada: 'la exención contributiva ya usada en tus salarios',
  gastosEducativos: 'los gastos educativos',
  ajusteEmpleadores: 'el ISR no retenido por empleadores',
  anticiposPagados: 'los anticipos pagados',
  otrasRetenciones: 'otras retenciones de ISR no registradas en tus cobros',
};
