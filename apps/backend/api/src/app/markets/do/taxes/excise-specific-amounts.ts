import type { PublishedDatasetHandle, PublishedRow, PublishedTable } from '../../contracts';
import { lastDayOf, publishedDataset } from '../../kit/published-dataset';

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
 * What the program ships with is copied from an official DGII publication, kept in the repository with
 * its SHA-256 in `docs/fiscal/do-republica-dominicana/INDICE-CONTROL-DOCUMENTAL.csv`. Every later
 * period is published by the platform's team from its console, with the DGII's publication and two
 * people, and needs no release (ADR-0035). Nothing is extrapolated: an inflation adjustment is the
 * DGII's to publish, not ours to estimate.
 *
 * A document dated in a period the catalogue covers is charged the official amount, whatever the
 * company's fixed tax says. A document dated outside every period — before the first one loaded, or
 * after the last one, until its publication is loaded — uses the fixed tax the product names, as
 * before, and is refused when the product names none. The team is told ninety days before the last
 * period ends, so the gap is seen before the first document falls into it.
 */

export const SPECIFIC_EXCISE_BASES = ['ALCOHOL_LITRE', 'CIGARETTES_PACK_20', 'CIGARETTES_PACK_10'] as const;
export type SpecificExciseBase = (typeof SPECIFIC_EXCISE_BASES)[number];

const AMOUNTS: PublishedTable = {
  name: 'amounts',
  key: ['base', 'from'],
  validity: { from: 'from', to: 'to', per: ['base'] },
  minRows: SPECIFIC_EXCISE_BASES.length,
  columns: [
    // RD$ per litre of absolute alcohol, and per pack of twenty and of ten cigarettes.
    { name: 'base', type: 'choice', required: true, choices: SPECIFIC_EXCISE_BASES },
    { name: 'from', type: 'date', required: true },
    // An amount with no end would go on being charged after the DGII adjusts it.
    { name: 'to', type: 'date', required: true },
    { name: 'amount', type: 'decimal', required: true, min: 0.01, max: 100_000 },
    { name: 'source', type: 'text', required: true, maxLength: 500 },
  ],
};

export interface SpecificExcise {
  on(base: SpecificExciseBase, day: string): { readonly amount: number; readonly source: string } | null;
  /** The first and last day it answers for. */
  readonly coverage: { readonly from: string; readonly to: string };
}

const SHIPPED = {
  // «Un monto específico de RD$768.65 sin importar el grado de alcohol … RD$32.51 para las
  // cajetillas de cigarrillos de 10 unidades … RD$65.02 para las cajetillas de cigarrillos de 20
  // unidades para el trimestre comprendido entre el 1ro. de octubre al 31 de diciembre del 2026.»
  from: '2026-10-01',
  to: '2026-12-31',
  source: 'ISC-01 (DGII, Comunidad de Ayuda CA101; 09-normativa-complementaria/DGII-CA101-ISC-montos-especificos-2026-T4.txt)',
};

export const specificExcise: PublishedDatasetHandle<SpecificExcise> = publishedDataset<SpecificExcise>({
  key: 'DO.EXCISE_SPECIFIC',
  country: 'DO',
  subject: 'excise_specific',
  authority: 'DGII',
  tables: [AMOUNTS],
  factory: {
    content: {
      amounts: [
        { base: 'ALCOHOL_LITRE', amount: 768.65, ...SHIPPED },
        { base: 'CIGARETTES_PACK_10', amount: 32.51, ...SHIPPED },
        { base: 'CIGARETTES_PACK_20', amount: 65.02, ...SHIPPED },
      ],
    },
    source: {
      title: 'DGII, Comunidad de Ayuda CA101: montos específicos del ISC, octubre-diciembre 2026',
      url: 'https://ayuda.dgii.gov.do/conversations/alcoholes-tabacos-y-cigarrillos-electrnicos/ca101-cul-es-la-tasa-y-sobre-qu-base-imponible-se-aplica-el-impuesto-selectivo-al-consumo-isc/5f3c17698cd858ce879c6aab',
      legalBasis: 'Código Tributario, art. 375, párrafos III y IX; Ley 30-26, art. 42',
      publishedOn: null,
    },
  },
  read: (content) => {
    const rows = (content['amounts'] ?? []) as ReadonlyArray<PublishedRow & { base: SpecificExciseBase; from: string; to: string; amount: number; source: string }>;
    const days = rows.map((row) => row.from).sort();
    return {
      on: (base, day) => {
        const row = rows.find((candidate) => candidate.base === base && candidate.from <= day && day <= candidate.to);
        return row ? { amount: row.amount, source: row.source } : null;
      },
      coverage: { from: days[0] ?? '', to: coveredUntil(rows) ?? '' },
    };
  },
  // A period with one of the three amounts missing charges two products right and refuses the third.
  check: (content) => {
    const rows = content['amounts'] ?? [];
    return [...new Set(rows.map((row) => String(row['from'])))].flatMap((from) => {
      const missing = SPECIFIC_EXCISE_BASES.filter((base) => !rows.some((row) => row['from'] === from && row['base'] === base));
      return missing.length > 0
        ? [{ key: 'published_data.issue.period_incomplete', table: 'amounts', row: null, column: 'base', args: { from, missing: missing.join(', ') } }]
        : [];
    });
  },
  coversUntil: (content) => coveredUntil(content['amounts'] ?? []),
  confirmedUntil: null,
  warnDays: 90,
  watched: [
    { code: 'dgii-ca101', url: 'https://ayuda.dgii.gov.do/conversations/alcoholes-tabacos-y-cigarrillos-electrnicos/ca101-cul-es-la-tasa-y-sobre-qu-base-imponible-se-aplica-el-impuesto-selectivo-al-consumo-isc/5f3c17698cd858ce879c6aab', title: 'DGII, Comunidad de Ayuda CA101: montos específicos del ISC' },
  ],
});

/** The last day the three amounts are known: the earliest of the three. */
function coveredUntil(rows: readonly PublishedRow[]): string | null {
  const ends = SPECIFIC_EXCISE_BASES.map((base) => lastDayOf(rows.filter((row) => row['base'] === base), 'to'));
  return ends.some((end) => end === null) ? null : (ends as string[]).sort()[0];
}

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
  return base ? specificExcise.current.on(base, date.slice(0, 10)) : null;
}

/** The first and last day the catalogue covers. */
export const exciseCatalogueCoverage = (): { from: string; to: string } => specificExcise.current.coverage;
