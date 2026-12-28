/**
 * The country matrix of `docs/arquitectura/07-localizacion.md`, generated from what each market
 * package declares about itself.
 *
 * A matrix typed by hand stops matching the code the first time a capability changes level, and a
 * document that overstates coverage is a promise without evidence — exactly what the architecture
 * baseline forbids (innegociable 10). So the table is not written: it is read from
 * `coverageFor(<market>)`, the same statement the signup disclosure shows, and placed between two
 * markers in the document.
 *
 *     npm run architecture:localization-matrix -- --write   rewrite the table in the document
 *     npm run architecture:localization-matrix -- --check   fail when the document differs
 */
import type { CoverageLevel } from '@virtex/shared/types';
import { allMarkets } from '../../apps/backend/api/src/app/markets/registry';
import { coverageFor } from '../../apps/backend/api/src/app/markets/queries/coverage';
import type { CoverageCapability } from '../../apps/backend/api/src/app/markets/contracts';
import { syncBlocks } from './generated-block';

/** The columns, in the reading order of the disclosure. */
const COLUMNS: ReadonlyArray<[CoverageCapability, string]> = [
  ['accounting', 'Contab.'],
  ['taxDetermination', 'Impuestos'],
  ['electronicInvoicing', 'e-factura'],
  ['periodicReturns', 'Declar.'],
  ['electronicAccounting', 'Contab. electr.'],
  ['withholding', 'Retenc.'],
  ['payroll', 'Nómina'],
  ['debitNotes', 'N. débito'],
  ['documentCancellation', 'Anulación'],
];

const SYMBOL: Record<CoverageLevel, string> = {
  implemented: '✅',
  'needs-configuration': '⚙️',
  'needs-credentials': '🔑',
  'not-implemented': '—',
  'not-applicable': 'n/a',
};

/** The country's name as the document reads it; the code is the market's own. */
const NAMES: Record<string, string> = {
  DO: 'República Dominicana',
  US: 'Estados Unidos',
  MX: 'México',
  CO: 'Colombia',
  CL: 'Chile',
  PE: 'Perú',
  AR: 'Argentina',
  BR: 'Brasil',
  EC: 'Ecuador',
  UY: 'Uruguay',
  PY: 'Paraguay',
  BO: 'Bolivia',
  VE: 'Venezuela',
  PA: 'Panamá',
  CR: 'Costa Rica',
  GT: 'Guatemala',
  SV: 'El Salvador',
  HN: 'Honduras',
  NI: 'Nicaragua',
};

/** One cell: the level a capability declares, or partial when the market states it twice differently. */
function cell(levels: CoverageLevel[]): string {
  if (levels.length === 0) return '·';
  const distinct = [...new Set(levels)];
  return distinct.length > 1 ? '◐' : SYMBOL[distinct[0]];
}

export function localizationMatrix(): string {
  const header = `| País | ${COLUMNS.map(([, label]) => label).join(' | ')} |`;
  const rule = `|---|${COLUMNS.map(() => ':-:').join('|')}|`;
  const rows = allMarkets().map((market) => {
    const coverage = coverageFor(market.code).capabilities;
    const cells = COLUMNS.map(([capability]) => cell(coverage.filter((line) => line.capability === capability).map((line) => line.level)));
    const name = NAMES[market.code];
    if (!name) throw new Error(`Falta el nombre de ${market.code} en tools/architecture/localization-matrix.ts`);
    return `| ${name} (${market.code}) | ${cells.join(' | ')} |`;
  });
  return [header, rule, ...rows].join('\n');
}

syncBlocks('docs/arquitectura/07-localizacion.md', { 'matriz-localizacion': localizationMatrix() }, 'architecture:localization-matrix');
