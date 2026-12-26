import { parseReturnAmount } from '../../kit/returns';
import type {
  MarketReturnFiling,
  MarketReturnResult,
  ReturnDataset,
  ReturnPeriod,
} from '../../contracts';
import { dgiiPeriod, digitsOnly, LINE_BREAK, money, round2 } from './formats';
import { simplifiedRegimeDispensation } from './simplified-regime-dispensation';

/**
 * Anticipos del Impuesto sobre la Renta: a DRAFT of what a company pays on account of its income tax
 * in a month, by the Código Tributario's art. 314 as Ley 30-26 left it (art. 23), and as it stood
 * before for the periods the new text does not reach.
 *
 * The law, verbatim where it decides (Ley 30-26, `_fuentes`):
 *
 * * Medianas y grandes empresas: «cuya tasa efectiva de tributación sea menor o igual a 1.5 % […]
 *   pagarán sus anticipos […] sobre la base de doce cuotas mensuales iguales, resultantes de aplicar
 *   el 1.5 % a los ingresos brutos declarados en el año fiscal anterior. Aquellos cuya tasa efectiva
 *   de tributación sea mayor que 1.5 % […] pagarán mensualmente como anticipo la doceava parte del
 *   impuesto liquidado en su declaración anterior».
 * * Pequeñas empresas (párrafo II): «sobre la base del 100 % del impuesto liquidado en su ejercicio
 *   anterior […] sexto mes 50 %; noveno mes 30 % y decimosegundo mes 20 %».
 * * Microempresas (párrafo III) and the agricultural sector (párrafo VII): exempt.
 * * The size is the MIPYMES classification by income the Ministerio de Industria, Comercio y
 *   MIPYMES publishes (párrafo VIII): the company states it; the product does not hold the thresholds.
 * * «Las disposiciones del presente artículo entrarán en vigor a partir del periodo fiscal 2027»
 *   (párrafo IX). Before, every company pays by the effective-rate rule in twelve instalments, which
 *   is the same rule the medianas y grandes keep.
 *
 * The figures of the previous return (gross income and tax liquidated in the IR-2) are the company's
 * declaration, not the ledger's: they are asked, not computed. Not modelled: the commission and
 * regulated-margin base of párrafo I, the reduction a company may request (párrafo VI), surcharges.
 */
export const incomeTaxAdvances: MarketReturnFiling = {
  code: 'ANTICIPO-ISR',
  labelKey: 'returns.do.anticipo_isr',
  periodicity: 'MONTHLY',
  mediaType: 'text/plain; charset=utf-8',
  extension: 'txt',
  tracked: false,
  dispensation: (facts) => simplifiedRegimeDispensation('ANTICIPO-ISR', facts),
  options: [
    {
      name: 'ingresosBrutosAnterior',
      labelKey: 'returns.do.option.ingresos_brutos_anterior',
      kind: 'AMOUNT',
      required: true,
    },
    {
      name: 'impuestoLiquidadoAnterior',
      labelKey: 'returns.do.option.impuesto_liquidado_anterior',
      kind: 'AMOUNT',
      required: true,
    },
    {
      name: 'tamanoEmpresa',
      labelKey: 'returns.do.option.tamano_empresa',
      kind: 'CHOICE',
      values: ['MICRO', 'PEQUENA', 'MEDIANA', 'GRANDE'],
    },
    {
      name: 'cierreFiscal',
      labelKey: 'returns.do.option.cierre_fiscal',
      kind: 'CHOICE',
      values: ['03', '06', '09', '12'],
    },
    {
      name: 'agropecuario',
      labelKey: 'returns.do.option.agropecuario',
      kind: 'CHOICE',
      values: ['SI', 'NO'],
    },
  ],
  build(
    dataset: ReturnDataset,
    options: Readonly<Record<string, string>>,
  ): MarketReturnResult {
    const income = amountOption(options['ingresosBrutosAnterior']);
    if (income === null)
      return {
        refusal: {
          messageKey: 'compliance.do.advance_amount_invalid',
          params: { option: { messageKey: 'returns.do.option.ingresos_brutos_anterior' } },
        },
      };
    const tax = amountOption(options['impuestoLiquidadoAnterior']);
    if (tax === null)
      return {
        refusal: {
          messageKey: 'compliance.do.advance_amount_invalid',
          params: { option: { messageKey: 'returns.do.option.impuesto_liquidado_anterior' } },
        },
      };
    const closing = Number(options['cierreFiscal'] ?? '12');
    const fiscal = fiscalYearOf(dataset.period, closing);
    const size = (options['tamanoEmpresa'] ?? null) as CompanySize | null;
    if (fiscal.endYear >= REFORM_YEAR && !size) {
      return {
        refusal: {
          messageKey: 'compliance.do.advance_size_required',
          params: { year: fiscal.endYear },
        },
      };
    }
    const schedule = advanceSchedule({
      fiscalYearEnd: fiscal.endYear,
      size,
      agricultural: options['agropecuario'] === 'SI',
      priorGrossIncome: income,
      priorTaxLiquidated: tax,
    });
    const due = schedule.instalments[fiscal.month - 1];

    const lines = [
      `BORRADOR ANTICIPO ISR — RNC ${digitsOnly(dataset.filer.taxId)} — período ${dgiiPeriod(dataset.period)}`,
      'No es un archivo de la DGII: el anticipo se declara y paga en la Oficina Virtual a más tardar el día 15 del mes siguiente.',
      '',
      'I. Datos de la declaración anterior (IR-2), según los indicas',
      `—|Ingresos brutos declarados|${money(income)}`,
      `—|Impuesto liquidado|${money(tax)}`,
      `—|Tasa efectiva de tributación (impuesto / ingresos)|${schedule.effectiveRate === null ? '—' : `${round2(schedule.effectiveRate * 100)} %`}`,
      '',
      `II. Régimen: ejercicio fiscal que cierra en ${String(closing).padStart(2, '0')}/${fiscal.endYear}, mes ${fiscal.month} de 12`,
      `—|${schedule.regime}|${schedule.legalBasis}`,
      '',
      'III. Anticipo de este mes',
      `—|Cuota a pagar|${money(due)}`,
      '',
      'IV. Calendario del ejercicio',
      'Mes del ejercicio|Cuota',
      ...schedule.instalments.map(
        (amount, index) => `${index + 1}|${money(amount)}`,
      ),
      `Total|${money(round2(schedule.instalments.reduce((sum, amount) => sum + amount, 0)))}`,
      '',
      'AVISOS',
      '- El tamaño de la empresa es la clasificación MIPYMES por ingresos que publica el Ministerio de Industria, Comercio y MIPYMES (Ley 30-26, art. 314 párrafo VIII); quien la supera es empresa grande.',
      '- Si tus ingresos provienen de comisiones o márgenes regulados, la base es otra (art. 314 párrafo I); si tus rentas cayeron más de 30 %, puedes pedir a la DGII reducir el anticipo (párrafo VI). Ninguno de los dos se calcula aquí.',
      `- Tasa del ISR del ejercicio ${fiscal.endYear}: ${pct(corporateIncomeTaxRate(fiscal.endYear, null))} sobre la renta neta gravable; ${
        fiscal.endYear >= TRANSITIONAL.from && fiscal.endYear <= TRANSITIONAL.to
          ? '30 % si los ingresos del ejercicio alcanzan RD$1,000 millones (Ley 30-26, art. 297 párrafo II)'
          : 'sin tasa transitoria'
      }.`,
      ...schedule.notes.map((note) => `- ${note}`),
    ];
    return { file: lines.join(LINE_BREAK), records: 1 };
  },
  fileName: (period) => `ANTICIPO-ISR_borrador_${dgiiPeriod(period)}.txt`,
};

export type CompanySize = 'MICRO' | 'PEQUENA' | 'MEDIANA' | 'GRANDE';

/** The first fiscal period art. 314 as Ley 30-26 wrote it applies to (párrafo IX). */
export const REFORM_YEAR = 2027;
/** The effective rate at or below which the anticipo is 1.5 % of the gross income. */
const TET_THRESHOLD = 0.015;
/** Art. 297 párrafo II: periods 2026–2028, income from RD$1,000 million. */
const TRANSITIONAL = { from: 2026, to: 2028, income: 1_000_000_000 };

/**
 * The corporate income-tax rate of a fiscal period (CT art. 297 as Ley 30-26 art. 15 wrote it): 27 %,
 * or 30 % in the periods 2026, 2027 and 2028 for «los contribuyentes que presenten ingresos a partir
 * de los mil millones de pesos». With no income stated, the general rate.
 */
export function corporateIncomeTaxRate(
  fiscalYear: number,
  income: number | null,
): number {
  const transitional =
    fiscalYear >= TRANSITIONAL.from &&
    fiscalYear <= TRANSITIONAL.to &&
    income !== null &&
    income >= TRANSITIONAL.income;
  return transitional ? 0.3 : 0.27;
}

export interface AdvanceScheduleInput {
  fiscalYearEnd: number;
  size: CompanySize | null;
  agricultural: boolean;
  priorGrossIncome: number;
  priorTaxLiquidated: number;
}

export interface AdvanceSchedule {
  /** One amount per month of the fiscal year, the first month first. */
  instalments: number[];
  effectiveRate: number | null;
  regime: string;
  legalBasis: string;
  notes: string[];
}

/** What is paid on account in each month of a fiscal year, by art. 314. */
export function advanceSchedule(input: AdvanceScheduleInput): AdvanceSchedule {
  const effectiveRate =
    input.priorGrossIncome > 0
      ? input.priorTaxLiquidated / input.priorGrossIncome
      : null;
  const none = (
    regime: string,
    legalBasis: string,
    notes: string[] = [],
  ): AdvanceSchedule => ({
    instalments: Array(12).fill(0),
    effectiveRate,
    regime,
    legalBasis,
    notes,
  });
  const reform = input.fiscalYearEnd >= REFORM_YEAR;
  const notes: string[] = [];
  if (!reform && input.agricultural) {
    notes.push(
      'La exención del sector agropecuario (art. 314 párrafo VII) rige desde el período fiscal 2027; para este período se calcula con el régimen anterior. Verificar con contador local.',
    );
  }
  if (
    !reform &&
    input.size &&
    input.size !== 'MEDIANA' &&
    input.size !== 'GRANDE'
  ) {
    notes.push(
      'Las reglas por tamaño (microempresa exenta; pequeña en tres cuotas) rigen desde el período fiscal 2027; para este período se calcula con el régimen anterior.',
    );
  }
  if (reform && input.agricultural)
    return none(
      'Exento: sector agropecuario',
      'CT art. 314 párrafo VII (Ley 30-26)',
    );
  if (reform && input.size === 'MICRO')
    return none('Exento: microempresa', 'CT art. 314 párrafo III (Ley 30-26)');
  if (reform && input.size === 'PEQUENA') {
    const instalments = Array(12).fill(0) as number[];
    // Three instalments of the whole tax; the last takes the rounding so they add up to it.
    instalments[5] = round2(input.priorTaxLiquidated * 0.5);
    instalments[8] = round2(input.priorTaxLiquidated * 0.3);
    instalments[11] = round2(
      input.priorTaxLiquidated - instalments[5] - instalments[8],
    );
    return {
      instalments,
      effectiveRate,
      regime:
        'Pequeña empresa: 100 % del impuesto liquidado, en los meses 6 (50 %), 9 (30 %) y 12 (20 %)',
      legalBasis: 'CT art. 314 párrafo II (Ley 30-26)',
      notes,
    };
  }
  const lowRate = effectiveRate === null || effectiveRate <= TET_THRESHOLD;
  const yearly = lowRate
    ? input.priorGrossIncome * TET_THRESHOLD
    : input.priorTaxLiquidated;
  const monthly = round2(yearly / 12);
  return {
    instalments: Array(12).fill(monthly),
    effectiveRate,
    regime: lowRate
      ? 'Tasa efectiva de 1.5 % o menos: doce cuotas del 1.5 % de los ingresos brutos del año anterior'
      : 'Tasa efectiva mayor que 1.5 %: doceava parte del impuesto liquidado en la declaración anterior',
    legalBasis: reform
      ? 'CT art. 314, parte capital (Ley 30-26, art. 23)'
      : 'CT art. 314 (texto anterior a la Ley 30-26; rige hasta el período 2026)',
    notes,
  };
}

/**
 * The fiscal year a month falls in, for a company closing in `closing`: identified by the year it
 * closes in, and the month's place in it (1 = the month after the closing).
 */
export function fiscalYearOf(
  period: Pick<ReturnPeriod, 'year' | 'month'>,
  closing: number,
): { endYear: number; month: number } {
  const endYear = period.month <= closing ? period.year : period.year + 1;
  const month = ((period.month - closing - 1 + 24) % 12) + 1;
  return { endYear, month };
}

/** An `AMOUNT` option (`parseReturnAmount`, which the engine already checked); unstated is null. */
function amountOption(raw: string | undefined): number | null {
  return parseReturnAmount(raw);
}

function pct(rate: number): string {
  return `${round2(rate * 100)} %`;
}
