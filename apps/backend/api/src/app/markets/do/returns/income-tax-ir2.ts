import { parseReturnAmount } from '../../kit/returns';
import type {
  MarketReturnFiling,
  MarketReturnOption,
  MarketReturnResult,
  ReturnAccountCategory,
  ReturnAccountRecord,
  ReturnDataset,
} from '../../contracts';
import { filerIdentifierOf, LINE_BREAK, money, round2 } from './formats';
import { corporateIncomeTaxRate } from './income-tax-advances';
import { simplifiedRegimeDispensation } from './simplified-regime-dispensation';

/**
 * IR-2, «Declaración Jurada Anual del Impuesto sobre la Renta de Sociedades», Versión 2026: a DRAFT
 * of its boxes from the books of the fiscal year, to carry into the DGII's own template
 * (`docs/fiscal/do-republica-dominicana/12-declaraciones/IR-2-2026_extraido`, DEC-08a), which is
 * what is filed. The template's sheet «IR-2» numbers the boxes the draft follows:
 *
 * * II. Determinación: A (ingresos, from the Estado de Resultados), B (ingresos sujetos a
 *   anticipos, Anexo E), 1.0 (beneficio antes del impuesto, Anexo B), 2.0–6.0 (ajustes fiscales,
 *   Anexo G, and the exemptions), 7.0–11.0 (pérdidas, Anexo E column k, and Ley 392-07).
 * * III. Liquidación: 12.0 «Aplicar 27 % ó 30 % a la casilla 11» (CT art. 297 as Ley 30-26 art. 15
 *   wrote it: 30 % in 2026–2028 from RD$1,000 million of income), 13.0 anticipos, 14.0 «Retenciones
 *   entidades del Estado (Viene del Formato de Envío 623)», 15.0–22.0 credits and saldo a favor,
 *   23.0 / 24.0 the difference, 25.0–30.0 surcharges, 31.0 total, 33.0 nuevo saldo a favor.
 * * Hoja «Activo», sector Manufactura, Comercio, Agropecuaria, Hoteles y Afines: 1 % on the taxable
 *   assets (CT arts. 401–408), with the ISR liquidated (box 12) as a credit (box 40). Ley 30-26 art.
 *   32 added the exemption of the agricultural sector (art. 406 párrafo IV).
 *
 * From the books: the income statement of the year, read WITHOUT the closing entries (a close
 * brings every result account to zero), and the balance sheet at the closing date. From the State's
 * withholdings the product recorded on receipts: box 14. Everything that is a fiscal judgement and
 * not a ledger fact — the Anexo G adjustments, exemptions, losses brought forward, credits, the
 * anticipos actually paid — is what the company states in the options; the draft only adds them up.
 *
 * Not modelled: the annexes in their own layout (the draft summarises A and B by statement group),
 * the sector templates for banks, insurers and electricity companies, the inflation adjustment of
 * Anexo D-2, beneficiario final (H), and every surcharge (boxes 25–30): the template's own text for
 * box 25 still reads «10 % … y 4 % progresivo», which Ley 30-26 replaced for debts from June 2026.
 */
const AMOUNT_OPTIONS: ReadonlyArray<{ name: string; labelKey: string; box: string }> = [
  { name: 'ajustesPositivos', labelKey: 'returns.do.option.ir2_positive_adjustments', box: '2.0' },
  { name: 'exencionIncentivos', labelKey: 'returns.do.option.ir2_incentive_exemption', box: '3.0' },
  { name: 'dividendosGanados', labelKey: 'returns.do.option.ir2_dividends_earned', box: '4.0' },
  { name: 'ajustesNegativos', labelKey: 'returns.do.option.ir2_negative_adjustments', box: '5.0' },
  { name: 'perdidasCompensables', labelKey: 'returns.do.option.ir2_losses_carried', box: '8.0' },
  { name: 'deduccionLey39207', labelKey: 'returns.do.option.ir2_law_392_07', box: '10.0' },
  { name: 'anticiposPagados', labelKey: 'returns.do.option.ir2_advances_paid', box: '13.0' },
  { name: 'otrosCreditos', labelKey: 'returns.do.option.ir2_other_credits', box: '15.0–21.0' },
  { name: 'saldoFavorAnterior', labelKey: 'returns.do.option.ir2_prior_credit', box: '22.0' },
  { name: 'activosExentos', labelKey: 'returns.do.option.ir2_exempt_assets', box: 'Activo 7.0' },
];

export const incomeTaxIr2: MarketReturnFiling = {
  code: 'IR-2',
  labelKey: 'returns.do.ir2',
  periodicity: 'ANNUAL',
  // The fiscal-year closings the DGII accepts, as the 623 offers them.
  closingMonths: [3, 6, 9, 12],
  mediaType: 'text/plain; charset=utf-8',
  extension: 'txt',
  tracked: false,
  dispensation: (facts) => simplifiedRegimeDispensation('IR-2', facts),
  options: [
    ...AMOUNT_OPTIONS.map(
      (option): MarketReturnOption => ({
        name: option.name,
        labelKey: option.labelKey,
        kind: 'AMOUNT',
      }),
    ),
    {
      name: 'agropecuario',
      labelKey: 'returns.do.option.agropecuario',
      kind: 'CHOICE',
      values: ['SI', 'NO'],
    },
  ],
  async build(
    dataset: ReturnDataset,
    options: Readonly<Record<string, string>>,
  ): Promise<MarketReturnResult> {
    // The IR-2 is a company's, filed under its RNC; a persona física files the IR-1. Which one the
    // company is, it declared with its number (`organizations.taxpayer_kind`, L-8c).
    const filer = filerIdentifierOf(dataset.filer);
    if (filer?.document !== 'RNC') {
      return {
        refusal: {
          messageKey: 'returns.do.ir2_filer_invalid',
          params: { taxId: dataset.filer.taxId || '—' },
        },
      };
    }

    const stated: Record<string, number> = {};
    for (const option of AMOUNT_OPTIONS) {
      const value = amountOption(options[option.name]);
      if (value === null) {
        return {
          refusal: {
            messageKey: 'compliance.do.advance_amount_invalid',
            params: { option: { messageKey: option.labelKey } },
          },
        };
      }
      stated[option.name] = value;
    }

    const accounts = (await dataset.accounts()).filter(
      (account) => account.postable !== false,
    );
    if (!accounts.some((account) => account.type)) {
      return { refusal: { messageKey: 'returns.do.ir2_chart_unclassified' } };
    }
    const books = booksOf(accounts);
    if (books.empty) {
      return { refusal: { messageKey: 'returns.do.ir2_no_books' } };
    }

    const fiscalYear = dataset.period.year;
    const income = books.revenue;
    const rate = corporateIncomeTaxRate(fiscalYear, income);
    const stateWithheld = round2(
      (await dataset.withholdingsSuffered())
        .filter((row) => row.payerType === 'GOVERNMENT')
        .reduce((sum, row) => sum + row.incomeTaxWithheld, 0),
    );

    const warnings: string[] = [];
    const box1 = books.resultBeforeTax;
    const box6 = round2(
      stated['ajustesPositivos'] -
        stated['exencionIncentivos'] -
        stated['dividendosGanados'] -
        stated['ajustesNegativos'],
    );
    const box7 = round2(box1 + box6);
    let box8 = stated['perdidasCompensables'];
    if (box8 > Math.max(box7, 0)) {
      warnings.push(
        `Las pérdidas que indicas (${money(box8)}) superan la renta de la casilla 7.0: solo se compensa hasta ${money(Math.max(box7, 0))}; el resto sigue en el Anexo E.`,
      );
      box8 = Math.max(box7, 0);
    }
    const box9 = round2(box7 - box8);
    let box10 = stated['deduccionLey39207'];
    if (box10 > Math.max(box9, 0)) {
      warnings.push(
        `La deducción de la Ley 392-07 que indicas supera la renta de la casilla 9.0: se toma hasta ${money(Math.max(box9, 0))}.`,
      );
      box10 = Math.max(box9, 0);
    }
    const box11 = round2(box9 - box10);
    const box12 = round2(Math.max(box11, 0) * rate);
    const credits = round2(
      stated['anticiposPagados'] +
        stateWithheld +
        stated['otrosCreditos'] +
        stated['saldoFavorAnterior'],
    );
    const difference = round2(box12 - credits);
    const box23 = Math.max(difference, 0);
    const box24 = Math.max(-difference, 0);

    const agricultural = options['agropecuario'] === 'SI';
    const assets1 = books.assets;
    const assets34 = round2(Math.max(assets1 - stated['activosExentos'], 0));
    const assets39 = agricultural ? 0 : round2(assets34 * ASSET_TAX_RATE);
    const assets41 = round2(Math.max(assets39 - box12, 0));

    const imbalance = round2(
      books.assets - books.liabilities - books.equity - books.unclosedResult,
    );
    if (Math.abs(imbalance) > 0.01) {
      warnings.push(
        `El balance no cuadra por ${money(imbalance)} (activos − pasivos − patrimonio − resultado no cerrado): revisa la clasificación de las cuentas antes de llevar el Anexo A.`,
      );
    }
    if (books.unclassified.length > 0) {
      warnings.push(
        `Cuentas con movimiento sin tipo contable, fuera del borrador: ${books.unclassified.join(', ')}.`,
      );
    }
    if (books.misfiledIncomeTax.length > 0) warnings.push(misfiledIncomeTaxWarning('1.0', books.misfiledIncomeTax));
    const inventoryMethod = inventoryMethodWarning(
      books.byCategory.get('COST_OF_GOODS_SOLD') ?? 0,
      'el tipo de inventario y las casillas 34 a 39 del Anexo D',
    );
    if (inventoryMethod) warnings.push(inventoryMethod);

    const fiscalYearEnd = `${String(dataset.period.month).padStart(2, '0')}/${fiscalYear}`;
    const lines = [
      `BORRADOR IR-2 ${fiscalYear} — RNC ${filer.number} — ejercicio ${dataset.period.from} al ${dataset.period.to} (cierre ${fiscalYearEnd})`,
      'No es un archivo de la DGII: lleva estas cifras a la plantilla IR-2 Versión 2026 y presenta la declaración en la Oficina Virtual a más tardar 120 días después del cierre.',
      '',
      'II. DETERMINACIÓN DE LA RENTA NETA IMPONIBLE O PÉRDIDA FISCAL',
      'Casilla|Concepto|Monto|Origen',
      `A|Ingresos (total del Estado de Resultados)|${money(income)}|Libros`,
      `B|Ingresos brutos sujetos al pago de anticipos (Anexo E)|${money(income)}|Libros: resta los ingresos exentos o no sujetos a anticipos`,
      `1.0|Beneficio o pérdida neta antes del impuesto (Anexo B)|${money(box1)}|Libros, sin asientos de cierre`,
      `2.0|Ajustes positivos (Anexo G)|${money(stated['ajustesPositivos'])}|Lo indicas`,
      `3.0|Exención ley de incentivos|${money(stated['exencionIncentivos'])}|Lo indicas`,
      `4.0|Dividendos ganados en otras compañías|${money(stated['dividendosGanados'])}|Lo indicas`,
      `5.0|Ajustes negativos (Anexo G)|${money(stated['ajustesNegativos'])}|Lo indicas`,
      `6.0|Total ajustes fiscales (2-3-4-5)|${money(box6)}|Cálculo`,
      `7.0|Renta neta imponible antes de la pérdida y de la Ley 392-07 (1 ± 6)|${money(box7)}|Cálculo`,
      `8.0|Pérdidas de años anteriores que se compensan (Anexo E, columna k)|${money(box8)}|Lo indicas`,
      `9.0|Renta neta imponible después de la pérdida (7-8)|${money(box9)}|Cálculo`,
      `10.0|Deducción por inversión (Ley 392-07)|${money(box10)}|Lo indicas`,
      `11.0|Renta neta imponible después de la pérdida y de la Ley 392-07|${money(box11)}|Cálculo`,
      '',
      'III. LIQUIDACIÓN',
      `12.0|Impuesto liquidado (${pct(rate)} de la casilla 11)|${money(box12)}|Cálculo`,
      `13.0|Anticipos pagados|${money(stated['anticiposPagados'])}|Lo indicas`,
      `14.0|Retenciones entidades del Estado (Formato 623)|${money(stateWithheld)}|Cobros registrados`,
      `15.0–21.0|Créditos (inversión, energía renovable, intereses, ganancia de capital, exterior, art. 39 Ley 108-10 / 253-12, compensaciones)|${money(stated['otrosCreditos'])}|Lo indicas`,
      `22.0|Saldo a favor del ejercicio anterior no compensado|${money(stated['saldoFavorAnterior'])}|Lo indicas`,
      `23.0|Diferencia a pagar|${money(box23)}|Cálculo`,
      `24.0|Saldo a favor|${money(box24)}|Cálculo`,
      '25.0–30.0|Mora, recargos, sanciones e interés indemnizatorio|—|No se calculan',
      `31.0|Total a pagar (sin recargos)|${money(box23)}|Cálculo`,
      `33.0|Nuevo saldo a favor (sin recargos)|${money(box24)}|Cálculo`,
      '',
      'HOJA ACTIVO — Manufactura, Comercio, Agropecuaria, Hoteles y Afines',
      `Activo 1.0|Total activos (Anexo A-1)|${money(assets1)}|Libros, al cierre`,
      `Activo 7.0|Total activos exentos|${money(stated['activosExentos'])}|Lo indicas`,
      `Activo 34.0|Activos imponibles|${money(assets34)}|Cálculo (sin las casillas 8.0 y 35.0–37.0)`,
      `Activo 39.0|Impuesto a los activos (1 % de la casilla 38, aquí igual a la 34)|${money(assets39)}|${agricultural ? 'Exento: sector agropecuario (CT art. 406 párrafo IV, Ley 30-26 art. 32)' : 'Cálculo'}`,
      `Activo 40.0|Crédito por ISR liquidado (casilla 12 del IR-2)|${money(box12)}|Cálculo`,
      `Activo 41.0|Diferencia a pagar|${money(assets41)}|Cálculo`,
      '',
      'RESUMEN DE LOS ANEXOS A Y B (por grupo de los estados financieros)',
      'Grupo|Monto',
      ...GROUPS.map(
        (group) => `${group.label}|${money(books.byCategory.get(group.category) ?? 0)}`,
      ),
      '',
      'AVISOS',
      ...warnings.map((warning) => `- ${warning}`),
      `- Tasa del ejercicio ${fiscalYear}: ${pct(rate)}${
        rate === 0.3
          ? ' (ingresos de RD$1,000 millones o más, CT art. 297 párrafo II, Ley 30-26)'
          : '; 30 % si los ingresos del ejercicio alcanzan RD$1,000 millones en los períodos 2026 a 2028 (CT art. 297 párrafo II, Ley 30-26)'
      }.`,
      '- Las pérdidas se compensan en los cinco años siguientes, a razón de 20 % por año y con los topes de renta del cuarto y quinto año (CT art. 287 literal k): el monto que indicas ya debe respetarlos.',
      '- La depreciación acelerada al doble de la maquinaria nueva de los capítulos 84 y 85 (CT art. 287 literal e numeral IX, Ley 30-26 art. 24) se declara como ajuste en el Anexo G, y solo para los bienes de la lista que publique la DGII por norma general.',
      '- Recargos: desde la Ley 30-26 son 3 % por mes o fracción, con tope de 100 %, más el interés indemnizatorio mensual que la DGII fija cada año (1.10 % en 2026; CT art. 27); el texto de la casilla 25 de la plantilla 2026 todavía dice 10 % y 4 %, que solo rige para deudas anteriores a junio de 2026. Usa la calculadora de la DGII o la Oficina Virtual.',
      '- El saldo a favor por exceso de anticipos puede compensarse con el Impuesto a los Activos (CT art. 314 párrafo V, Ley 30-26).',
    ];
    return { file: lines.join(LINE_BREAK), records: 1 };
  },
  fileName: (period) =>
    `IR-2_borrador_${period.year}${String(period.month).padStart(2, '0')}.txt`,
};

/** CT art. 403: «1 % sobre el total de los activos imponibles». */
const ASSET_TAX_RATE = 0.01;

const GROUPS: ReadonlyArray<{ category: ReturnAccountCategory; label: string }> = [
  { category: 'CURRENT_ASSET', label: 'A — Activos corrientes' },
  { category: 'NON_CURRENT_ASSET', label: 'A — Activos no corrientes (neto de depreciación)' },
  { category: 'CURRENT_LIABILITY', label: 'A — Pasivos corrientes' },
  { category: 'NON_CURRENT_LIABILITY', label: 'A — Pasivos no corrientes' },
  { category: 'OWNERS_EQUITY', label: 'A — Capital' },
  { category: 'RETAINED_EARNINGS', label: 'A — Resultados acumulados' },
  { category: 'OPERATING_REVENUE', label: 'B — Ingresos operacionales' },
  { category: 'NON_OPERATING_REVENUE', label: 'B — Otros ingresos' },
  { category: 'COST_OF_GOODS_SOLD', label: 'B — Costo de ventas' },
  { category: 'OPERATING_EXPENSE', label: 'B — Gastos operacionales' },
  { category: 'NON_OPERATING_EXPENSE', label: 'B — Otros gastos' },
  { category: 'INCOME_TAX_EXPENSE', label: 'B — Impuesto sobre la renta del ejercicio (no resta en la casilla 1.0)' },
];

interface Books {
  /** Income of the year: credits less debits of the revenue accounts, before the close. */
  revenue: number;
  /** Revenue less every expense of the year, its own income tax included: the net result. */
  result: number;
  /**
   * The same before the year's income tax: what box 1.0 asks for. The tax is not a deductible
   * expense (CT art. 288 literal d), so a year whose tax was already posted must not start from less.
   */
  resultBeforeTax: number;
  assets: number;
  liabilities: number;
  equity: number;
  /** Revenue less expenses still on the result accounts at the closing date (none once closed). */
  unclosedResult: number;
  /** Each group in the sense it is read in: assets and expenses as debits, the rest as credits. */
  byCategory: Map<ReturnAccountCategory, number>;
  unclassified: string[];
  /** Accounts that by their name hold the income tax, filed under another category. */
  misfiledIncomeTax: string[];
  empty: boolean;
}

/** What to change when the year's income tax sits in accounts of another category. Shared with the IR-1. */
export function misfiledIncomeTaxWarning(box: string, accounts: readonly string[]): string {
  return `La casilla ${box} es el beneficio ANTES del impuesto. Por su nombre, estas cuentas registran el ISR del ejercicio, pero su categoría es otra y el borrador las resta como gasto: ${accounts.join(', ')}. Cámbiales la categoría a «Impuesto sobre la renta» en el catálogo de cuentas y vuelve a preparar el borrador.`;
}

/**
 * How the stock behind the cost of sales was valued, and what the law asks for.
 *
 * CT art. 303: inventories «serán mantenidos conforme al método de la última entrada, primera salida
 * (UEPS)»; any other method needs the Administration's authorisation (párrafo I). Virtex values
 * stock at the weighted average, one of the two formulas IAS 2 §25 admits (it does not admit UEPS),
 * so a filer who keeps stock has to hold that authorisation. The IR-2 asks for the type of inventory
 * in its Anexo D. Shared with the IR-1: the article binds «cualquier persona».
 */
export function inventoryMethodWarning(costOfSales: number, box: string): string | null {
  if (costOfSales === 0) return null;
  return `El costo de ventas sale de existencias valoradas al costo promedio ponderado. El Código Tributario (art. 303) pide el método UEPS, salvo que la DGII autorice otro: si llevas inventario, confirma que tienes esa autorización antes de llenar ${box}.`;
}

/** The figures of the year, from the chart with its movement. Exported for the tests. */
export function booksOf(accounts: readonly ReturnAccountRecord[]): Books {
  let revenue = 0;
  let expenses = 0;
  let assets = 0;
  let liabilities = 0;
  let equity = 0;
  let unclosed = 0;
  let moved = false;
  const byCategory = new Map<ReturnAccountCategory, number>();
  const unclassified: string[] = [];
  let incomeTax = 0;
  const misfiledIncomeTax: string[] = [];

  for (const account of accounts) {
    const movement = account.resultMovement ?? round2(account.debit - account.credit);
    const closing = account.closingBalance;
    if (movement !== 0 || closing !== 0) moved = true;
    const debitSide = account.type === 'ASSET' || account.type === 'EXPENSE';
    switch (account.type) {
      case 'REVENUE':
        revenue -= movement;
        unclosed -= closing;
        break;
      case 'EXPENSE':
        expenses += movement;
        unclosed -= closing;
        if (account.category === 'INCOME_TAX_EXPENSE') incomeTax += movement;
        else if (movement !== 0 && /impuesto sobre la renta|\bisr\b|income tax/i.test(account.name)) {
          misfiledIncomeTax.push(`${account.code} ${account.name}`);
        }
        break;
      case 'ASSET':
        assets += closing;
        break;
      case 'LIABILITY':
        liabilities -= closing;
        break;
      case 'EQUITY':
        equity -= closing;
        break;
      default:
        if (movement !== 0 || closing !== 0) unclassified.push(account.code);
        continue;
    }
    if (account.category) {
      const isResult = account.type === 'REVENUE' || account.type === 'EXPENSE';
      const base = isResult ? movement : closing;
      const value = debitSide ? base : -base;
      byCategory.set(account.category, round2((byCategory.get(account.category) ?? 0) + value));
    }
  }

  return {
    revenue: round2(revenue),
    result: round2(revenue - expenses),
    resultBeforeTax: round2(revenue - expenses + incomeTax),
    assets: round2(assets),
    liabilities: round2(liabilities),
    equity: round2(equity),
    unclosedResult: round2(unclosed),
    byCategory,
    unclassified,
    misfiledIncomeTax,
    empty: !moved,
  };
}

/** An `AMOUNT` option (`parseReturnAmount`, which the engine already checked); unstated is 0. */
function amountOption(raw: string | undefined): number | null {
  if ((raw ?? '').trim() === '') return 0;
  return parseReturnAmount(raw);
}

function pct(rate: number): string {
  return `${round2(rate * 100)} %`;
}
