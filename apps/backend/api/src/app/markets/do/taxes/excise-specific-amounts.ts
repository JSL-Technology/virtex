/**
 * The amounts in force of the Dominican ISC específico, by period, as the DGII publishes them (audit
 * 2026-12-13, R-07).
 *
 * ## Why the product carries them
 *
 * The specific ISC is an amount per litre of absolute alcohol (Table I codes `006`–`018`) or per pack
 * of cigarettes (`019`–`022`), adjusted for inflation — every quarter until 2026, every year from 2027
 * (Código Tributario art. 375, párrafos III y IX, as amended by Ley 30-26, art. 42). Each company used
 * to type the amount in force into a fixed tax of its own. A typo, or a quarter nobody updated, was an
 * ISC wrongly charged and a comprobante the DGII rejects, because the DGII checks
 * `TasaImpuestoAdicional` against the amount in force on the issue date.
 *
 * ## What is here, and only that
 *
 * Every period below is copied from an official DGII publication, kept in the repository with its
 * SHA-256 in `docs/fiscal/do-republica-dominicana/INDICE-CONTROL-DOCUMENTAL.csv`. Nothing is
 * extrapolated: an inflation adjustment is the DGII's to publish, not ours to estimate.
 *
 * A document dated in a period the catalogue covers is charged the official amount, whatever the
 * company's fixed tax says. A document dated outside every period — before the first one loaded, or
 * after the last one, until its publication is added here — uses the fixed tax the product names,
 * as before, and is refused when the product names none. `exciseCatalogueCoverage` says how far the
 * catalogue reaches, so the gap is visible before the first document falls into it.
 *
 * ## Adding a period
 *
 * 1. Save the DGII's publication under `docs/fiscal/do-republica-dominicana/09-normativa-complementaria/`
 *    and register it (index CSV, `SHA256SUMS.txt`, `docs/fiscal/INDICE-GLOBAL.csv`).
 * 2. Add the period below with its source code. Periods may not overlap: the spec checks it.
 */

export type SpecificExciseBase = 'ALCOHOL_LITRE' | 'CIGARETTES_PACK_20' | 'CIGARETTES_PACK_10';

export interface SpecificExcisePeriod {
  /** First day in force, ISO date. */
  readonly from: string;
  /** Last day in force, ISO date, inclusive. */
  readonly to: string;
  /** RD$ per litre of absolute alcohol, and per pack of twenty and of ten cigarettes. */
  readonly amounts: Readonly<Record<SpecificExciseBase, number>>;
  /** The publication it comes from: its code in the DGII document index. */
  readonly source: string;
}

export const SPECIFIC_EXCISE_PERIODS: readonly SpecificExcisePeriod[] = [
  {
    // «Un monto específico de RD$768.65 sin importar el grado de alcohol … RD$32.51 para las
    // cajetillas de cigarrillos de 10 unidades … RD$65.02 para las cajetillas de cigarrillos de 20
    // unidades para el trimestre comprendido entre el 1ro. de octubre al 31 de diciembre del 2026.»
    from: '2026-10-01',
    to: '2026-12-31',
    amounts: { ALCOHOL_LITRE: 768.65, CIGARETTES_PACK_20: 65.02, CIGARETTES_PACK_10: 32.51 },
    source: 'ISC-01 (DGII, Comunidad de Ayuda CA101; 09-normativa-complementaria/DGII-CA101-ISC-montos-especificos-2026-T4.txt)',
  },
];

/** Table I: which base each specific code is levied on. */
const BASE_OF_CODE: Readonly<Record<string, SpecificExciseBase>> = {
  ...Object.fromEntries(Array.from({ length: 13 }, (_, i) => [String(6 + i).padStart(3, '0'), 'ALCOHOL_LITRE' as const])),
  '019': 'CIGARETTES_PACK_20',
  '020': 'CIGARETTES_PACK_20',
  '021': 'CIGARETTES_PACK_10',
  '022': 'CIGARETTES_PACK_10',
};

/** The official amount of a specific code on a date, with the publication it comes from; null outside the catalogue. */
export function officialSpecificExcise(code: string, date: string): { amount: number; source: string } | null {
  const base = BASE_OF_CODE[code];
  if (!base) return null;
  const day = date.slice(0, 10);
  const period = SPECIFIC_EXCISE_PERIODS.find((candidate) => candidate.from <= day && day <= candidate.to);
  return period ? { amount: period.amounts[base], source: period.source } : null;
}

/** The first and last day the catalogue covers. */
export function exciseCatalogueCoverage(): { from: string; to: string } {
  const sorted = [...SPECIFIC_EXCISE_PERIODS].sort((a, b) => a.from.localeCompare(b.from));
  return { from: sorted[0].from, to: sorted[sorted.length - 1].to };
}
