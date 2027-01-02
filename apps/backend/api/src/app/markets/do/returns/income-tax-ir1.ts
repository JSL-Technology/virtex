import { parseReturnAmount } from '../../kit/returns';
import type { MarketReturnFiling, MarketReturnOption, MarketReturnResult, ReturnDataset } from '../../contracts';
import { filerIdentifierOf, LINE_BREAK, money, round2 } from './formats';
import { booksOf, inventoryMethodWarning, misfiledIncomeTaxWarning } from './income-tax-ir2';
import { simplifiedRegimeDispensation } from './simplified-regime-dispensation';

/**
 * IR-1, «Declaración Jurada de Impuesto sobre la Renta para las Personas Físicas», Versión 2018: a
 * DRAFT of its boxes from the books of a persona física with a business, to carry into the DGII's own
 * template (`docs/fiscal/do-republica-dominicana/12-declaraciones/IR-1-2018_extraido`, DEC-09a), which
 * is what is filed. The arithmetic is the template's own, read from its formulas (sheet «IR-1»):
 *
 * * A = Anexo B L27 (total income); 1 = Anexo B L90 (profit before ISR); 4 = Anexo B J26 (dividends).
 * * 5 = 1 + 2 − 3 − 4 (cell AC21).
 * * 6 = RD$416,220 only when Anexo B reports no cost or expense, else 0 (V22): the exención
 *   contributiva is «solo para los que no reportan costos o gastos».
 * * 7 = education expenses (Ley 179-09), at most 10 % of (5 − 6) and 25 % of the exención (the
 *   instructivo's rule). The template's own cap reads an empty cell (`AC23*0.25`) and so always gives 0;
 *   the draft follows the text of the box and of the instructivo instead, and says so.
 * * 10 = 5 − 6 − 7 + 8 + 9, never below 0 (AC26).
 * * 11 (AC28): the art. 296 scale on box 10. With the exención taken in box 6, the brackets are the
 *   scale's less RD$416,220 (15 % to 208,109; 31,216.35 + 20 % to 450,903; 79,775.15 + 25 % above).
 *   Without it — a filer who reports costs — 15 % from the first peso to 624,329; 93,649.35 + 20 % to
 *   867,123; 142,208.15 + 25 % above.
 * * 13 = Anexo A box 28 (withholdings, of which 22 is the 623's State withholdings).
 * * 16 / 17 = 11 − 12 − 13 − 14 − 15, as a payment or a saldo a favor.
 * * Anticipos sheet: the same scale on box 10 less the capital gains (8, 9), less box 13; owed only
 *   above RD$1,000, as 50 % June, 30 % September and 20 % December.
 *
 * In force for the fiscal years 2017 to 2026: the RD$416,220 scale the template embeds is the one of
 * art. 296 until Ley 30-26 art. 10 replaced it «a partir del ejercicio fiscal 2027» (exempt to
 * RD$480,000, a 27 % bracket, adjusted yearly for inflation). For 2027 the draft is refused until the
 * DGII publishes the IR-1 template that applies the new scale: the product does not guess how the
 * template will treat a filer with costs under it. *Verificar con contador local.*
 *
 * Not modelled: Anexos RD and RG in their own layout, the patrimony of Anexo A (boxes 1–21), mora and
 * interest (boxes 18–21), and rectificativas.
 */

/** The exención contributiva the IR-1 2018 template applies (cell V22), CT art. 296 before Ley 30-26. */
export const IR1_EXEMPTION_2017_2026 = 416_220;

/** The fiscal years the IR-1 Versión 2018 template and its scale cover. */
const FIRST_YEAR = 2017;
const LAST_YEAR = 2026;

/** The advances the template asks for only when the tax that bears them exceeds this (Anticipos!F21). */
const ADVANCE_THRESHOLD = 1_000;

const AMOUNT_OPTIONS: ReadonlyArray<{ name: string; labelKey: string }> = [
  { name: 'gastosNoAdmitidos', labelKey: 'returns.do.option.ir1_non_deductible' },
  { name: 'ingresosExentos', labelKey: 'returns.do.option.ir1_exempt_income' },
  { name: 'dividendos', labelKey: 'returns.do.option.ir1_dividends' },
  { name: 'gastosEducativos', labelKey: 'returns.do.option.ir1_education' },
  { name: 'gananciaAcciones', labelKey: 'returns.do.option.ir1_gain_shares' },
  { name: 'gananciaInmuebles', labelKey: 'returns.do.option.ir1_gain_property' },
  { name: 'anticiposPagados', labelKey: 'returns.do.option.ir1_advances_paid' },
  { name: 'retencionesSalarios', labelKey: 'returns.do.option.ir1_salary_withholdings' },
  { name: 'otrasRetenciones', labelKey: 'returns.do.option.ir1_other_withholdings' },
  { name: 'otrosPagos', labelKey: 'returns.do.option.ir1_other_payments' },
  { name: 'saldoFavorAnterior', labelKey: 'returns.do.option.ir1_prior_credit' },
];

/**
 * Box 11 of the IR-1 2018 template (AC28), for a net taxable income and whether the exención of box 6
 * was taken. Exported for the tests.
 */
export function ir1LiquidatedTax(netTaxable: number, exemptionTaken: boolean): number {
  const x = Math.max(netTaxable, 0);
  if (x <= 0) return 0;
  if (exemptionTaken) {
    if (x <= 208_109) return round2(0.15 * x);
    if (x <= 450_903) return round2(31_216.35 + 0.2 * (x - 208_109));
    return round2(79_775.15 + 0.25 * (x - 450_903));
  }
  if (x <= 624_329) return round2(0.15 * x);
  if (x <= 867_123) return round2(93_649.35 + 0.2 * (x - 624_329));
  return round2(142_208.15 + 0.25 * (x - 867_123));
}

export const incomeTaxIr1: MarketReturnFiling = {
  code: 'IR-1',
  labelKey: 'returns.do.ir1',
  periodicity: 'ANNUAL',
  // A persona física closes its fiscal year on 31 December.
  closingMonths: [12],
  mediaType: 'text/plain; charset=utf-8',
  extension: 'txt',
  tracked: false,
  dispensation: (facts) => simplifiedRegimeDispensation('IR-1', facts),
  options: AMOUNT_OPTIONS.map(
    (option): MarketReturnOption => ({ name: option.name, labelKey: option.labelKey, kind: 'AMOUNT' }),
  ),
  async build(dataset: ReturnDataset, options: Readonly<Record<string, string>>): Promise<MarketReturnResult> {
    // The IR-1 is a persona física's, identified by their cédula; a company files the IR-2. Which
    // one the company is, it declared with its number (`organizations.taxpayer_kind`, L-8c).
    const filer = filerIdentifierOf(dataset.filer);
    if (dataset.filer.taxpayerKind !== 'individual' || filer?.document !== 'CEDULA') {
      return { refusal: { messageKey: 'returns.do.ir1_filer_not_individual', params: { taxId: dataset.filer.taxId || '—' } } };
    }
    const fiscalYear = dataset.period.year;
    if (fiscalYear < FIRST_YEAR || fiscalYear > LAST_YEAR) {
      return { refusal: { messageKey: 'returns.do.ir1_year_not_covered', params: { year: fiscalYear } } };
    }

    const stated: Record<string, number> = {};
    for (const option of AMOUNT_OPTIONS) {
      const value = amountOption(options[option.name]);
      if (value === null) {
        return { refusal: { messageKey: 'compliance.do.advance_amount_invalid', params: { option: { messageKey: option.labelKey } } } };
      }
      stated[option.name] = value;
    }

    const accounts = (await dataset.accounts()).filter((account) => account.postable !== false);
    if (!accounts.some((account) => account.type)) {
      return { refusal: { messageKey: 'returns.do.ir1_chart_unclassified' } };
    }
    const books = booksOf(accounts);
    if (books.empty) {
      return { refusal: { messageKey: 'returns.do.ir1_no_books' } };
    }

    const warnings: string[] = [];
    // Costs and expenses, the year's own income tax aside: a filer whose only «expense» is the tax has
    // reported no cost, and keeps the exención of box 6.
    const expenses = round2(books.revenue - books.resultBeforeTax);
    const reportsCosts = expenses > 0;

    const boxA = books.revenue;
    const box1 = books.resultBeforeTax;
    const box5 = round2(box1 + stated['gastosNoAdmitidos'] - stated['ingresosExentos'] - stated['dividendos']);
    const box6 = reportsCosts ? 0 : IR1_EXEMPTION_2017_2026;
    const educationCap = round2(Math.min(Math.max(box5 - box6, 0) * 0.1, IR1_EXEMPTION_2017_2026 * 0.25));
    let box7 = stated['gastosEducativos'];
    if (box7 > educationCap) {
      warnings.push(
        `Los gastos educativos que indicas (${money(box7)}) superan el tope de la casilla 7: 10 % de las casillas 5 − 6 y 25 % de la exención contributiva. Se toma ${money(educationCap)}.`,
      );
      box7 = educationCap;
    }
    const box8 = stated['gananciaAcciones'];
    const box9 = stated['gananciaInmuebles'];
    const box10 = round2(Math.max(box5 - box6 - box7 + box8 + box9, 0));
    const box11 = ir1LiquidatedTax(box10, box6 > 0);

    // Anexo A, II: what the product recorded, and what the filer states it did not.
    const withheld = await dataset.withholdingsSuffered();
    const a22 = round2(withheld.filter((row) => row.payerType === 'GOVERNMENT').reduce((sum, row) => sum + row.incomeTaxWithheld, 0));
    const recordedOthers = round2(withheld.filter((row) => row.payerType !== 'GOVERNMENT').reduce((sum, row) => sum + row.incomeTaxWithheld, 0));
    const a23 = stated['retencionesSalarios'];
    const a27 = round2(recordedOthers + stated['otrasRetenciones']);
    const a28 = round2(a22 + a23 + a27);
    if (recordedOthers > 0) {
      warnings.push(
        `Las retenciones de ISR que tus clientes registraron (${money(recordedOthers)}) van aquí en la casilla 27 del Anexo A; pásalas a la 24 (honorarios), 25 (alquiler) o 26 (intereses) según cada certificación. El total de la casilla 28 no cambia.`,
      );
    }

    const box12 = stated['anticiposPagados'];
    const box13 = a28;
    const box14 = stated['otrosPagos'];
    const box15 = stated['saldoFavorAnterior'];
    const difference = round2(box11 - box12 - box13 - box14 - box15);
    const box16 = Math.max(difference, 0);
    const box17 = Math.max(-difference, 0);

    // Anticipos for the next fiscal year (sheet «Anticipos»).
    const advanceBase = round2(Math.max(box10 - box8 - box9, 0));
    const advanceTax = ir1LiquidatedTax(advanceBase, box6 > 0);
    const advanceNet = round2(Math.max(advanceTax - box13, 0));
    const owesAdvances = advanceNet > ADVANCE_THRESHOLD;
    const june = owesAdvances ? round2(advanceNet * 0.5) : 0;
    const september = owesAdvances ? round2(advanceNet * 0.3) : 0;
    const december = owesAdvances ? round2(advanceNet - june - september) : 0;

    if (books.unclassified.length > 0) {
      warnings.push(`Cuentas con movimiento sin tipo contable, fuera del borrador: ${books.unclassified.join(', ')}.`);
    }
    if (books.misfiledIncomeTax.length > 0) warnings.push(misfiledIncomeTaxWarning('1', books.misfiledIncomeTax));
    const inventoryMethod = inventoryMethodWarning(
      books.byCategory.get('COST_OF_GOODS_SOLD') ?? 0,
      'las casillas 15 a 20 del Anexo B',
    );
    if (inventoryMethod) warnings.push(inventoryMethod);

    const lines = [
      `BORRADOR IR-1 ${fiscalYear} — Cédula ${filer.number} — ejercicio ${dataset.period.from} al ${dataset.period.to}`,
      'No es un archivo de la DGII: lleva estas cifras a la plantilla IR-1 Versión 2018 y presenta la declaración en la Oficina Virtual.',
      '',
      'II. RENTA NETA IMPONIBLE',
      'Casilla|Concepto|Monto|Origen',
      `A|Ingresos (casilla 14 del Anexo B)|${money(boxA)}|Libros`,
      `1|Beneficio o pérdida neta antes del impuesto (Anexo B)|${money(box1)}|Libros, sin asientos de cierre`,
      `2|Gastos no admitidos|${money(stated['gastosNoAdmitidos'])}|Lo indicas`,
      `3|Ingresos exentos|${money(stated['ingresosExentos'])}|Lo indicas`,
      `4|Ingresos por dividendos|${money(stated['dividendos'])}|Lo indicas`,
      `5|Renta neta (1 + 2 − 3 − 4)|${money(box5)}|Cálculo`,
      `6|Exención contributiva|${money(box6)}|${reportsCosts ? 'No aplica: reportas costos o gastos' : 'RD$416,220: no reportas costos ni gastos'}`,
      `7|Exención por gastos en educación (Ley 179-09)|${money(box7)}|Lo indicas, con su tope`,
      `8|Ganancia de capital por venta de acciones|${money(box8)}|Lo indicas`,
      `9|Ganancia de capital por venta o aporte de inmuebles|${money(box9)}|Lo indicas`,
      `10|Renta neta imponible (5 − 6 − 7 + 8 + 9)|${money(box10)}|Cálculo`,
      '',
      'III. LIQUIDACIÓN',
      `11|Impuesto liquidado (escala del art. 296 sobre la casilla 10)|${money(box11)}|Cálculo`,
      `12|Anticipos pagados|${money(box12)}|Lo indicas`,
      `13|Retenciones (casilla 28 del Anexo A)|${money(box13)}|Cálculo`,
      `14|Otros pagos|${money(box14)}|Lo indicas`,
      `15|Saldo a favor del ejercicio anterior|${money(box15)}|Lo indicas`,
      `16|Diferencia a pagar|${money(box16)}|Cálculo`,
      `17|Saldo a favor|${money(box17)}|Cálculo`,
      '18–21|Mora e interés indemnizatorio|—|No se calculan',
      `22|Total a pagar (sin recargos)|${money(box16)}|Cálculo`,
      '',
      'ANEXO A — II. RETENCIONES',
      `22|Retenciones de entidades estatales (Formato 623)|${money(a22)}|Cobros registrados`,
      `23|Retenciones por salarios|${money(a23)}|Lo indicas`,
      '24–26|Honorarios, alquiler, intereses|0.00|Ver la casilla 27',
      `27|Otras retenciones|${money(a27)}|Cobros registrados y lo que indicas`,
      `28|Total de retenciones|${money(a28)}|Cálculo`,
      '',
      `ANTICIPOS DEL EJERCICIO ${fiscalYear + 1}`,
      `Base|Renta neta imponible sin ganancias de capital (10 − 8 − 9)|${money(advanceBase)}|Cálculo`,
      `Impuesto|Impuesto liquidado sujeto a anticipos, menos retenciones|${money(advanceNet)}|Cálculo`,
      `Junio|50 %|${money(june)}|Cálculo`,
      `Septiembre|30 %|${money(september)}|Cálculo`,
      `Diciembre|20 %|${money(december)}|Cálculo`,
      '',
      'AVISOS',
      ...warnings.map((warning) => `- ${warning}`),
      `- Escala del ejercicio ${fiscalYear}: la del art. 296 con exención de RD$416,220, la que aplica la plantilla IR-1 Versión 2018. Desde el ejercicio 2027 rige la escala de la Ley 30-26 (art. 10), con exención de RD$480,000.`,
      '- Los anticipos solo se deben si el impuesto que los genera supera RD$1,000.',
    ];
    return { file: lines.join(LINE_BREAK), records: 1 };
  },
  fileName: (period) => `IR-1_borrador_${period.year}.txt`,
};

/** An `AMOUNT` option (`parseReturnAmount`, which the engine already checked); unstated is 0. */
function amountOption(raw: string | undefined): number | null {
  if ((raw ?? '').trim() === '') return 0;
  return parseReturnAmount(raw);
}
