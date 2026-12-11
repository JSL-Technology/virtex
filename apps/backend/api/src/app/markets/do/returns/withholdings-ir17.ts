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
 * of the income tax the company withheld in the month, by concept.
 *
 * Not a file the DGII receives: the IR-17 is typed into the Oficina Virtual (Declaración
 * Interactiva, «IR-17 otras retenciones y retrib. c.», after its annex), by day 10 of the following
 * month. The DGII's form could not be obtained (`_fuentes`: the PDF answers 404 and its page loads
 * the links by script), so this draft groups by CONCEPT and RATE — which is what the form asks —
 * and numbers only the boxes the DGII itself has confirmed: 17 «Otras rentas» (Reglamento 139-98,
 * art. 70) and 18 «Otras retenciones» (Norma 07-2007), both 3 % since Ley 30-26 (W-02), and 24
 * «Remesas al exterior mayores a RD$1,000 millones», 30 % (W-17). *Verificar con contador local*
 * the box of every other concept against the form of the day.
 *
 * What it reads:
 *
 * * Payments to suppliers in the country: the 606's own lines that carry an ISR withholding in this
 *   period — a bill withheld when it is paid, as the 606 reports it (`paidWithin`) — classified by
 *   the 606's «tipo de retención en ISR» (field 17). A withholding with no type is refused, as the
 *   606 refuses it.
 * * Payments abroad: the 609's bills that carry a withholding, classified by the concept the bill
 *   states (`foreignWithholdingConcept`), in the bill's month as the 609 declares them.
 *
 * Rates are those the DGII publishes for each concept (guía «Retenciones ISR ITBIS», diciembre 2026,
 * `09-normativa-complementaria/`): a withholding whose rate on its base differs from the one in
 * force on its date is named, not corrected — the amount withheld is what was taken from the
 * supplier, and what must be paid.
 *
 * Not computed: retribuciones complementarias (the product records no fringe benefit), surcharges
 * and interest (Ley 30-26: 3 % per month or fraction, capped at 100 %, plus 1.10 % a month; the OFV
 * computes them on the day it is filed).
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
    const [purchases, foreign] = await Promise.all([
      dataset.purchases(),
      dataset.foreignPurchases(),
    ]);
    const home = dataset.filer.country || 'DO';

    const domestic = purchases.filter(
      (document) =>
        document.kind === 'bill' &&
        !isAbroad(document, home) &&
        round2(document.incomeTaxWithheld) > 0 &&
        paidWithin(document, dataset.period),
    );
    const untyped = domestic.filter(
      (document) =>
        !DOMESTIC[document.fiscalAttributes['isrRetentionType'] ?? ''],
    );
    if (untyped.length > 0) {
      return {
        refusal: {
          messageKey: 'compliance.do.report_ir17_retention_type_missing',
          params: {
            count: untyped.length,
            documents: untyped
              .slice(0, 10)
              .map(
                (document) =>
                  `${document.fiscalNumber ?? document.reference} (${document.supplierName ?? '—'})`,
              )
              .join('; '),
          },
        },
      };
    }
    const abroad = foreign.filter(
      (document) =>
        document.kind === 'bill' && round2(document.incomeTaxWithheld) > 0,
    );

    const groups = new Map<string, Group>();
    const warnings: string[] = [];
    const add = (
      concept: Concept,
      document: ReturnPurchaseRecord,
      on: string,
    ) => {
      const base = round2(document.servicesAmount + document.goodsAmount);
      const withheld = round2(document.incomeTaxWithheld);
      const expected = concept.rateOn(on, base);
      const key = `${concept.label}|${expected?.box ?? ''}|${expected?.rate ?? ''}`;
      const group = groups.get(key) ?? {
        concept,
        box: expected?.box ?? null,
        rate: expected?.rate ?? null,
        base: 0,
        withheld: 0,
        documents: 0,
      };
      group.base = round2(group.base + base);
      group.withheld = round2(group.withheld + withheld);
      group.documents += 1;
      groups.set(key, group);
      const name = `${document.fiscalNumber ?? document.reference} (${document.supplierName ?? '—'})`;
      if (!expected) {
        warnings.push(
          `- ${name}: «${concept.label}» no tiene una tasa única publicada; confirma la tasa aplicada (${percent(withheld, base)}).`,
        );
      } else if (base > 0 && Math.abs(withheld - base * expected.rate) > 1) {
        warnings.push(
          `- ${name}: se retuvieron ${money(withheld)} sobre ${money(base)} (${percent(withheld, base)}); la tasa de «${concept.label}» en vigor el ${on} es ${pct(expected.rate)}. Se declara lo retenido; corrige la factura si la retención fue errónea.`,
        );
      }
    };
    for (const document of domestic) {
      add(
        DOMESTIC[document.fiscalAttributes['isrRetentionType']],
        document,
        document.paidOn ?? document.date,
      );
    }
    for (const document of abroad) {
      const concept =
        FOREIGN[document.fiscalAttributes['foreignWithholdingConcept'] ?? ''] ??
        FOREIGN_UNSTATED;
      add(concept, document, document.date);
    }

    const rows = [...groups.values()].sort(
      (a, b) =>
        a.concept.order - b.concept.order || (a.rate ?? 0) - (b.rate ?? 0),
    );
    const total = round2(rows.reduce((sum, row) => sum + row.withheld, 0));
    const lines: string[] = [
      `BORRADOR IR-17 — RNC ${digitsOnly(dataset.filer.taxId)} — período ${dgiiPeriod(dataset.period)}`,
      'No es un archivo de la DGII: las cifras se digitan en la Oficina Virtual (Declaración Interactiva > IR-17), a más tardar el día 10 del mes siguiente.',
      '',
      'I. Otras retenciones del ISR, por concepto',
      'Casilla|Concepto|Base legal|Tasa|Monto pagado|ISR retenido|Documentos',
      ...(rows.length
        ? rows.map((row) =>
            [
              row.box ?? '—',
              row.concept.label,
              row.concept.legalBasis,
              row.rate === null ? 'ver aviso' : pct(row.rate),
              money(row.base),
              money(row.withheld),
              row.documents,
            ].join('|'),
          )
        : [
            '—|Sin retenciones de ISR registradas en el período|—|—|0.00|0.00|0',
          ]),
      `—|Total otras retenciones|||${money(rows.reduce((sum, row) => sum + row.base, 0))}|${money(total)}|${rows.reduce((sum, row) => sum + row.documents, 0)}`,
      '',
      'II. Retribuciones complementarias: el producto no registra beneficios en especie; se completa a mano.',
      'III. Recargos e intereses: no se calculan. Desde la Ley 30-26 el recargo es de 3 % por mes o fracción (tope 100 %) más 1.10 % mensual de interés indemnizatorio; los calcula la Oficina Virtual.',
      `—|Total a pagar por otras retenciones (sin retribuciones, recargos ni intereses)|${money(total)}`,
      '',
      'AVISOS',
      '- Casillas: solo se numeran las confirmadas por la DGII (17, 18 y 24). Ubica cada concepto en la casilla de su tasa en el formulario vigente.',
      '- Las retenciones de ITBIS no van aquí: se declaran en el IT-1 (sección A).',
      ...warnings,
    ];
    return {
      file: lines.join(LINE_BREAK),
      records: domestic.length + abroad.length,
    };
  },
  fileName: (period) => `IR-17_borrador_${dgiiPeriod(period)}.txt`,
};

interface Group {
  concept: Concept;
  box: number | null;
  rate: number | null;
  base: number;
  withheld: number;
  documents: number;
}

interface Concept {
  order: number;
  label: string;
  legalBasis: string;
  /** The rate in force on the date, and its box where the DGII confirmed it; null where no single rate is published. */
  rateOn(
    date: string,
    base: number,
  ): { rate: number; box: number | null } | null;
}

/** The day Ley 30-26's withholding rates apply from, as the DGII applies them (W-01, W-02, W-18). */
const LEY_30_26 = '2026-07-01';
/** The transitional 30 % on payments abroad over RD$1,000 million (Ley 30-26, arts. 15 and 20). */
const LARGE_REMITTANCE = {
  threshold: 1_000_000_000,
  from: LEY_30_26,
  to: '2028-12-31',
};

const before = (date: string, older: number, newer: number) =>
  date < LEY_30_26 ? older : newer;
const fixed =
  (rate: number, box: number | null = null) =>
  () => ({ rate, box });

/** The 606's «tipo de retención en ISR» (field 17), as the IR-17 reads it. */
const DOMESTIC: Readonly<Record<string, Concept>> = {
  '01': {
    order: 1,
    label: 'Alquileres',
    legalBasis: 'CT art. 309 a)',
    rateOn: (on) => ({ rate: before(on, 0.1, 0.15), box: null }),
  },
  '02': {
    order: 2,
    label: 'Honorarios por servicios independientes',
    legalBasis: 'CT art. 309 b)',
    rateOn: (on) => ({ rate: before(on, 0.1, 0.15), box: null }),
  },
  '03': {
    order: 3,
    label: 'Otras rentas',
    legalBasis: 'CT art. 309 f)',
    rateOn: (on) => ({ rate: before(on, 0.1, 0.15), box: null }),
  },
  '04': {
    order: 4,
    label: 'Otras rentas (rentas presuntas)',
    legalBasis: 'Reglamento 139-98, art. 70',
    rateOn: (on) => ({ rate: before(on, 0.02, 0.03), box: 17 }),
  },
  '05': {
    order: 5,
    label: 'Intereses pagados a personas jurídicas residentes',
    legalBasis: 'CT art. 306; Norma 07-2019',
    rateOn: () => null,
  },
  '06': {
    order: 6,
    label: 'Intereses pagados a personas físicas residentes',
    legalBasis: 'CT art. 306; Ley 253-12',
    rateOn: () => null,
  },
  '07': {
    order: 7,
    label: 'Pagos del Estado a proveedores',
    legalBasis: 'CT art. 309 e)',
    rateOn: fixed(0.05),
  },
  '08': {
    order: 8,
    label: 'Juegos telefónicos',
    legalBasis: 'Norma 08-2011',
    rateOn: fixed(0.05),
  },
  '09': {
    order: 9,
    label: 'Subsector de ganadería de carne bovina',
    legalBasis: 'Norma 04-2025',
    rateOn: fixed(0.01),
  },
};

/** The bill's `foreignWithholdingConcept`, as the IR-17 reads it. */
const FOREIGN: Readonly<Record<string, Concept>> = {
  GENERAL: {
    order: 20,
    label: 'Remesas al exterior',
    legalBasis: 'CT art. 305; Ley 30-26 art. 20 (más de RD$1.000 millones)',
    rateOn: (on, base) =>
      base > LARGE_REMITTANCE.threshold &&
      on >= LARGE_REMITTANCE.from &&
      on <= LARGE_REMITTANCE.to
        ? { rate: 0.3, box: 24 }
        : { rate: 0.27, box: null },
  },
  ROYALTIES: {
    order: 21,
    label: 'Regalías pagadas al exterior',
    legalBasis: 'CT art. 305-1 (Ley 30-26 art. 21)',
    rateOn: (on) => ({ rate: before(on, 0.27, 0.15), box: null }),
  },
  DIGITAL: {
    order: 22,
    label: 'Software, publicidad en línea y datos pagados al exterior',
    legalBasis: 'CT art. 305-2 (Ley 30-26 art. 22)',
    rateOn: (on) => ({ rate: before(on, 0.27, 0.15), box: null }),
  },
  FREIGHT: {
    order: 23,
    label: 'Fletes pagados al exterior (27 % sobre el 10 %)',
    legalBasis: 'CT art. 305; DGII CA4790',
    rateOn: fixed(0.027),
  },
  DIVIDENDS: {
    order: 24,
    label: 'Dividendos pagados al exterior',
    legalBasis: 'CT art. 308',
    rateOn: fixed(0.1),
  },
  INTEREST: {
    order: 25,
    label: 'Intereses pagados al exterior',
    legalBasis: 'CT art. 306',
    rateOn: fixed(0.1),
  },
};
const FOREIGN_UNSTATED: Concept = {
  order: 29,
  label: 'Pagos al exterior sin concepto indicado',
  legalBasis: 'CT art. 305',
  rateOn: () => null,
};

function isAbroad(document: ReturnPurchaseRecord, home: string): boolean {
  return Boolean(
    document.supplierCountry &&
    document.supplierCountry.toUpperCase() !== home.toUpperCase(),
  );
}

function pct(rate: number): string {
  return `${round2(rate * 100)} %`;
}

function percent(withheld: number, base: number): string {
  return base > 0 ? pct(withheld / base) : '—';
}
