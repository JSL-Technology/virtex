#!/usr/bin/env node
/**
 * The integrity indexes of the official fiscal sources (`docs/fiscal/`) are generated from the files,
 * and checked (F-59).
 *
 * The product validates documents against these files: the DGII's, the SII's and the SEFAZ's schemas,
 * the DGII's excise amounts, the SEFAZ's CFOP table. The indexes are what let someone prove that a
 * copy is the authority's:
 *
 * - `docs/fiscal/SHA256SUMS.txt`, one line per file, checkable with `sha256sum -c`;
 * - `docs/fiscal/INDICE-GLOBAL.csv`, the same, with the country and the size;
 * - `<country>/SHA256SUMS.txt`, one per country, with paths relative to its folder;
 * - `<country>/INDICE-CONTROL-DOCUMENTAL.csv`, where a country keeps one: the curated register of
 *   each official document, with its source URL, its dates and its SHA-256.
 *
 * They were written by hand, and nothing checked them. At `b7c95376` the country folders held 629
 * files, and the global index listed 515:
 * - 115 files were not listed (113 Dominican, 2 Ecuadorian);
 * - 5 hashes no longer matched their files;
 * - one name did not match its file on disk, because its accents were written composed (NFC) while
 *   the file name has them decomposed (NFD). `sha256sum -c` could not open that file.
 *
 * With no arguments, this fails when any index differs from the tree, and names each difference.
 * The control registers are curated by hand, so they are only checked: every row names a file that
 * exists, with the hash that file has. `--write` regenerates the generated indexes. It never
 * rewrites a control register: a document whose hash changed needs a person to decide.
 */
import { createHash } from 'node:crypto';
import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(
  fileURLToPath(new URL('.', import.meta.url)),
  '..',
  '..',
  'docs',
  'fiscal',
);

/** Each country's folder and the label the global index gives it. An unknown folder is an error. */
export const COUNTRIES = {
  'ar-argentina': 'Argentina (ARCA)',
  'br-brasil': 'Brasil (SEFAZ)',
  'cl-chile': 'Chile (SII)',
  'co-colombia': 'Colombia (DIAN)',
  'do-republica-dominicana': 'República Dominicana (DGII)',
  'ec-ecuador': 'Ecuador (SRI)',
  'mx-mexico': 'México (SAT)',
  'pa-panama': 'Panamá (DGI)',
  'pe-peru': 'Perú (SUNAT)',
  'us-estados-unidos': 'Estados Unidos (IRS)',
};

const SUMS = 'SHA256SUMS.txt';
const GLOBAL_CSV = 'INDICE-GLOBAL.csv';
const CONTROL = 'INDICE-CONTROL-DOCUMENTAL.csv';

/** Byte order of the UTF-8 paths: the same on every machine and in every locale. */
const byBytes = (a, b) =>
  Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));

function filesOf(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...filesOf(path));
    else out.push(path);
  }
  return out;
}

const sha256 = (path) =>
  createHash('sha256').update(readFileSync(path)).digest('hex');

/** RFC 4180: a field is quoted when it holds a comma, a quote or a line break. */
export const csvField = (value) =>
  /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

/** RFC 4180 rows, quoted fields included. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') ((field += '"'), i++);
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') (row.push(field), (field = ''));
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      (row.push(field), rows.push(row), (row = []), (field = ''));
    } else field += c;
  }
  if (field !== '' || row.length) (row.push(field), rows.push(row));
  return rows;
}

/** What the generated indexes must say, from the files as they are. */
export function generated(root = ROOT) {
  const folders = readdirSync(root)
    .filter((name) => statSync(join(root, name)).isDirectory())
    .sort(byBytes);
  const unknown = folders.filter((folder) => !(folder in COUNTRIES));
  if (unknown.length)
    throw new Error(
      `docs/fiscal has folders no country is declared for: ${unknown.join(', ')} (tools/docs/fiscal-sources.mjs, COUNTRIES)`,
    );

  const expected = new Map();
  const global = [];
  for (const folder of folders) {
    const dir = join(root, folder);
    const entries = filesOf(dir)
      .map((path) => relative(dir, path).split(sep).join('/'))
      .filter((path) => path !== SUMS)
      .sort(byBytes)
      .map((path) => ({
        path,
        bytes: statSync(join(dir, path)).size,
        hash: sha256(join(dir, path)),
      }));
    const sums = entries
      .map((entry) => `${entry.hash}  ${entry.path}\n`)
      .join('');
    expected.set(`${folder}/${SUMS}`, sums);
    global.push(...entries.map((entry) => ({ ...entry, folder })));
    global.push({
      folder,
      path: SUMS,
      bytes: Buffer.byteLength(sums),
      hash: createHash('sha256').update(sums).digest('hex'),
    });
  }
  global.sort((a, b) =>
    byBytes(`${a.folder}/${a.path}`, `${b.folder}/${b.path}`),
  );
  expected.set(
    SUMS,
    global
      .map((entry) => `${entry.hash}  ${entry.folder}/${entry.path}\n`)
      .join(''),
  );
  expected.set(
    GLOBAL_CSV,
    // CRLF, as RFC 4180 writes a record and as the index always was.
    [
      'Pais,Carpeta,Archivo,Bytes,SHA256',
      ...global.map((e) =>
        [COUNTRIES[e.folder], e.folder, e.path, String(e.bytes), e.hash]
          .map(csvField)
          .join(','),
      ),
    ].join('\r\n') + '\r\n',
  );
  return { expected, folders };
}

/** Every row of a country's control register that names a missing file or states another hash. */
export function controlProblems(root, folder) {
  const path = join(root, folder, CONTROL);
  if (!existsSync(path)) return [];
  const [header, ...rows] = parseCsv(readFileSync(path, 'utf8')).filter((row) =>
    row.some((field) => field !== ''),
  );
  const file = header.indexOf('Archivo_local');
  const hash = header.indexOf('SHA256');
  if (file < 0 || hash < 0)
    return [`${folder}/${CONTROL}: no Archivo_local or SHA256 column`];
  const problems = [];
  for (const [index, row] of rows.entries()) {
    const local = join(root, folder, row[file]);
    if (!existsSync(local))
      problems.push(
        `${folder}/${CONTROL}:${index + 2}: ${row[file]} does not exist`,
      );
    else if (sha256(local) !== row[hash])
      problems.push(
        `${folder}/${CONTROL}:${index + 2}: ${row[file]} has SHA-256 ${sha256(local)}, the register says ${row[hash]}`,
      );
  }
  return problems;
}

/** What differs between an index as written and as generated, line by line. */
function differences(name, written, wanted) {
  if (written === wanted) return [];
  const have = new Set(written.split('\n'));
  const want = new Set(wanted.split('\n'));
  const missing = [...want].filter((line) => line && !have.has(line));
  const stale = [...have].filter((line) => line && !want.has(line));
  return [
    `${name}: ${missing.length} line(s) missing, ${stale.length} stale`,
    ...missing.slice(0, 5).map((l) => `    + ${l}`),
    ...stale.slice(0, 5).map((l) => `    - ${l}`),
  ];
}

function main() {
  const write = process.argv.includes('--write');
  const { expected, folders } = generated();
  const problems = [];
  for (const [name, content] of expected) {
    const path = join(ROOT, name);
    const written = existsSync(path) ? readFileSync(path, 'utf8') : '';
    if (write) {
      if (written !== content) writeFileSync(path, content);
    } else
      problems.push(...differences(`docs/fiscal/${name}`, written, content));
  }
  for (const folder of folders) problems.push(...controlProblems(ROOT, folder));
  if (problems.length) {
    console.error(
      `✗ fiscal-sources: the indexes of docs/fiscal do not match its files.\n`,
    );
    for (const problem of problems) console.error(`  ${problem}`);
    console.error(
      `\n  Regenerate the generated indexes with: npm run fiscal-sources:index`,
    );
    console.error(
      `  A control register (${CONTROL}) is corrected by hand: a document that changed needs a person to decide.`,
    );
    process.exit(1);
  }
  const files = expected.get(SUMS).split('\n').filter(Boolean).length;
  console.log(
    `✓ fiscal-sources: ${write ? 'regenerated' : 'every index matches'} — ${files} file(s) in ${folders.length} countries.`,
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1])
  main();
