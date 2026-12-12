import type {
  MarketReturnFiling,
  MarketReturnResult,
  ReturnDataset,
  ReturnPurchaseRecord,
} from '../../contracts';
import { dgiiPeriod, digitsOnly, LINE_BREAK, money, round2 } from './formats';
import { paidWithin } from './purchases-606';

/**
 * IR-17 — Declaración jurada y/o pago de otras retenciones y retribuciones complementarias: a DRAFT
 * of the form, box by box, from the income tax the company withheld in the month.
 *
 * Not a file the DGII receives: the IR-17 is typed into the Oficina Virtual (Declaración
 * Interactiva) by day 10 of the following month. Boxes, concepts and rates are the DGII's own
 * template «IR-17 Versión 2026, desde julio 2026 en adelante» (archived in
 * `docs/fiscal/do-republica-dominicana/12-declaraciones/`, DEC-05): section II, boxes 1 to 24, each
 * a concept with its rate, «impuesto» = «monto imponible» × «tasa»; 25 their total; 26 the R9C
 * annex (treaties); 27 = 25 + 26; 28 the IR-9 annex (retribuciones complementarias, 27 %);
 * 29 = 27 + 28; 30 to 32 the credits; 33 or 34 the balance; 35 and 36 surcharges and interest;
 * 37 the total. *Verificar con contador local.*
 *
 * What it reads:
 *
 * * Payments to suppliers in the country: the 606's own lines that carry an ISR withholding in this
 *   period — a bill withheld when it is paid, as the 606 reports it (`paidWithin`) — placed in a
 *   box by the 606's «tipo de retención en ISR» (field 17). A withholding with no type is refused,
 *   as the 606 refuses it. The 606's type 03 «otras rentas» covers two boxes of the form: 16 (CT
 *   art. 309 f, 15 %) and 18 (Norma 07-2007, 3 %); the rate withheld tells them apart.
 * * Payments abroad: the 609's bills that carry a withholding, placed by the concept the bill
 *   states (`foreignWithholdingConcept`), in the bill's month as the 609 declares them. Freight
 *   abroad is taxed at 27 % on 10 % of the payment (DGII CA4790): its «monto imponible» is that 10 %.
 *
 * Each box's tax is what the OFV will compute from the «monto imponible». Where the amount actually
 * withheld differs, it is named, not corrected: what was taken from the supplier is what must be
 * paid, and the difference has to be explained or fixed before filing.
 *
 * Not computed: treaties (26), retribuciones complementarias (28: the product records no fringe
 * benefit), the credits (30 to 32), surcharges and interest (35, 36: Ley 30-26, 3 % per month or
 * fraction capped at 100 %, plus the monthly interest the DGII sets each year, 1.10 % in 2026 (CT art. 27); the OFV computes them on the day it is filed).
 * A period before July 2026 is drafted with the rates then in force but the 2026 numbering, which
 * is the only one archived; the boxes Ley 30-26 created (22 to 24) then stay empty.
 */
export const withholdingsIr17: MarketReturnFiling = {
  code: 'IR-17',
  labelKey: 'returns.do.ir17',
  periodicity: 'MONTHLY',
  mediaType: 'text/plain; charset=utf-8',
  extension: 'txt',
  // Due on day 10 where the market's calendar tracks day 15, and typed rather than uploaded.
  tracked: false,
  async build(dataset: ReturnDataset): Promise<MarketReturnResult> {
    const [purchases, foreign] = await Promise.all([dataset.purchases(), dataset.foreignPurchases()]);
    const home = dataset.filer.country || 'DO';

    const domestic = purchases.filter(
      (document) =>
        document.kind === 'bill' &&
        !isAbroad(document, home) &&
        round2(document.incomeTaxWithheld) > 0 &&
        paidWithin(document, dataset.period),
    );
    const untyped = domestic.filter((document) => !DOMESTIC_TYPES.has(document.fiscalAttributes['isrRetentionType'] ?? ''));
    if (untyped.length > 0) {
      return {
        refusal: {
          messageKey: 'compliance.do.report_ir17_retention_type_missing',
          params: {
            count: untyped.length,
            documents: untyped
              .slice(0, 10)
              .map((document) => `${document.fiscalNumber ?? document.reference} (${document.supplierName ?? '—'})`)
              .join('; '),
          },
        },
      };
    }
    const abroad = foreign.filter((document) => document.kind === 'bill' && round2(document.incomeTaxWithheld) > 0);

    const reformed = dataset.period.from >= LEY_30_26;
    const boxes = new Map<number, Tally>();
    const unplaced: { label: string; tally: Tally }[] = [];
    const warnings: string[] = [];
    const place = (placement: Placement | null, document: ReturnPurchaseRecord, fallbackLabel: string) => {
      const paid = round2(document.servicesAmount + document.goodsAmount);
      const withheld = round2(document.incomeTaxWithheld);
      const name = `${document.fiscalNumber ?? document.reference} (${document.supplierName ?? '—'})`;
      if (!placement) {
        const row = unplaced.find((entry) => entry.label === fallbackLabel) ?? { label: fallbackLabel, tally: emptyTally() };
        if (!unplaced.includes(row)) unplaced.push(row);
        addTo(row.tally, paid, withheld);
        warnings.push(`- ${name}: «${fallbackLabel}» no tiene casilla en el formulario; indica el concepto en la factura (${percent(withheld, paid)} retenido).`);
        return;
      }
      const taxable = round2(paid * (placement.taxableShare ?? 1));
      const tally = boxes.get(placement.box) ?? emptyTally();
      addTo(tally, taxable, withheld);
      boxes.set(placement.box, tally);
      const rate = rateOf(placement.box, reformed);
      if (taxable > 0 && Math.abs(withheld - taxable * rate) > 1) {
        warnings.push(
          `- ${name}: se retuvieron ${money(withheld)} sobre un monto imponible de ${money(taxable)} (${percent(withheld, taxable)}); la casilla ${placement.box} aplica ${pct(rate)}. La OFV calculará ${money(taxable * rate)}: corrige la factura o explica la diferencia antes de declarar.`,
        );
      }
    };
    for (const document of domestic) {
      place(domesticPlacement(document, reformed), document, 'Retención en el país');
    }
    for (const document of abroad) {
      const concept = document.fiscalAttributes['foreignWithholdingConcept'] ?? '';
      place(foreignPlacement(concept, document, reformed), document, 'Pagos al exterior sin concepto indicado');
    }

    const taxOf = (box: number) => round2((boxes.get(box)?.taxable ?? 0) * rateOf(box, reformed));
    const box25 = round2(BOXES.reduce((sum, row) => sum + taxOf(row.box), 0));
    const box26 = 0;
    const box27 = round2(box25 + box26);
    const box28 = 0;
    const box29 = round2(box27 + box28);
    const credits = 0;
    const box33 = Math.max(0, round2(box29 - credits));
    const box34 = Math.max(0, round2(credits - box29));
    const box37 = box33;
    const withheldTotal = round2(
      [...boxes.values(), ...unplaced.map((entry) => entry.tally)].reduce((sum, tally) => sum + tally.withheld, 0),
    );

    const lines: string[] = [
      `BORRADOR IR-17 — RNC ${digitsOnly(dataset.filer.taxId)} — período ${dgiiPeriod(dataset.period)}`,
      'No es un archivo de la DGII: las cifras se digitan en la Oficina Virtual (Declaración Interactiva > IR-17), a más tardar el día 10 del mes siguiente.',
      `Formulario: IR-17 versión 2026 (desde julio 2026)${reformed ? '' : '. Período anterior a la Ley 30-26: tasas de entonces; confirma la numeración con el formulario del período'}.`,
      '',
      'II. Otras retenciones',
      'Casilla|Detalle|Monto imponible|Tasa|Impuesto|Retenido según documentos|Documentos',
      ...BOXES.map((row) => {
        const tally = boxes.get(row.box) ?? emptyTally();
        const available = reformed || !row.fromLey3026;
        return [
          row.box,
          row.label,
          money(tally.taxable),
          available ? pct(rateOf(row.box, reformed)) : 'no aplica',
          money(taxOf(row.box)),
          money(tally.withheld),
          tally.documents,
        ].join('|');
      }),
      ...unplaced.map((entry) => ['—', entry.label, money(entry.tally.taxable), 'ver aviso', '—', money(entry.tally.withheld), entry.tally.documents].join('|')),
      `25|Total otras retenciones (casillas 1 a 24)|||${money(box25)}|${money(withheldTotal)}|${domestic.length + abroad.length}`,
      '',
      'III. Convenios para evitar la doble tributación',
      `26|Otras retenciones en convenios y acuerdos internacionales (anexo R9C)|${money(box26)}|se completa a mano si aplica`,
      'IV. Total de otras retenciones',
      `27|Total de otras retenciones (25+26)|${money(box27)}`,
      'V. Retribuciones complementarias',
      `28|Retribuciones complementarias (anexo IR-9) × 27 %|${money(box28)}|el producto no registra beneficios en especie; se completa a mano`,
      'VI. Liquidación',
      `29|Impuesto a pagar (27+28)|${money(box29)}`,
      '30|Saldos compensables autorizados (otros impuestos)|0.00|a mano',
      '31|Pagos computables a cuenta|0.00|a mano',
      '32|Saldo a favor anterior|0.00|a mano',
      `33|Diferencia a pagar (29-30-31-32, si es positiva)|${money(box33)}`,
      `34|Nuevo saldo a favor (si es negativa)|${money(box34)}`,
      'VII. Penalidades',
      '35|Recargos|no se calculan: 3 % por mes o fracción (Ley 30-26), los calcula la OFV',
      '36|Interés indemnizatorio|no se calcula: tasa mensual que fija la DGII cada año (1.10 % en 2026), lo calcula la OFV',
      'VIII. Monto a pagar',
      `37|Total a pagar (33+35+36), sin recargos ni intereses|${money(box37)}`,
      '',
      'AVISOS',
      '- La columna «Impuesto» es la que calculará la OFV (monto imponible × tasa); «Retenido según documentos» es lo que se retuvo. Si difieren, revisa los avisos siguientes.',
      '- Las retenciones de ITBIS no van aquí: se declaran en el IT-1 (sección A).',
      '- Casilla 11 (intereses a personas físicas residentes pagados por entidades no financieras): si la empresa es una entidad financiera, muévelos a la 20.',
      ...warnings,
    ];
    return { file: lines.join(LINE_BREAK), records: domestic.length + abroad.length };
  },
  fileName: (period) => `IR-17_borrador_${dgiiPeriod(period)}.txt`,
};

interface Tally {
  taxable: number;
  withheld: number;
  documents: number;
}

const emptyTally = (): Tally => ({ taxable: 0, withheld: 0, documents: 0 });

function addTo(tally: Tally, taxable: number, withheld: number) {
  tally.taxable = round2(tally.taxable + taxable);
  tally.withheld = round2(tally.withheld + withheld);
  tally.documents += 1;
}

/** Where a payment goes on the form, and the share of it that is the «monto imponible». */
interface Placement {
  box: number;
  taxableShare?: number;
}

/** The day Ley 30-26's withholding rates apply from, as the DGII applies them (W-01, W-02, W-18). */
const LEY_30_26 = '2026-07-01';
/**
 * The transitional 30 % on payments abroad over RD$1,000 million (Ley 30-26, arts. 15 and 20: CT art.
 * 305 takes art. 297's rate, 30 % in 2026–2028 párrafo II). Read per PAYMENT, as the DGII answers it:
 * «la retención del 30% aplicará en los casos en los que el pago que será objeto de la retención
 * exceda los mil millones de pesos dominicanos. En los demás casos, no será necesario determinar si
 * la empresa excede o no los mil millones en ingresos» (Centro de Ayuda DGII, casilla 24 del IR-17).
 */
const LARGE_REMITTANCE = { threshold: 1_000_000_000, from: LEY_30_26, to: '2028-12-31' };

/**
 * Section II of the IR-17 versión 2026, as the template lists it: box, concept and rate. `before`
 * is the rate before Ley 30-26 where it changed; `fromLey3026` marks the boxes the law created.
 */
const BOXES: readonly { box: number; label: string; rate: number; before?: number; fromLey3026?: boolean }[] = [
  { box: 1, label: 'Alquileres', rate: 0.15, before: 0.1 },
  { box: 2, label: 'Honorarios por servicios independientes', rate: 0.15, before: 0.1 },
  { box: 3, label: 'Premios (Ley 253-12)', rate: 0.25 },
  { box: 4, label: 'Transferencia de título y propiedades', rate: 0.02 },
  { box: 5, label: 'Dividendos (Ley 253-12)', rate: 0.1 },
  { box: 6, label: 'Intereses a personas jurídicas o entidades no residentes (Ley 253-12)', rate: 0.1 },
  { box: 7, label: 'Intereses a personas jurídicas o entidades no residentes (Ley 57-2007)', rate: 0.05 },
  { box: 8, label: 'Intereses a personas físicas no residentes (Ley 253-12)', rate: 0.1 },
  { box: 9, label: 'Intereses a personas físicas no residentes (Leyes 57-2007 y 253-12)', rate: 0.05 },
  { box: 10, label: 'Remesas al exterior (Ley 253-12)', rate: 0.27 },
  { box: 11, label: 'Intereses pagados por entidades no financieras a personas físicas residentes', rate: 0.1 },
  { box: 12, label: 'Pagos a proveedores del Estado (Ley 253-12)', rate: 0.05 },
  { box: 13, label: 'Juegos telefónicos (Norma 08-2011)', rate: 0.05 },
  { box: 14, label: 'Ganancia de capital (Norma 07-2011)', rate: 0.01 },
  { box: 15, label: 'Juegos vía internet (Ley 139-11, art. 7)', rate: 0.1 },
  { box: 16, label: 'Otras rentas (Ley 11-92, art. 309 lit. f, modificado por Ley 30-26)', rate: 0.15, before: 0.1 },
  { box: 17, label: 'Otras rentas (Decreto 139-98, art. 70 lit. a y b)', rate: 0.03, before: 0.02 },
  { box: 18, label: 'Otras retenciones (Norma 07-2007, modificado por Ley 30-26)', rate: 0.03, before: 0.02 },
  { box: 19, label: 'Intereses pagados por entidades financieras a personas jurídicas residentes (Norma 13-2011)', rate: 0.01 },
  { box: 20, label: 'Intereses pagados por entidades financieras a personas físicas residentes (Ley 253-12)', rate: 0.1 },
  { box: 21, label: 'Adquisición de bienes a ganaderos de carne bovina proveedores informales (Norma 04-25)', rate: 0.01 },
  { box: 22, label: 'Regalías o derechos pagados a no residentes (art. 305-1, Ley 30-26)', rate: 0.15, fromLey3026: true },
  { box: 23, label: 'Licencias de software, publicidad en línea y almacenamiento de datos a no residentes (art. 305-2, Ley 30-26)', rate: 0.15, fromLey3026: true },
  { box: 24, label: 'Remesas al exterior mayores a RD$1,000 millones (Ley 30-26)', rate: 0.3, fromLey3026: true },
];

function rateOf(box: number, reformed: boolean): number {
  const row = BOXES.find((entry) => entry.box === box);
  if (!row) return 0;
  return reformed ? row.rate : (row.before ?? row.rate);
}

/** The 606's «tipo de retención en ISR» (field 17) and the box each one goes to. */
const DOMESTIC_BOX: Readonly<Record<string, number>> = {
  '01': 1,
  '02': 2,
  '03': 16,
  '04': 17,
  '05': 19,
  '06': 11,
  '07': 12,
  '08': 13,
  '09': 21,
};
const DOMESTIC_TYPES = new Set(Object.keys(DOMESTIC_BOX));

function domesticPlacement(document: ReturnPurchaseRecord, reformed: boolean): Placement {
  const type = document.fiscalAttributes['isrRetentionType'] ?? '';
  if (type === '03') {
    // «Otras rentas»: 15 % under art. 309 f (box 16), or Norma 07-2007's 3 % (box 18).
    const paid = round2(document.servicesAmount + document.goodsAmount);
    const withheldRate = paid > 0 ? round2(document.incomeTaxWithheld) / paid : 0;
    const norma = rateOf(18, reformed);
    if (paid > 0 && Math.abs(withheldRate - norma) < 0.005) return { box: 18 };
  }
  return { box: DOMESTIC_BOX[type] };
}

/** The bill's `foreignWithholdingConcept` and the box it goes to. */
function foreignPlacement(concept: string, document: ReturnPurchaseRecord, reformed: boolean): Placement | null {
  const paid = round2(document.servicesAmount + document.goodsAmount);
  switch (concept) {
    case 'GENERAL':
      return reformed && paid > LARGE_REMITTANCE.threshold && document.date >= LARGE_REMITTANCE.from && document.date <= LARGE_REMITTANCE.to
        ? { box: 24 }
        : { box: 10 };
    case 'ROYALTIES':
      return { box: reformed ? 22 : 10 };
    case 'DIGITAL':
      return { box: reformed ? 23 : 10 };
    case 'FREIGHT':
      // 27 % on 10 % of the freight (DGII CA4790).
      return { box: 10, taxableShare: 0.1 };
    case 'DIVIDENDS':
      return { box: 5 };
    case 'INTEREST':
      // The 609's «tipo de beneficiario»: 1 a person, anything else an entity.
      return { box: document.fiscalAttributes['foreignPayeeKind'] === '1' ? 8 : 6 };
    default:
      return null;
  }
}

function isAbroad(document: ReturnPurchaseRecord, home: string): boolean {
  return Boolean(document.supplierCountry && document.supplierCountry.toUpperCase() !== home.toUpperCase());
}

function pct(rate: number): string {
  return `${round2(rate * 100)} %`;
}

function percent(withheld: number, base: number): string {
  return base > 0 ? pct(withheld / base) : '—';
}
