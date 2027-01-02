import type {
  MarketReturnFiling,
  MarketReturnResult,
  ReturnAuthorityStanding,
  ReturnDataset,
  ReturnPurchaseRecord,
  ReturnSalesRecord,
  ReturnWithholdingSuffered,
} from '../../contracts';
import { dominicanIdentifierOf, isPersonalDominicanIdentifier } from '../identity';
import { checkReceivedNcf } from '../purchases';
import { dgiiPeriod, digitsOnly, LINE_BREAK, money, round2 } from './formats';
import { declaredSales } from './declared-sales';
import { paidWithin } from './purchases-606';
import { RST_ITBIS_REGIME } from '../taxes';
import { incomeTypeDigit, typeOf } from './sales-607';
import { simplifiedRegimeDispensation } from './simplified-regime-dispensation';

/**
 * IT-1 — Declaración jurada y/o pago del ITBIS, with its Anexo A: a DRAFT of the figures.
 *
 * Not a file the DGII receives. The IT-1 and its Anexo A are typed into the Oficina Virtual, after
 * the 606 and the 607 of the period are accepted, by day 20 of the following month (the next
 * business day when it is not one). An issuer of e-CF types the Anexo A's boxes 1 to 8 by hand —
 * the OFV fills them from the 607 only for the paper NCF — so this draft gives every box the
 * product can derive from its own records, box by box, and names the ones it cannot.
 *
 * Box numbers and formulas are the DGII's «Instructivo Llenado del Formulario IT-1 2020»
 * (updated edition of July 2026; same numbering as the 2019 one, which it supersedes: it adds the
 * e-CF types to the Anexo A's boxes 1 to 8 and renames the PST boxes 44-46 and 53-55 to the
 * «Régimen Simplificado de Tributación» (RST)). Its section A heads boxes 39 to 43 as «40» to
 * «43» twice; its own formulas (42 = 39 + 40, 50 = 18 % of 41, 51 = 18 % of 42, 52 = 18 % of 43
 * × 0.30) fix the numbering used here. Both are archived with their text in
 * `docs/fiscal/do-republica-dominicana/12-declaraciones/`. *Verificar con contador local.*
 *
 * What it reads, and how:
 *
 * * Sales: every comprobante of the 607 and of the «Resumen de Facturas de Consumo», whatever its
 *   amount — the Anexo counts them all by type. Annulled ones are the 608's and are not here.
 * * A credit note past thirty days from the sale gives back the price without the ITBIS
 *   (Código Tributario art. 338; Reglamento 293-11 art. 8; DGII Consultas 18-2024 and 5-2025): the
 *   sale stays taxed. It is counted as a note (box 4), added back as another operation (box 9, as
 *   the instructivo says) and stated in box 43; it reduces no rate.
 * * The split of the IT-1's section II is read from each line's stored treatment and rate, never
 *   inferred from a total: exports (B16 / E46) by goods and services, sales to special regimes
 *   (B14 / E44) as exempt by destination, exempt or zero-rated local lines under art. 343, and taxed
 *   lines by rate. A note follows the comprobante it modifies.
 * * Purchases: the 606's own figures. «ITBIS llevado al costo» is not deductible (box 47); «ITBIS
 *   sujeto a proporcionalidad» is box 53; the rest of the ITBIS facturado is deductible. A
 *   supplier's credit note subtracts. The columns are the 606's: goods are «compras locales» and
 *   services «servicios», pro rata of each comprobante's amounts.
 * * A bill of an earlier month is in the 606 a second time in the month it was paid, to report what
 *   was withheld then. Its ITBIS was deducted in its own month and is not deducted again: only its
 *   withholding is this period's.
 * * A purchase from a taxpayer under the RST is the exception to both: the whole ITBIS is withheld,
 *   and is deductible only in the period that withholding is paid (Decreto 265-19, art. 9, párrafo
 *   II). It is deducted in the month of the payment, and in no month before it.
 * * Withholdings: those the company made, from the 606 lines that carry them in this period (the
 *   606's own rule), classified by who was withheld from; those made to the company (boxes 29 and
 *   31), from the receipts dated in this period, whichever month the comprobante they paid is of.
 *
 * What it does not compute: surcharges and interest. The 2020 instructivo (boxes 35-36 and 64-65)
 * states Ley 30-26's 3 % per month or fraction plus the monthly interest the DGII sets each year (1.10 % in 2026, CT art. 27), and keeps 10 %
 * plus 4 % a month for debts before June 2026; the OFV and the DGII's calculator compute them on
 * the day it is filed.
 */

/** Anexo A, section II: the box for each comprobante type the company issues. */
const ANNEX_TYPE_BOXES: Readonly<Record<string, number>> = {
  B01: 1, E31: 1,
  B02: 2, E32: 2,
  B03: 3, E33: 3,
  B04: 4, E34: 4,
  B12: 5,
  B14: 6, E44: 6,
  B15: 7, E45: 7,
  B16: 8, E46: 8,
};
const CREDIT_NOTES = new Set(['B04', 'E34']);
const NOTES = new Set(['B03', 'E33', 'B04', 'E34']);
const EXPORTS = new Set(['B16', 'E46']);
const SPECIAL_REGIMES = new Set(['B14', 'E44']);
const GOVERNMENT = new Set(['B15', 'E45']);
/** Comprobantes de compras: issued by the buyer to an informal supplier (Norma General 05-19). */
const PURCHASE_RECORDS = new Set(['B11', 'E41']);

/** IT-1 section II.B: the box for each rate, and the box of the ITBIS it yields (section III). */
const RATES: readonly { rate: number; base: number; tax: number }[] = [
  { rate: 0.18, base: 11, tax: 16 },
  { rate: 0.16, base: 12, tax: 17 },
  { rate: 0.09, base: 13, tax: 18 },
  { rate: 0.08, base: 14, tax: 19 },
];

/** IT-1 section A: what a withholding of ITBIS is, by Norma General. */
const THIRTY_PERCENT_SERVICES = new Set(['PROFESSIONAL', 'MOVABLE_RENTAL']);
const FULL_WITHHOLDING_SERVICES = new Set(['SECURITY', 'COMMISSIONS']);

const STANDARD_RATE = 0.18;
const REDUCED_RATE = 0.16;

/**
 * The amounts only the taxpayer holds, by the option the IT-1 declares for each: its own name, the
 * box it fills and what the draft says when it was not stated.
 */
const IT1_TAXPAYER_AMOUNTS = [
  { name: 'saldoAFavorAnterior', labelKey: 'returns.do.option.it1_prior_credit', unstated: 'IT-1 casilla 29: el «nuevo saldo a favor» (casilla 34) de la declaración anterior, tal como se presentó' },
  { name: 'saldosCompensables', labelKey: 'returns.do.option.it1_offsettable_balances', unstated: 'IT-1 casilla 28: saldos compensables autorizados (otros impuestos) y reembolsos' },
  { name: 'otrosPagosComputables', labelKey: 'returns.do.option.it1_other_payments', unstated: 'IT-1 casilla 31: otros pagos computables a cuenta' },
  { name: 'compensacionesAutorizadas', labelKey: 'returns.do.option.it1_authorized_offsets', unstated: 'IT-1 casilla 32: compensaciones y reembolsos autorizados' },
  { name: 'retencionesTarjeta', labelKey: 'returns.do.option.it1_card_withholdings', unstated: 'Anexo A casilla 27: retenciones por ventas con tarjeta (consulta «Norma 08-04» en la Oficina Virtual)' },
  { name: 'itbisImportaciones', labelKey: 'returns.do.option.it1_import_itbis', unstated: 'Anexo A, columna «Importaciones»: el ITBIS pagado en la DGA' },
  { name: 'itbisPercibido', labelKey: 'returns.do.option.it1_perceived_itbis', unstated: 'Anexo A casilla 32: el ITBIS que la DGA te percibió como importador antes de inscribirte en el ITBIS (Código Tributario, art. 354-1)' },
] as const;

export const itbisIt1: MarketReturnFiling = {
  code: 'IT-1',
  labelKey: 'returns.do.it1',
  periodicity: 'MONTHLY',
  mediaType: 'text/plain; charset=utf-8',
  extension: 'txt',
  // Typed into the OFV, not uploaded, and due on day 20 where the market's calendar tracks day 15:
  // the calendar follows the 606 and 607 it is built from.
  tracked: false,
  dispensation: (facts) => simplifiedRegimeDispensation('IT-1', facts),
  // What only the taxpayer holds — the last IT-1 as filed, the DGII's own records of what card
  // processors and customs collected — stated when the draft is generated, so the liquidation is
  // whole (audit 2026-12-18, R-10). Unstated, each is zero and the draft says it is to be typed.
  options: IT1_TAXPAYER_AMOUNTS.map(({ name, labelKey }) => ({ name, labelKey, kind: 'AMOUNT' as const })),
  async build(dataset: ReturnDataset, options: Readonly<Record<string, string>> = {}): Promise<MarketReturnResult> {
    const stated = statedAmounts(options);
    const [allSales, purchases, withholdings] = await Promise.all([dataset.sales(), dataset.purchases(), dataset.withholdingsSuffered()]);
    const { declared: sales, onRejected } = declaredSales(allSales);

    const unknownType = sales.filter((sale) => !ANNEX_TYPE_BOXES[typeOf(sale.fiscalNumber, sale.documentType)]);
    if (unknownType.length > 0) {
      return refuse('compliance.report_it1_document_type_unknown', {
        count: unknownType.length,
        documents: unknownType.slice(0, 10).map((sale) => sale.fiscalNumber).join(', '),
      });
    }
    // Section IV splits the sales by the income type each comprobante declared (F-06).
    const withoutIncomeType = sales.filter((sale) => !incomeTypeDigit(sale.fiscalAttributes['tipoIngreso']));
    if (withoutIncomeType.length > 0) {
      return refuse('compliance.report_it1_income_type_missing', {
        count: withoutIncomeType.length,
        documents: withoutIncomeType.slice(0, 10).map((sale) => sale.fiscalNumber).join(', '),
      });
    }
    const withoutLines = sales.filter((sale) => !sale.lines);
    if (withoutLines.length > 0) {
      return refuse('compliance.report_it1_lines_missing', {
        count: withoutLines.length,
        documents: withoutLines.slice(0, 10).map((sale) => sale.fiscalNumber).join(', '),
      });
    }
    const unknownRate = sales.filter(
      (sale) => !sale.lateCreditNote && (sale.lines ?? []).some((line) => line.treatment === 'TAXED' && !rateBox(line.rate)),
    );
    if (unknownRate.length > 0) {
      return refuse('compliance.report_it1_rate_unknown', {
        count: unknownRate.length,
        documents: unknownRate.slice(0, 10).map((sale) => sale.fiscalNumber).join(', '),
      });
    }

    const warnings: string[] = [];
    if (onRejected.length > 0) {
      warnings.push(
        `- ${onRejected.length} nota(s) modifica(n) un comprobante que la DGII rechazó y no se restan: ${onRejected
          .slice(0, 10)
          .map((note) => `${note.fiscalNumber} (modifica ${note.modifiedFiscalNumber ?? '—'})`)
          .join(', ')}. Un e-CF rechazado no es válido y no está en ninguna declaración, así que la nota no tiene qué modificar. Reemite el comprobante corregido; la nota se declara cuando modifique uno válido.`,
      );
    }
    const standing = authorityStanding(sales, warnings);
    const annex = annexSales(sales, warnings);
    const suffered = itbisSuffered(withholdings, sales, dataset.period, warnings);
    const operations = it1Operations(sales, annex.box11, warnings);
    // A purchase whose own E41 the DGII rejected gives no ITBIS to deduct while nothing valid backs
    // it; what was withheld from the supplier is owed all the same, so section A keeps it (QA-01).
    const backed = purchases.filter((document) => !document.withoutValidDocument);
    const unbacked = purchases.filter((document) => document.withoutValidDocument);
    if (unbacked.length > 0) {
      warnings.push(
        `- ${unbacked.length} compra(s) respaldada(s) por un comprobante propio que la DGII rechazó no suma(n) ITBIS deducible: ${unbacked
          .slice(0, 10)
          .map((document) => document.fiscalNumber ?? document.reference)
          .join(', ')}${unbacked.length > 10 ? '…' : ''}. Reemite el comprobante o anula la compra antes de declarar.`,
      );
    }
    const paid = itbisPaid(backed, dataset, operations, warnings, stated.itbisImportaciones);
    // Anexo A, box 27: what card processors withheld (Norma 08-04), which the OFV's own consultation
    // states. Box 32: what customs collected in advance from an importer not yet registered, which it
    // may credit once it is (CT art. 354-1, párrafo IV). Box 33 then totals every computable payment.
    const box27 = stated.retencionesTarjeta;
    const box32 = stated.itbisPercibido;
    const box33 = round2(suffered.box33 + box27 + box32);
    if (box32 > 0) {
      warnings.push(
        `- El ITBIS percibido por la DGA (${money(box32)}) está en la casilla 32 del Anexo A y suma en la 33. La ley permite acreditarlo si es de períodos no prescritos (Código Tributario, art. 354-1, párrafo IV), pero el instructivo dice que la casilla no está habilitada mientras no haya normas de percepción: si la Oficina Virtual no te deja digitarla, la casilla 33 es ${money(round2(box33 - box32))}; pregunta a la DGII cómo acreditarlo.`,
      );
    }
    const withheld = itbisWithheld(purchases, dataset, warnings);

    // III. Liquidación.
    const tax = (box: number) => round2(operations.byRate[box] ?? 0);
    const it1: Record<number, number> = {};
    for (const { rate, base, tax: taxBox } of RATES) it1[taxBox] = round2(tax(base) * rate);
    it1[20] = 0; // 18 % of box 15, which is typed by hand.
    it1[21] = round2(it1[16] + it1[17] + it1[18] + it1[19] + it1[20]);
    // The form computes the ITBIS from the bases; the documents charged it line by line, and on the
    // excise too where there was one. Told, so a difference is not discovered at the OFV.
    const charged = round2(
      sales.reduce((total, sale) => total + (CREDIT_NOTES.has(typeOf(sale.fiscalNumber, sale.documentType)) ? -1 : 1) * sale.taxAmount, 0),
    );
    if (Math.abs(charged - it1[21]) >= 1) warnings.push(taxDifference(charged, it1[21], operations.taxCauses));
    it1[22] = paid.box56.local;
    it1[23] = paid.box56.services;
    it1[24] = paid.box56.imports;
    it1[25] = round2(it1[22] + it1[23] + it1[24]);
    it1[26] = Math.max(0, round2(it1[21] - it1[25]));
    it1[27] = Math.max(0, round2(it1[25] - it1[21]));
    it1[28] = stated.saldosCompensables;
    it1[29] = stated.saldoAFavorAnterior;
    it1[30] = box33;
    it1[31] = stated.otrosPagosComputables;
    it1[32] = stated.compensacionesAutorizadas;
    const credits = round2(it1[28] + it1[29] + it1[30] + it1[31] + it1[32]);
    it1[33] = Math.max(0, round2(it1[26] - credits));
    it1[34] = it1[26] > 0 ? Math.max(0, round2(credits - it1[26])) : round2(it1[27] + credits);
    it1[35] = 0;
    it1[36] = 0;
    it1[37] = 0;
    it1[38] = round2(it1[33] + it1[35] + it1[36] + it1[37]);
    // C. and total general: the withholdings' own liquidation, then both together.
    const box67 = withheld.box62;
    const box68 = round2(it1[38] + box67);

    const lines: string[] = [
      `BORRADOR IT-1 y Anexo A — RNC ${digitsOnly(dataset.filer.taxId)} — período ${dgiiPeriod(dataset.period)}`,
      'No es un archivo de la DGII: las cifras se digitan en la Oficina Virtual (Declaraciones Juradas > IT1 – Declaración del ITBIS/ANEXOS), después del 606 y el 607 del período, a más tardar el día 20 del mes siguiente.',
      'Casilla|Concepto|Valor',
      '',
      'ANEXO A — II. Operaciones reportadas en el 607 por tipo de NCF (cantidad|monto sin impuestos)',
      ...ANNEX_BOX_LABELS.map(([box, label]) => `${box}|${label}|${annex.count[box] ?? 0}|${money(annex.amount[box] ?? 0)}`),
      `11|Total operaciones (1+2+3-4+5+6+7+8+9-10)||${money(annex.box11)}`,
      '',
      'ANEXO A — III. Por tipo de venta (monto total incluyendo impuestos)',
      ...SETTLEMENT_BOXES.map(([box, label, key]) => `${box}|${label}|${money(annex.settlement[key])}`),
      `19|Total operaciones por tipo de venta|${money(annex.box19)}`,
      '',
      'ANEXO A — IV. Por tipo de ingreso (sin impuestos)',
      ...INCOME_BOXES.map(([box, label]) => `${box}|${label}|${money(annex.income[box] ?? 0)}`),
      `26|Total por tipo de ingreso|${money(annex.box26)}`,
      '',
      'ANEXO A — V. Pagos computables por retenciones / percepción',
      `27|Retenciones por ventas con tarjeta (Norma 08-04)|${money(box27)}`,
      `28|Retenciones por pasajes aéreos (Norma 02-05, BSP-IATA)|${money(0)}`,
      `29|Otras retenciones (Norma 02-05)|${money(suffered.box29)}`,
      `30|Retenciones por paquetes de alojamiento|${money(0)}`,
      `31|Retenciones de entidades del Estado|${money(suffered.box31)}`,
      `32|ITBIS percibido (importaciones, art. 354-1 CT)|${money(box32)}`,
      `33|Total pagos computables (27 a 32)|${money(box33)}`,
      '',
      'ANEXO A — VI y VII. Constructoras y comisionistas (casillas 34 a 42): se completan a mano; el producto no distingue esas operaciones.',
      '',
      'ANEXO A — VIII. Datos informativos',
      `43|Notas de crédito emitidas con más de 30 días desde la facturación (art. 338 CT)|${money(annex.box43)}`,
      `44|Compras a contribuyentes de regímenes especiales (del 606)|${money(paid.box44)}`,
      '',
      'ANEXO A — IX. ITBIS pagado (compras locales|servicios|importaciones|total)',
      ...PAID_BOXES.map(([box, label]) => `${box}|${label}|${columns(paid.rows[box])}`),
      `54|Coeficiente de proporcionalidad ((casillas 2+5+10 del IT-1) / casilla 1 del IT-1 × 100)|${paid.coefficient === null ? '' : paid.coefficient.toFixed(2)}`,
      `55|ITBIS admitido por proporcionalidad (53 × 54)|${columns(paid.rows[55])}`,
      `56|Total ITBIS deducible (52+55)|${columns(paid.rows[56])}`,
      `—|Informativo: ITBIS por adelantar del 606 (no puede ser menor que la casilla 56 en compras locales y servicios)|${money(paid.advance606)}`,
      '',
      'IT-1 — II. Ingresos por operaciones',
      `1|Total de operaciones del período (casilla 11 del Anexo A)|${money(operations.box1)}`,
      `2|Exportaciones de bienes (art. 342 CT)|${money(operations.exempt[2])}`,
      `3|Exportaciones de servicios (art. 344 CT; art. 14 j, Reglamento 293-11)|${money(operations.exempt[3])}`,
      `4|Ventas locales exentas (art. 343 CT)|${money(operations.exempt[4])}`,
      `5|Ventas exentas por destino (regímenes especiales)|${money(operations.exempt[5])}`,
      `6|No sujetas por servicios de construcción (casilla 38 del Anexo A)|${money(0)}`,
      `7|No sujetas por comisiones (casilla 42 del Anexo A)|${money(0)}`,
      `8|Ventas locales de bienes exentos (art. 343 párrafos III y IV CT)|${money(0)}`,
      `9|Total operaciones no gravadas (2 a 8)|${money(operations.box9)}`,
      `10|Total operaciones gravadas (1-9)|${money(operations.box10)}`,
      `11|Gravadas al 18 %|${money(tax(11))}`,
      `12|Gravadas al 16 %|${money(tax(12))}`,
      `13|Gravadas al 9 % (Ley 690-16)|${money(tax(13))}`,
      `14|Gravadas al 8 % (Ley 690-16)|${money(tax(14))}`,
      `15|Ventas de activos depreciables categorías 2 y 3|${money(0)}`,
      '',
      'IT-1 — III. Liquidación',
      ...LIQUIDATION_LABELS.map(([box, label]) => `${box}|${label}|${money(it1[box])}`),
      '',
      'IT-1 — IV. Penalidades: el borrador no las calcula. Desde la Ley 30-26 el recargo es de 3 % por mes o fracción, con tope de 100 %, más el interés indemnizatorio mensual que la DGII fija cada año (1.10 % en 2026; CT art. 27); el 10 % y 4 % solo rige para deudas anteriores a junio de 2026 (instructivo IT-1 2020). Usa la calculadora de la DGII o la Oficina Virtual.',
      `38|Total a pagar (33+35+36+37)|${money(it1[38])}`,
      '',
      'IT-1 — A. ITBIS retenido (montos pagados|ITBIS)',
      ...WITHHELD_LABELS.map(([box, label]) => `${box}|${label}|${money(withheld.boxes[box] ?? 0)}`),
      `—|Informativo: ITBIS retenido en el 606 del período (la casilla 60 no puede ser menor)|${money(withheld.reported606)}`,
      '',
      'IT-1 — C. Monto a pagar por retenciones',
      `67|Total a pagar (62+64+65+66)|${money(box67)}`,
      `68|TOTAL GENERAL (38+67)|${money(box68)}`,
      '',
      'Informativo — estado ante la DGII de los comprobantes declarados (cantidad|monto sin impuestos|ITBIS; las notas de crédito restan)',
      ...STANDING_ROWS.map(([key, label]) => `—|${label}|${standing[key].count}|${money(standing[key].net)}|${money(standing[key].tax)}`),
      '',
      'AVISOS',
      ...STANDING_NOTES,
      ...unstatedNotes(stated),
      ...warnings,
    ];
    return { file: lines.join(LINE_BREAK), records: sales.length + purchases.length };
  },
  fileName: (period) => `IT-1_borrador_${dgiiPeriod(period)}.txt`,
};

const ANNEX_BOX_LABELS: readonly (readonly [number, string])[] = [
  [1, 'Comprobantes válidos para crédito fiscal (01 y 31)'],
  [2, 'Comprobantes de consumo (02 y 32)'],
  [3, 'Notas de débito (03 y 33)'],
  [4, 'Notas de crédito (04 y 34)'],
  [5, 'Registro único de ingresos (12)'],
  [6, 'Regímenes especiales (14 y 44)'],
  [7, 'Gubernamentales (15 y 45)'],
  [8, 'Exportaciones (16 y 46)'],
  [9, 'Otras operaciones (positivas): notas de crédito de más de 30 días'],
  [10, 'Otras operaciones (negativas)'],
];

type SettlementKey = 'cash' | 'transfer' | 'card' | 'credit' | 'giftCard' | 'swap' | 'other';
const SETTLEMENT_BOXES: readonly (readonly [number, string, SettlementKey])[] = [
  [12, 'Efectivo', 'cash'],
  [13, 'Cheque / transferencia', 'transfer'],
  [14, 'Tarjeta débito / crédito', 'card'],
  [15, 'A crédito', 'credit'],
  [16, 'Bonos o certificados de regalo', 'giftCard'],
  [17, 'Permutas', 'swap'],
  [18, 'Otras formas de venta', 'other'],
];

const INCOME_BOXES: readonly (readonly [number, string])[] = [
  [20, 'Ingresos por operaciones (no financieros)'],
  [21, 'Ingresos financieros'],
  [22, 'Ingresos extraordinarios'],
  [23, 'Ingresos por arrendamientos'],
  [24, 'Ingresos por venta de activos depreciables'],
  [25, 'Otros ingresos'],
];

const PAID_BOXES: readonly (readonly [number, string])[] = [
  [45, 'No deducible: en operaciones de productores de bienes o servicios exentos'],
  [46, 'No deducible: a incluir en activos (categoría I)'],
  [47, 'No deducible: otros (ITBIS llevado al costo en el 606)'],
  [48, 'Total ITBIS no deducible (45+46+47)'],
  [49, 'Deducible: en la producción y/o venta de bienes exportados'],
  [50, 'Deducible: en la producción y/o venta de bienes gravados'],
  [51, 'Deducible: en la prestación de servicios gravados'],
  [52, 'Total ITBIS deducible no sujeto a proporcionalidad (49+50+51)'],
  [53, 'ITBIS sujeto a proporcionalidad (art. 349 CT; art. 17, Reglamento 50-13)'],
];

const LIQUIDATION_LABELS: readonly (readonly [number, string])[] = [
  [16, 'ITBIS cobrado (18 % de la casilla 11)'],
  [17, 'ITBIS cobrado (16 % de la casilla 12)'],
  [18, 'ITBIS cobrado (9 % de la casilla 13)'],
  [19, 'ITBIS cobrado (8 % de la casilla 14)'],
  [20, 'ITBIS cobrado por activos depreciables (18 % de la casilla 15)'],
  [21, 'Total ITBIS cobrado'],
  [22, 'ITBIS pagado en compras locales (casilla 56 del Anexo A)'],
  [23, 'ITBIS pagado por servicios deducibles (casilla 56 del Anexo A)'],
  [24, 'ITBIS pagado en importaciones (casilla 56 del Anexo A)'],
  [25, 'Total ITBIS deducible'],
  [26, 'Impuesto a pagar'],
  [27, 'Saldo a favor'],
  [28, 'Saldos compensables autorizados y/o reembolsos'],
  [29, 'Saldo a favor anterior'],
  [30, 'Total pagos computables por retenciones (casilla 33 del Anexo A)'],
  [31, 'Otros pagos computables a cuenta'],
  [32, 'Compensaciones y/o reembolsos autorizados'],
  [33, 'Diferencia a pagar'],
  [34, 'Nuevo saldo a favor'],
];

const WITHHELD_LABELS: readonly (readonly [number, string])[] = [
  [39, 'Servicios sujetos a retención, personas físicas'],
  [40, 'Servicios sujetos a retención, entidades no lucrativas (Norma 01-11)'],
  [41, 'Total personas físicas y entidades no lucrativas (39+40)'],
  [42, 'Servicios sujetos a retención, sociedades (Norma 07-09)'],
  [43, 'Servicios sujetos a retención del 30 %, sociedades (Normas 02-05 y 07-07)'],
  [44, 'Bienes o servicios de contribuyentes acogidos al RST al 18 %'],
  [45, 'Bienes o servicios de contribuyentes acogidos al RST al 16 %'],
  [46, 'Total RST (44+45)'],
  [47, 'Bienes con comprobante de compras al 18 % (Norma 05-19)'],
  [48, 'Bienes con comprobante de compras al 16 % (Norma 05-19)'],
  [49, 'Total comprobantes de compras (47+48)'],
  [50, 'ITBIS: personas físicas y entidades no lucrativas (18 % de 41)'],
  [51, 'ITBIS: sociedades (18 % de 42)'],
  [52, 'ITBIS: sociedades al 30 % (18 % de 43 × 0.30)'],
  [53, 'ITBIS retenido a contribuyentes del RST (18 % de 44)'],
  [54, 'ITBIS retenido a contribuyentes del RST (16 % de 45)'],
  [55, 'Total ITBIS retenido a contribuyentes del RST (53+54)'],
  [56, 'ITBIS: comprobantes de compras (18 % de 47)'],
  [57, 'ITBIS: comprobantes de compras (16 % de 48)'],
  [58, 'Total comprobantes de compras (56+57)'],
  [59, 'ITBIS percibido (no habilitada)'],
  [60, 'Impuesto a pagar (50+51+52+55+58+59)'],
  [61, 'Pagos computables a cuenta'],
  [62, 'Diferencia a pagar'],
  [63, 'Nuevo saldo a favor'],
];

/** The informative rows of the draft: the comprobantes by where they stand with the DGII (QA-14). */
const STANDING_ROWS: readonly (readonly [ReturnAuthorityStanding, string])[] = [
  ['ACCEPTED', 'Aceptados por la DGII'],
  ['AWAITING_VERDICT', 'Enviados, sin respuesta de la DGII todavía'],
  ['NOT_RECEIVED', 'No recibidos por la DGII: por transmitir, en contingencia o con error'],
  ['NOT_ELECTRONIC', 'Comprobantes en papel (serie B)'],
];

/** What every draft says, whatever the period: the boxes only the taxpayer can fill. */
const STANDING_NOTES: readonly string[] = [
  '- Se digitan a mano, porque el producto no registra esos datos. Anexo A: casillas 10, 28, 30, 34 a 42, 45 y 46. IT-1: casillas 8, 15 y 61; en la sección A, la 40 (entidades sin fines de lucro).',
  '- La casilla 54 es la fórmula del instructivo (2019 y 2020), que la Oficina Virtual valida. El art. 17 del Reglamento 50-13 excluye además del cálculo las ventas de activos de capital y las operaciones inmobiliarias y financieras no habituales: si las hubo, corrige las casillas del IT-1 antes de copiarla.',
];

/**
 * Why the ITBIS the comprobantes charged is not box 21 (QA-14), cause by cause and in amounts: the
 * ITBIS charged on lines the IT-1 declares exempt or zero-rated (an E44 or E46 that charged it is a
 * comprobante to correct, not a rounding), the ITBIS on the excise, and what is left, which is the
 * rounding of each line and each document against the rate applied to the box's total.
 */
function taxDifference(
  charged: number,
  box21: number,
  causes: { onUntaxed: number; untaxedDocuments: ReadonlyMap<string, number>; onExcise: number },
): string {
  const difference = round2(charged - box21);
  const onUntaxed = round2(causes.onUntaxed);
  const onExcise = round2(causes.onExcise);
  const rounding = round2(difference - onUntaxed - onExcise);
  const parts: string[] = [];
  if (onUntaxed !== 0) {
    const documents = [...causes.untaxedDocuments.entries()]
      .filter(([, tax]) => round2(tax) !== 0)
      .slice(0, 10)
      .map(([number, tax]) => `${number}: ${money(tax)}`)
      .join(', ');
    parts.push(
      `${money(onUntaxed)} es ITBIS cobrado en comprobantes que el IT-1 declara exentos o de tasa cero (exportaciones, regímenes especiales o líneas exentas: ${documents}). Un comprobante de ese tipo no lleva ITBIS: corrígelo antes de declarar`,
    );
  }
  if (onExcise !== 0) parts.push(`${money(onExcise)} es el ITBIS sobre el Impuesto Selectivo al Consumo`);
  if (Math.abs(rounding) >= 0.01) parts.push(`${money(rounding)} es redondeo por línea`);
  return `- El ITBIS facturado en los comprobantes del período suma ${money(charged)} y la casilla 21 (tasa × base) da ${money(box21)}; la diferencia es ${money(difference)}. De ella, ${parts.join('; ')}. Revísala antes de declarar.`;
}

/**
 * The period's comprobantes by where they stand with the DGII (QA-14), and a warning naming every
 * e-CF it has not accepted yet.
 *
 * They are all in the figures: the ITBIS is owed from the moment the comprobante is issued (Código
 * Tributario art. 338, numerals 1 and 3), whether or not the DGII has received it. But the DGII
 * crosses the IT-1 with the e-CF it holds, so one in contingency, in error or awaiting its verdict
 * is a difference it will ask about, and the taxpayer is told which before declaring.
 */
function authorityStanding(sales: readonly ReturnSalesRecord[], warnings: string[]) {
  const totals = Object.fromEntries(
    STANDING_ROWS.map(([key]) => [key, { count: 0, net: 0, tax: 0 }]),
  ) as Record<ReturnAuthorityStanding, { count: number; net: number; tax: number }>;
  const pending: string[] = [];
  for (const sale of sales) {
    const sign = CREDIT_NOTES.has(typeOf(sale.fiscalNumber, sale.documentType)) ? -1 : 1;
    const row = totals[sale.authority];
    row.count += 1;
    row.net += sign * sale.netAmount;
    row.tax += sign * sale.taxAmount;
    if (sale.authority === 'NOT_RECEIVED' || sale.authority === 'AWAITING_VERDICT') {
      pending.push(`${sale.fiscalNumber} (${sale.authority === 'NOT_RECEIVED' ? 'no recibido' : 'sin respuesta'})`);
    }
  }
  for (const row of Object.values(totals)) {
    row.net = round2(row.net);
    row.tax = round2(row.tax);
  }
  if (pending.length > 0) {
    const open = { net: totals.NOT_RECEIVED.net + totals.AWAITING_VERDICT.net, tax: totals.NOT_RECEIVED.tax + totals.AWAITING_VERDICT.tax };
    warnings.push(
      `- ${pending.length} e-CF del período todavía no están aceptados por la DGII (${money(open.net)} sin impuestos, ${money(open.tax)} de ITBIS): ${pending.slice(0, 10).join(', ')}${pending.length > 10 ? '…' : ''}. Están en estas cifras porque el ITBIS nace al emitir el comprobante (Código Tributario, art. 338), pero la DGII cruza esta declaración con los e-CF que recibió: transmítelos, o corrígelos si quedaron con error, antes de declarar.`,
    );
  }
  return totals;
}

/** Anexo A, sections II to V, and box 43: from the period's comprobantes. */
function annexSales(sales: readonly ReturnSalesRecord[], warnings: string[]) {
  const count: Record<number, number> = {};
  const amount: Record<number, number> = {};
  const settlement: Record<SettlementKey, number> = { cash: 0, transfer: 0, card: 0, credit: 0, giftCard: 0, swap: 0, other: 0 };

  for (const sale of sales) {
    const type = typeOf(sale.fiscalNumber, sale.documentType);
    const box = ANNEX_TYPE_BOXES[type];
    count[box] = (count[box] ?? 0) + 1;
    amount[box] = (amount[box] ?? 0) + sale.netAmount;
    if (sale.lateCreditNote) {
      count[9] = (count[9] ?? 0) + 1;
      amount[9] = (amount[9] ?? 0) + sale.netAmount;
    }
    // What the customers paid with: a credit note pays nothing, and the 607 states none for it.
    if (!CREDIT_NOTES.has(type)) {
      for (const key of Object.keys(settlement) as SettlementKey[]) settlement[key] += sale.settlement[key];
    }
  }

  const box11 = round2(
    (amount[1] ?? 0) + (amount[2] ?? 0) + (amount[3] ?? 0) - (amount[4] ?? 0) + (amount[5] ?? 0) + (amount[6] ?? 0) +
      (amount[7] ?? 0) + (amount[8] ?? 0) + (amount[9] ?? 0) - (amount[10] ?? 0),
  );
  for (const key of Object.keys(amount)) amount[Number(key)] = round2(amount[Number(key)]);
  for (const key of Object.keys(settlement) as SettlementKey[]) settlement[key] = round2(settlement[key]);
  const box19 = round2(Object.values(settlement).reduce((total, value) => total + value, 0));

  // IV: the total of box 11 by the income type each comprobante declared, frozen on it when it was
  // issued (audit 2026-12-13, F-06) — what its e-CF and its 607 line said. Each document enters
  // with the sign it has in box 11: a credit note subtracts, and a late credit note, which is also
  // in box 9, adds back what it subtracted. The boxes therefore add up to box 11 by construction.
  const byDigit: Record<number, number> = {};
  for (const sale of sales) {
    const type = typeOf(sale.fiscalNumber, sale.documentType);
    const contribution = (ANNEX_TYPE_BOXES[type] === 4 ? -sale.netAmount : sale.netAmount) + (sale.lateCreditNote ? sale.netAmount : 0);
    const digit = Number(incomeTypeDigit(sale.fiscalAttributes['tipoIngreso']));
    byDigit[digit] = (byDigit[digit] ?? 0) + contribution;
  }
  const income: Record<number, number> = Object.fromEntries(
    Object.entries(byDigit).map(([digit, total]) => [19 + Number(digit), round2(total)]),
  );

  if (settlement.card > 0) {
    warnings.push('- Hubo ventas con tarjeta: el ITBIS que retuvieron las adquirentes (Norma 08-04) va en la casilla 27; consúltalo en la Oficina Virtual.');
  }

  return {
    count,
    amount,
    box11,
    settlement,
    box19,
    income,
    box26: box11,
    box43: round2(amount[9] ?? 0),
  };
}

/**
 * Anexo A, section V, boxes 29 and 31: the ITBIS customers withheld when they paid. It counts in the
 * month of the receipt, so an invoice of July paid in August is here in August, and one of August paid
 * in September is not here yet.
 */
function itbisSuffered(
  withholdings: readonly ReturnWithholdingSuffered[],
  sales: readonly ReturnSalesRecord[],
  period: ReturnDataset['period'],
  warnings: string[],
) {
  let box29 = 0;
  let box31 = 0;
  const earlier = new Map<string, number>();
  const already = new Map<string, number>();
  for (const { fiscalNumber, issueDate, payerType, taxWithheld } of withholdings) {
    if (!taxWithheld) continue;
    if (payerType === 'GOVERNMENT' || GOVERNMENT.has(typeOf(fiscalNumber ?? '', null))) box31 += taxWithheld;
    else box29 += taxWithheld;
    const known = issueDate < period.from ? earlier : already;
    known.set(fiscalNumber ?? '—', (known.get(fiscalNumber ?? '—') ?? 0) + taxWithheld);
  }
  const sum = (amounts: Iterable<number>) => round2([...amounts].reduce((total, amount) => total + amount, 0));

  if (earlier.size > 0) {
    const named = [...earlier.keys()].slice(0, 10).join(', ');
    warnings.push(
      `- Las casillas 29 y 31 incluyen ${money(sum(earlier.values()))} de ITBIS que los clientes retuvieron en este período al pagar comprobantes de meses anteriores: ${named}${earlier.size > 10 ? '…' : ''}.`,
    );
  }
  const later = sum(sales.map((sale) => Math.max(0, sale.taxWithheld - (already.get(sale.fiscalNumber ?? '—') ?? 0))));
  if (later > 0) {
    warnings.push(
      `- ITBIS retenido por clientes sobre comprobantes de este período pero cobrado después de él (${money(later)}): se computa en el período en que se retuvo, no en este.`,
    );
  }
  return { box29: round2(box29), box31: round2(box31), box33: round2(box29 + box31) };
}

/** IT-1 section II: the period's operations by what the law makes of them, from the lines. */
function it1Operations(sales: readonly ReturnSalesRecord[], box1: number, warnings: string[]) {
  const exempt: Record<number, number> = { 2: 0, 3: 0, 4: 0, 5: 0 };
  const byRate: Record<number, number> = {};
  const taxedGoodsAndServices = { goods: 0, services: 0 };
  const mismatched: string[] = [];
  // Where the ITBIS the documents charged differs from the rate applied to the boxes (QA-14): each
  // cause measured, never guessed.
  const taxCauses = { onUntaxed: 0, untaxedDocuments: new Map<string, number>(), onExcise: 0 };

  for (const sale of sales) {
    const type = typeOf(sale.fiscalNumber, sale.documentType);
    // A late credit note leaves the sale taxed: it is box 9 of the Anexo, and no rate's.
    if (sale.lateCreditNote) continue;
    const sign = CREDIT_NOTES.has(type) ? -1 : 1;
    // A note is what the comprobante it modifies was: a note on an export reduces exports.
    const kind = NOTES.has(type) && sale.modifiedFiscalNumber ? typeOf(sale.modifiedFiscalNumber, null) : type;
    const lines = sale.lines ?? [];
    for (const line of lines) {
      const amount = sign * line.base;
      const taxed = !EXPORTS.has(kind) && !SPECIAL_REGIMES.has(kind) && line.treatment === 'TAXED';
      if (EXPORTS.has(kind)) exempt[line.service ? 3 : 2] += amount;
      else if (SPECIAL_REGIMES.has(kind)) exempt[5] += amount;
      else if (taxed) {
        const box = rateBox(line.rate) as number;
        byRate[box] = (byRate[box] ?? 0) + amount;
        taxedGoodsAndServices[line.service ? 'services' : 'goods'] += amount;
      } else exempt[4] += amount;

      if (!taxed && line.tax !== 0) {
        // ITBIS charged on a line the IT-1 declares exempt or zero-rated: an export, a sale to a
        // special regime, an exempt good. No rate's box holds it, so box 21 cannot.
        taxCauses.onUntaxed += sign * line.tax;
        taxCauses.untaxedDocuments.set(sale.fiscalNumber, (taxCauses.untaxedDocuments.get(sale.fiscalNumber) ?? 0) + sign * line.tax);
      } else if (taxed && sale.exciseAmount > 0) {
        // The ITBIS on the excise, where the excise is in its base: charged, and not on the base.
        taxCauses.onExcise += sign * (line.tax - line.rate * line.base);
      }
    }
    const lineTotal = lines.reduce((total, line) => total + line.base, 0);
    if (Math.abs(round2(lineTotal) - round2(sale.netAmount)) > 0.01) mismatched.push(sale.fiscalNumber);
  }

  for (const key of Object.keys(exempt)) exempt[Number(key)] = round2(exempt[Number(key)]);
  for (const key of Object.keys(byRate)) byRate[Number(key)] = round2(byRate[Number(key)]);
  const box9 = round2(exempt[2] + exempt[3] + exempt[4] + exempt[5]);
  const box10 = round2(box1 - box9);
  const taxed = round2(Object.values(byRate).reduce((total, value) => total + value, 0));

  if (mismatched.length > 0) {
    warnings.push(
      `- ${mismatched.length} comprobante(s) cuyas líneas no suman su monto facturado: ${mismatched.slice(0, 10).join(', ')}. Revisa la clasificación de la sección II.`,
    );
  }
  if (Math.abs(taxed - box10) > 0.01) {
    warnings.push(
      `- Las casillas 11 a 15 suman ${money(taxed)} y la casilla 10 es ${money(box10)}: la Oficina Virtual exige que coincidan. Revisa los comprobantes señalados arriba.`,
    );
  }
  if (exempt[4] > 0) {
    warnings.push('- Si alguna venta exenta corresponde a los párrafos III y IV del art. 343 CT, muévela de la casilla 4 a la 8.');
  }
  if (exempt[5] > 0) {
    warnings.push('- La casilla 5 recoge todo lo facturado con comprobante de regímenes especiales; un bien exento por naturaleza (art. 343) vendido con ese comprobante va en la casilla 4.');
  }
  // How the taxed sales divide between goods and services, as shares that sum to 1 (all goods when
  // there were none): what rows 50 and 51 of the Anexo follow.
  const taxedTotal = taxedGoodsAndServices.goods + taxedGoodsAndServices.services;
  const taxedMix =
    taxedTotal > 0
      ? { goods: taxedGoodsAndServices.goods / taxedTotal, services: taxedGoodsAndServices.services / taxedTotal }
      : { goods: 1, services: 0 };
  return { box1, exempt, box9, box10, byRate, taxedMix, taxCauses };
}

type Columns = { local: number; services: number; imports: number };
const NO_COLUMNS: Columns = { local: 0, services: 0, imports: 0 };

/** Anexo A, sections VIII (box 44) and IX: the ITBIS the company paid, from the 606's figures. */
function itbisPaid(
  purchases: readonly ReturnPurchaseRecord[],
  dataset: ReturnDataset,
  operations: ReturnType<typeof it1Operations>,
  warnings: string[],
  imported = 0,
) {
  const rows: Record<number, Columns> = {};
  const add = (box: number, goods: number, services: number) => {
    const row = (rows[box] ??= { ...NO_COLUMNS });
    row.local += goods;
    row.services += services;
  };
  let box44 = 0;
  let advance606 = 0;
  let deductible = { goods: 0, services: 0 };
  const deductedBefore: string[] = [];
  const awaitingPayment: string[] = [];
  let awaitingTax = 0;

  for (const document of purchases) {
    const sign = document.kind === 'credit_note' ? -1 : 1;
    // Every line of the period's 606, the ones sent again included: what box 56 is checked against.
    advance606 += sign * Math.max(0, document.taxAmount - document.taxToCost);

    if (withheldFromSimplifiedRegime(document)) {
      if (!paidWithin(document, dataset.period)) {
        awaitingPayment.push(document.fiscalNumber ?? document.reference);
        awaitingTax += document.taxAmount - document.taxToCost;
        continue;
      }
    } else if (document.date < dataset.period.from) {
      deductedBefore.push(document.fiscalNumber ?? document.reference);
      continue;
    }
    const base = document.goodsAmount + document.servicesAmount;
    // Each comprobante's ITBIS is split between the columns as its amounts are.
    const goodsShare = base > 0 ? document.goodsAmount / base : 1;
    const split = (value: number) => [sign * value * goodsShare, sign * value * (1 - goodsShare)] as const;

    const checked = document.fiscalNumber ? checkReceivedNcf(document.fiscalNumber) : null;
    const type = checked?.ok ? checked.ncf.type : null;
    if (type && SPECIAL_REGIMES.has(type)) box44 += sign * base;

    add(47, ...split(document.taxToCost));
    add(53, ...split(document.taxProportional));
    const [goods, services] = split(Math.max(0, document.taxAmount - document.taxToCost - document.taxProportional));
    deductible = { goods: deductible.goods + goods, services: deductible.services + services };
  }

  if (deductedBefore.length > 0) {
    warnings.push(
      `- ${deductedBefore.length} factura(s) de meses anteriores están en el 606 de este período solo por la retención que les hiciste al pagarlas: ${listed(deductedBefore)}. Su ITBIS se dedujo en el mes de la factura y no se deduce otra vez.`,
    );
  }
  if (awaitingPayment.length > 0) {
    warnings.push(
      `- ${awaitingPayment.length} compra(s) a contribuyentes del RST sin pagar en el período: ${listed(awaitingPayment)}. Su ITBIS (${money(awaitingTax)}) se deduce en el mes en que las pagues y retengas el 100 % (Decreto 265-19, art. 9, párrafo II), no en este.`,
    );
  }

  // Rows 50 and 51 say what the ITBIS was used FOR — the company's taxed goods or taxed services —
  // which no purchase records. They follow the period's own taxed sales; a company that sold both
  // has them split in that proportion, which it should check.
  const sold = operations.taxedMix;
  add(50, deductible.goods * sold.goods, deductible.services * sold.goods);
  add(51, deductible.goods * sold.services, deductible.services * sold.services);
  // The ITBIS paid at customs (the DGA's liquidations, which no 606 line carries): goods brought in
  // for the company's taxed goods, the instructivo's row 50, unless the taxpayer moves it.
  if (imported > 0) {
    (rows[50] ??= { ...NO_COLUMNS }).imports += imported;
    warnings.push('- El ITBIS pagado en importaciones que indicaste está en la casilla 50 (bienes gravados), columna «Importaciones»: muévelo a la 49 si fue para bienes exportados, o a la 46 o 47 si no es deducible.');
  }
  if (sold.goods > 0 && sold.services > 0) {
    warnings.push('- El ITBIS deducible se repartió entre las casillas 50 (bienes gravados) y 51 (servicios gravados) en la proporción de las ventas gravadas del período: ajústalo si conoces el destino real de cada compra.');
  }
  if (operations.exempt[2] + operations.exempt[3] > 0) {
    warnings.push('- Hubo exportaciones: el ITBIS pagado en compras destinadas a producir o vender bienes exportados va en la casilla 49; muévelo desde la 50.');
  }
  if ((rows[47]?.local ?? 0) + (rows[47]?.services ?? 0) > 0) {
    warnings.push('- Todo el ITBIS llevado al costo está en la casilla 47; si corresponde a operaciones exentas (45) o a activos de categoría I (46), muévelo.');
  }

  for (const box of [45, 46, 49]) rows[box] ??= { ...NO_COLUMNS };
  rows[48] = sumColumns(rows[45], rows[46], rows[47] ?? NO_COLUMNS);
  rows[52] = sumColumns(rows[49], rows[50], rows[51]);
  rows[53] ??= { ...NO_COLUMNS };

  // 54: the instructivo's formula, on the IT-1's own boxes. Declared whenever the company had
  // taxed and untaxed operations, even with nothing subject to proportionality.
  const proportional = rows[53].local + rows[53].services + rows[53].imports;
  const mixed = operations.box10 > 0 && operations.box9 > 0;
  const coefficient =
    (proportional > 0 || mixed) && operations.box1 > 0
      ? round2(((operations.exempt[2] + operations.exempt[5] + operations.box10) / operations.box1) * 100)
      : null;
  const factor = coefficient === null ? 0 : coefficient / 100;
  rows[55] = { local: rows[53].local * factor, services: rows[53].services * factor, imports: rows[53].imports * factor };
  rows[56] = sumColumns(rows[52], rows[55]);
  if (proportional > 0 && coefficient === null) {
    warnings.push('- Hay ITBIS sujeto a proporcionalidad pero ninguna operación en el período: la casilla 54 no se puede calcular.');
  }

  for (const box of Object.keys(rows)) rows[Number(box)] = roundColumns(rows[Number(box)]);
  return { rows, box56: rows[56], coefficient, box44: round2(box44), advance606: round2(advance606) };
}

/** IT-1 section A: what the company withheld from its suppliers, as the 606 reports it. */
function itbisWithheld(purchases: readonly ReturnPurchaseRecord[], dataset: ReturnDataset, warnings: string[]) {
  const boxes: Record<number, number> = {};
  const add = (box: number, value: number) => (boxes[box] = (boxes[box] ?? 0) + value);
  let reported606 = 0;
  const unclassified: string[] = [];
  const mixedRates: string[] = [];

  for (const document of purchases) {
    if (document.kind !== 'bill' || !paidWithin(document, dataset.period) || document.taxWithheld <= 0) continue;
    reported606 += document.taxWithheld;
    const checked = document.fiscalNumber ? checkReceivedNcf(document.fiscalNumber) : null;
    const type = checked?.ok ? checked.ncf.type : null;
    // A person's services, by the document the bill froze for its supplier (L-8c): a cédula, or
    // the RNC of a foreign person. An eleven-digit number of another state is no cédula.
    const person = isPersonalDominicanIdentifier(
      dominicanIdentifierOf(document.supplierTaxId, document.supplierTaxIdType, document.supplierTaxIdCountry),
    );
    const category = document.fiscalAttributes['withholdingServiceCategory'] ?? '';

    if (withheldFromSimplifiedRegime(document)) {
      // Whoever the supplier is, a person or a company: the box is the regime's, by the rate billed.
      const base = document.servicesAmount + document.goodsAmount;
      const rate = base > 0 ? document.taxAmount / base : 0;
      if (Math.abs(rate - STANDARD_RATE) < 0.005) add(44, base);
      else if (Math.abs(rate - REDUCED_RATE) < 0.005) add(45, base);
      else {
        // Taxed and untaxed lines in one comprobante: the base that bears what was withheld.
        add(44, document.taxWithheld / STANDARD_RATE);
        mixedRates.push(document.fiscalNumber ?? document.reference);
      }
    } else if (type && PURCHASE_RECORDS.has(type)) {
      // A comprobante de compras: goods at the rate they bore (Norma 05-19), services as a person's.
      const reduced = document.goodsAmount > 0 && Math.abs(document.taxAmount / (document.goodsAmount + document.servicesAmount) - REDUCED_RATE) < 0.005;
      add(reduced ? 48 : 47, document.goodsAmount);
      add(39, document.servicesAmount);
    } else if (person) {
      add(39, document.servicesAmount + document.goodsAmount);
    } else if (THIRTY_PERCENT_SERVICES.has(category)) {
      add(43, document.servicesAmount + document.goodsAmount);
    } else if (FULL_WITHHOLDING_SERVICES.has(category)) {
      add(42, document.servicesAmount + document.goodsAmount);
    } else {
      unclassified.push(document.fiscalNumber ?? document.reference);
    }
  }

  for (const key of Object.keys(boxes)) boxes[Number(key)] = round2(boxes[Number(key)]);
  const box = (n: number) => boxes[n] ?? 0;
  boxes[41] = round2(box(39) + box(40));
  boxes[46] = round2(box(44) + box(45));
  boxes[49] = round2(box(47) + box(48));
  boxes[50] = round2(box(41) * STANDARD_RATE);
  boxes[51] = round2(box(42) * STANDARD_RATE);
  boxes[52] = round2(box(43) * STANDARD_RATE * 0.3);
  boxes[53] = round2(box(44) * STANDARD_RATE);
  boxes[54] = round2(box(45) * REDUCED_RATE);
  boxes[55] = round2(box(53) + box(54));
  boxes[56] = round2(box(47) * STANDARD_RATE);
  boxes[57] = round2(box(48) * REDUCED_RATE);
  boxes[58] = round2(box(56) + box(57));
  boxes[59] = 0;
  boxes[60] = round2(box(50) + box(51) + box(52) + box(55) + box(58) + box(59));
  boxes[61] = 0;
  boxes[62] = Math.max(0, round2(box(60) - box(61)));
  boxes[63] = Math.max(0, round2(box(61) - box(60)));
  reported606 = round2(reported606);

  // Instructivo IT-1 2020, boxes 56 and 57: in April's period the OFV leaves them blank, for the
  // taxpayer to state the ITBIS withheld at 75 % or 100 % as the Norma provides.
  if (dataset.period.month === 4 && box(56) + box(57) > 0) {
    warnings.push(
      `- Abril: la Oficina Virtual no llena las casillas 56 y 57 (comprobantes de compras); digita el ITBIS que retuviste al 75 % o al 100 % según la norma. El borrador muestra 18 % y 16 % de las bases (${money(box(56))} y ${money(box(57))}).`,
    );
  }
  if (unclassified.length > 0) {
    warnings.push(
      `- ${unclassified.length} compra(s) con ITBIS retenido a una sociedad sin indicar el servicio (Norma 02-05 / 07-09): ${unclassified.slice(0, 10).join(', ')}. Clasifícalas en la compra o súmalas a mano en la casilla 42 o 43; si el proveedor está acogido al RST, indícalo en su ficha o súmalas en la 44.`,
    );
  }
  if (mixedRates.length > 0) {
    warnings.push(
      `- Casilla 44: ${listed(mixedRates)} mezcla(n) operaciones gravadas y exentas. Se declara la base que corresponde al ITBIS retenido al 18 %; si parte se facturó al 16 %, pásala a la 45.`,
    );
  }
  if (Math.abs(box(60) - reported606) > 0.01) {
    warnings.push(
      `- La casilla 60 (${money(box(60))}) no coincide con el ITBIS retenido del 606 (${money(reported606)}). La Oficina Virtual no deja remitir la declaración si la casilla 60 es menor: revisa las retenciones de las compras del período.`,
    );
  }
  if (box(39) > 0) {
    warnings.push('- Casilla 39: la Oficina Virtual comprueba que el IR-17 del período esté presentado.');
  }
  return { boxes, reported606, box62: box(62) };
}

/**
 * The company withheld the whole ITBIS because the supplier is under the RST: read from the regime
 * the bill recorded when it was withheld, never from what the supplier's record says today.
 */
function withheldFromSimplifiedRegime(document: ReturnPurchaseRecord): boolean {
  return document.withholdingRegimeCodes.includes(RST_ITBIS_REGIME);
}

function listed(documents: readonly string[]): string {
  return `${documents.slice(0, 10).join(', ')}${documents.length > 10 ? '…' : ''}`;
}

function rateBox(rate: number): number | null {
  return RATES.find((entry) => Math.abs(entry.rate - Number(rate)) < 1e-6)?.base ?? null;
}

function sumColumns(...rows: readonly Columns[]): Columns {
  return rows.reduce((total, row) => ({ local: total.local + row.local, services: total.services + row.services, imports: total.imports + row.imports }), { ...NO_COLUMNS });
}

function roundColumns(row: Columns): Columns {
  return { local: round2(row.local), services: round2(row.services), imports: round2(row.imports) };
}

function columns(row: Columns | undefined): string {
  const value = row ?? NO_COLUMNS;
  return [money(value.local), money(value.services), money(value.imports), money(value.local + value.services + value.imports)].join('|');
}

function refuse(messageKey: string, params: Record<string, string | number>): MarketReturnResult {
  return { refusal: { messageKey, params } };
}

type TaxpayerAmount = (typeof IT1_TAXPAYER_AMOUNTS)[number]['name'];

/** Each amount the taxpayer stated, zero for one it did not; the engine checked their form. */
function statedAmounts(options: Readonly<Record<string, string>>): Record<TaxpayerAmount, number> & { given: ReadonlySet<TaxpayerAmount> } {
  const given = new Set<TaxpayerAmount>();
  const amounts = {} as Record<TaxpayerAmount, number>;
  for (const { name } of IT1_TAXPAYER_AMOUNTS) {
    const value = options[name];
    if (value !== undefined && value !== '') given.add(name);
    amounts[name] = given.has(name) ? round2(Number(value)) : 0;
  }
  return { ...amounts, given };
}

/** What the draft still lacks: the amounts the taxpayer did not state, to type at the OFV. */
function unstatedNotes(stated: ReturnType<typeof statedAmounts>): string[] {
  const missing = IT1_TAXPAYER_AMOUNTS.filter(({ name }) => !stated.given.has(name));
  if (missing.length === 0) return [];
  return [
    `- No indicaste, al generar el borrador, estas cifras que solo tú tienes; van en cero y la liquidación (casillas 33, 34, 38 y 68) no las incluye: ${missing
      .map(({ unstated }) => unstated)
      .join('; ')}. Indícalas en las opciones del IT-1 y vuelve a generarlo, o digítalas en la Oficina Virtual.`,
  ];
}
