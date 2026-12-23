/**
 * The status document of the Dominican product, `docs/ESTADO_MVP_REPUBLICA_DOMINICANA.md`, held to
 * the code (audit 2026-12-18, R-07: it announced document types the product could not issue, and
 * cited files that did not exist).
 *
 * Two halves. What the market package declares — its document types, its filings, its coverage — is
 * not written but read from it. What only a person can state, a capability and its limits, is a row
 * that must cite the code that does it and the test that proves it; a row with neither says it is
 * missing. That the cited files exist is `verify:cited-paths`.
 *
 *     npm run docs:product-status -- --write   rewrite the generated tables
 *     npm run docs:product-status -- --check   fail when the document and the code differ
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { allMarkets } from '../../apps/backend/api/src/app/markets/registry';
import { coverageFor } from '../../apps/backend/api/src/app/markets/queries/coverage';
import { fiscalDocumentTypesFor } from '../../apps/backend/api/src/app/markets/queries/documents';
import type { CoverageLevel, FiscalDocumentSide } from '../../apps/backend/api/src/app/markets/contracts';
import { betweenMarkers, syncBlocks } from '../architecture/generated-block';

const ROOT = join(__dirname, '..', '..');
const DOCUMENT = 'docs/ESTADO_MVP_REPUBLICA_DOMINICANA.md';
const COUNTRY = 'DO';

const texts: Record<string, { es?: string }> = JSON.parse(readFileSync(join(ROOT, 'libs/shared/locales/src/base/returns.json'), 'utf8'));
const SIDES: Record<FiscalDocumentSide, string> = { sales: 'Ventas', purchase: 'Compras: lo emite la empresa que compra', either: 'Ventas y compras' };
const cell = (text: string) => text.replace(/[\\|]/g, '\\$&').replace(/\s+/g, ' ').trim();

const market = allMarkets().find(({ code }) => code === COUNTRY);
if (!market?.returns) throw new Error(`${COUNTRY} no declara sus declaraciones`);

const LEVELS: Record<CoverageLevel, string> = {
  implemented: 'Hecho',
  'needs-configuration': 'Hecho; pide configuración',
  'needs-credentials': 'Hecho; pide credenciales',
  'not-implemented': 'Falta',
  'not-applicable': 'No aplica',
};
const CAPABILITIES: Record<string, string> = {
  accounting: 'Contabilidad y ERP',
  taxDetermination: 'Impuestos',
  electronicInvoicing: 'Facturación electrónica',
  periodicReturns: 'Declaraciones',
  electronicAccounting: 'Contabilidad electrónica',
  withholding: 'Retenciones',
  payroll: 'Nómina',
  debitNotes: 'Notas de débito',
  documentCancellation: 'Anulación',
};

function coverage(): string {
  const rows = coverageFor(COUNTRY).capabilities.map(
    (line) => `| ${CAPABILITIES[line.capability] ?? line.capability} | ${LEVELS[line.level]} | ${cell([line.detail, line.requires && `Requiere ${line.requires}.`].filter(Boolean).join('. ')) || '—'} |`,
  );
  return ['| Área | Estado | Alcance declarado |', '|---|---|---|', ...rows].join('\n');
}

function documentTypes(): string {
  const rows = fiscalDocumentTypesFor(COUNTRY).map(
    (type) => `| ${type.code} | ${cell(type.name)} | ${type.isElectronic ? 'Electrónico' : 'Papel'} | ${SIDES[type.side]} |`,
  );
  return ['| Tipo | Comprobante | Soporte | Corresponde a |', '|---|---|---|---|', ...rows].join('\n');
}

const PERIODICITY: Record<string, string> = { MONTHLY: 'Mensual', ANNUAL: 'Anual', ON_REQUEST: 'Cuando se pide' };

function filings(): string {
  const rows = market!.returns!.filings.map((filing) => {
    const periodicity = PERIODICITY[filing.periodicity];
    const name = texts[filing.labelKey]?.es;
    if (!periodicity || !name) throw new Error(`${filing.code}: falta su nombre o su periodicidad en ${__filename}`);
    return `| ${filing.code} | ${cell(name.replace(/^[^·]+· /, ''))} | ${periodicity} | ${filing.extension.toUpperCase()} |`;
  });
  return ['| Código | Qué es | Periodicidad | Archivo |', '|---|---|---|---|', ...rows].join('\n');
}

/** Each capability a person states: what does it, and what proves it. */
function checkCapabilities(): string[] {
  const problems: string[] = [];
  const document = readFileSync(join(ROOT, DOCUMENT), 'utf8');
  const { start, end } = betweenMarkers(document, 'capacidades', DOCUMENT);
  const tracked = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 }).split('\n');
  const isTest = (path: string) => /\.(?:spec|test)\.[cm]?[jt]s$/.test(path) || path.startsWith('tools/verify/');
  for (const line of document.slice(start, end).split('\n')) {
    if (!line.startsWith('| ') || /^\| (?:Capacidad|-)/.test(line)) continue;
    const [name, status, code, tests] = line.split(/(?<!\\)\|/).slice(1, -1).map((part) => part.trim());
    const cited = (text: string) => [...text.matchAll(/`([^`]+)`/g)].map((match) => match[1]);
    if (!['Hecho', 'Parcial', 'Falta'].includes(status)) problems.push(`«${name}»: el estado «${status}» no es Hecho, Parcial ni Falta`);
    if (status === 'Falta') {
      if (cited(code).length || cited(tests).length) problems.push(`«${name}»: falta, y cita código o pruebas`);
      continue;
    }
    if (!cited(code).some((path) => !isTest(path))) problems.push(`«${name}»: no cita el código que lo hace`);
    if (!cited(tests).length) problems.push(`«${name}»: no cita la prueba que lo demuestra`);
    for (const path of cited(tests)) {
      const file = tracked.find((candidate) => candidate === path || candidate.endsWith(`/${path}`));
      // A file that does not exist is `verify:cited-paths`' to report.
      if (file && (!isTest(file) || (!file.startsWith('tools/') && !/\b(?:it|test)(?:\.each)?\s*[(`]/.test(readFileSync(join(ROOT, file), 'utf8'))))) {
        problems.push(`«${name}»: ${path} no es una prueba`);
      }
    }
  }
  return problems;
}

syncBlocks(DOCUMENT, { cobertura: coverage(), comprobantes: documentTypes(), declaraciones: filings() }, 'docs:product-status');
const problems = checkCapabilities();
if (problems.length) {
  console.error(`✗ ${DOCUMENT} afirma capacidades sin respaldo:\n`);
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log('✓ Cada capacidad que se da por hecha cita su código y su prueba.');
