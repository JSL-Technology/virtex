#!/usr/bin/env node
/**
 * Every file a living document cites exists.
 *
 * `docs/ESTADO_MVP_REPUBLICA_DOMINICANA.md` said the electronic-invoicing cycle was complete and
 * cited three files as its evidence that were not in the repository (audit 2026-12-18, R-07). A
 * citation is the part of a document a reader checks the rest by, so the build checks it first.
 *
 * What is read: every tracked `.md` except the HISTORICAL ones — records of a day, which must go on
 * saying what they said, and copies of someone else's documents. In them, each `code span` that is
 * written like a path, and each relative link. A path may be given from the root, from the document,
 * or by its last parts (`einvoicing/services/fiscal-archive.service.ts`), as people write them.
 *
 *     npm run verify:cited-paths
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Records of a moment, and copies of others' documents: neither is corrected afterwards. */
export const HISTORICAL = [
  { path: /^docs\/auditorias\//, why: 'auditorías fechadas y su evidencia' },
  { path: /^docs\/fiscal\//, why: 'documentos oficiales y sus fichas' },
  { path: /^docs\/fluent2\//, why: 'copia de la documentación de Fluent 2' },
  { path: /^docs\/superpowers\//, why: 'planes de trabajo ya ejecutados' },
  { path: /^docs\/qa\//, why: 'rondas de QA fechadas' },
  { path: /^docs\/plataforma\/01-evaluacion-de-la-propuesta\.md$/, why: 'evaluación de partida, del 29-11-2026' },
  { path: /^docs\/plataforma\/[\w-]+\/evidencias\/(?:terceros|estandares)\/.+\//, why: 'copias de estándares y librerías de terceros, que citan su propio repositorio' },
  { path: /^docs\/(?:AUDITORIA_I18N|INFORME_AUDITORIA_MODULOS_2026|INVENTARIO_Y_RACIONALIZACION)\.md$/, why: 'auditorías fechadas anteriores a docs/auditorias' },
  { path: /^docs\/(?:MODULE_ANALYSIS|MERGE_FROM_SPECIAL_ENIGMA)\.md$/, why: 'registro de la fusión con otro repositorio' },
  { path: /^(?:AUDITORIA_\w+|SECURITY_AUDIT_\w+)\.md$/, why: 'auditorías fechadas de la raíz' },
];

/**
 * Lists of documents still to be obtained, by the name each will be kept under: their file names are
 * the request, not a citation. Their links are read like any other's.
 */
export const AWAITED = [{ path: /^docs\/plataforma\/fuentes-por-descargar\.md$/, why: 'fuentes que faltan por descargar y su columna «Guardar como»' }];

/**
 * Files a living document names that are not of this repository, each with what makes it: naming
 * them is right, and their absence here too.
 */
export const NOT_OF_THE_REPOSITORY = new Map([
  ['decimal.js', 'dependencia'],
  ['prerendered-routes.json', 'salida de la compilación web'],
  ['config/app-config.json', 'lo escribe tools/desktop/write-app-config.mjs al empaquetar'],
  ['do-ca-bundle.manifest.json', 'lo escribe tools/trust/build-ca-bundle.mjs'],
  ['indice.csv', 'archivo fiscal que descarga el cliente'],
  ['LEEME.txt', 'archivo fiscal que descarga el cliente'],
  ['RNC_Contribuyentes_Actualizado_19_Dic_2026.csv', 'padrón de la DGII: datos de personas, no se sube'],
  ['rnc.py', 'python-stdnum: leído y citado por su huella, no se sube'],
  ['cedula.py', 'python-stdnum: leído y citado por su huella, no se sube'],
  ['stdnum/do/rnc.py', 'python-stdnum: leído y citado por su huella, no se sube'],
  ['stdnum/do/cedula.py', 'python-stdnum: leído y citado por su huella, no se sube'],
  ['types/index.d.ts', 'handlebars.js: lo nombra el resumen de una búsqueda, copiado tal como vino'],
  ['security.txt', 'lo sirve un dominio público (RFC 9116); lo propone el ADR-0033'],
  ['openapi.public.json', 'contrato que propone guardar el ADR-0033'],
]);

const tracked = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 }).split('\n').filter((path) => path && existsSync(join(ROOT, path)));
const suffixes = new Set();
for (const path of tracked) {
  const parts = path.split('/');
  // The file by its last parts, and every folder that leads to it.
  for (let end = parts.length; end > 0; end -= 1) {
    for (let start = 0; start < end; start += 1) suffixes.add(parts.slice(start, end).join('/'));
  }
}

const EXTENSION = /\.(?:[cm]?[jt]sx?|json|md|ya?ml|sql|sh|html|s?css|xsd|xml|rego|py|toml|Dockerfile|pdf|png|csv|txt)$/;

/** The path a code span cites, or null when it is something else: a command, a route, a pattern. */
export function citedPath(span) {
  const text = span.trim().replace(/(?::\d+(?:-\d+)?)$/, '').replace(/#.*$/, '').replace(/\/$/, '');
  if (!text || /[\s*?<>{}()|$…=,;"'`\\]|\.\.\.|^[-@/~.]*$|:\/\//.test(text)) return null;
  // A scoped package, a route of the API, a home folder; or an ending (`.spec.ts`), not a file.
  if (/^[@/~]/.test(text) || (/^\.[\w.-]+$/.test(text) && !text.startsWith('.github'))) return null;
  // A file with its extension, or a folder of one of the repository's own roots.
  if (EXTENSION.test(text)) return text;
  return /^(?:apps|libs|tools|docs|\.github)\//.test(text) ? text : null;
}

function resolves(path, document) {
  if (NOT_OF_THE_REPOSITORY.has(path)) return true;
  if (existsSync(join(ROOT, path)) || existsSync(resolve(ROOT, dirname(document), path))) return true;
  return suffixes.has(normalize(path).replace(/^(?:\.\.?\/)+/, ''));
}

export function brokenCitations(document, text) {
  const broken = [];
  // A fenced block is an example or a command, not a citation.
  const prose = text.replace(/^(```|~~~)[\s\S]*?^\1/gm, (block) => block.replace(/[^\n]/g, ' '));
  const lineOf = (index) => prose.slice(0, index).split('\n').length;
  const awaits = AWAITED.some((list) => list.path.test(document));
  for (const match of awaits ? [] : prose.matchAll(/`([^`\n]+)`/g)) {
    const path = citedPath(match[1]);
    if (path && !resolves(path, document)) broken.push({ line: lineOf(match.index), path });
  }
  for (const match of prose.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)) {
    const target = decodeURI(match[1]).split('#')[0];
    if (!target || /^[a-z]+:/i.test(target)) continue;
    if (!existsSync(resolve(ROOT, dirname(document), target))) broken.push({ line: lineOf(match.index), path: target });
  }
  return broken;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const documents = tracked.filter((path) => path.endsWith('.md') && !HISTORICAL.some((record) => record.path.test(path)));
  let count = 0;
  for (const document of documents) {
    for (const { line, path } of brokenCitations(document, readFileSync(join(ROOT, document), 'utf8'))) {
      count += 1;
      console.error(`  ${document}:${line}  «${path}» no existe`);
    }
  }
  if (count) {
    console.error(`\n✗ ${count} ruta(s) citada(s) que no existen. Corrige la cita o lo que se afirma con ella.`);
    process.exit(1);
  }
  console.log(`✓ ${documents.length} documentos vivos: todas las rutas que citan existen.`);
}
