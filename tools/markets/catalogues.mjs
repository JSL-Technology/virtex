#!/usr/bin/env node
/**
 * The catalogues a market reads are generated from the authority's own files, and checked (F-53a).
 *
 * A market package answers from official catalogues: the IBGE's municipalities and states for the
 * NF-e's `cMun`, `xMun` and `cUF`. The source is kept as the authority published it, under
 * `docs/fiscal/<country>/` with its register row (`INDICE-CONTROL-DOCUMENTAL.csv`, checked by
 * `verify:fiscal-sources`). What the application reads is the compact form generated here, beside
 * the market package that reads it.
 *
 * With no arguments, this fails when a generated catalogue differs from what its sources produce,
 * or a source is not what its catalogue says it was built from. `--write` regenerates.
 *
 * A source that changes is a new file with its own register row, and the catalogue names it: this
 * never reads "the latest" of anything.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');

/** A problem with a source, reported with what it is about. */
export class SourceProblem extends Error {}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** The UF a municipality of the IBGE's API belongs to: its micro-region's, or its immediate region's. */
function stateOf(municipality) {
  const viaMicro = municipality.microrregiao?.mesorregiao?.UF;
  const viaImmediate =
    municipality['regiao-imediata']?.['regiao-intermediaria']?.UF;
  const state = viaMicro ?? viaImmediate;
  if (!state)
    throw new SourceProblem(`municipality ${municipality.id} names no state`);
  if (viaMicro && viaImmediate && viaMicro.id !== viaImmediate.id) {
    throw new SourceProblem(
      `municipality ${municipality.id} names two states (${viaMicro.sigla}, ${viaImmediate.sigla})`,
    );
  }
  return state;
}

function officialName(value, what) {
  if (typeof value !== 'string' || !value)
    throw new SourceProblem(`${what} has no name`);
  if (value !== value.normalize('NFC'))
    throw new SourceProblem(`${what} is not written in NFC: ${value}`);
  if (value !== value.trim() || /\s{2}/.test(value))
    throw new SourceProblem(`${what} has stray spaces: «${value}»`);
  return value;
}

/**
 * The IBGE's states and municipalities (API de Localidades v1), as the NF-e codes them:
 * the UF by its two-digit code and its abbreviation, each municipality by its seven-digit code,
 * whose first two digits are its UF's.
 */
export function buildIbge({
  states: statesJson,
  municipalities: municipalitiesJson,
}) {
  const rawStates = JSON.parse(statesJson);
  const rawMunicipalities = JSON.parse(municipalitiesJson);
  if (!Array.isArray(rawStates) || !Array.isArray(rawMunicipalities)) {
    throw new SourceProblem('the IBGE sources are not lists');
  }
  const states = rawStates
    .map((state) => {
      const code = String(state.id);
      if (!/^\d{2}$/.test(code))
        throw new SourceProblem(`state ${code} is not two digits`);
      if (!/^[A-Z]{2}$/.test(state.sigla ?? ''))
        throw new SourceProblem(`state ${code} has no abbreviation`);
      return [code, state.sigla, officialName(state.nome, `state ${code}`)];
    })
    .sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const byCode = new Map(states.map((state) => [state[0], state]));
  if (byCode.size !== states.length)
    throw new SourceProblem('a state code appears twice');
  if (new Set(states.map((state) => state[1])).size !== states.length) {
    throw new SourceProblem('a state abbreviation appears twice');
  }

  const seen = new Set();
  const municipalities = rawMunicipalities
    .map((municipality) => {
      const code = String(municipality.id);
      if (!/^\d{7}$/.test(code))
        throw new SourceProblem(`municipality ${code} is not seven digits`);
      if (seen.has(code))
        throw new SourceProblem(`municipality ${code} appears twice`);
      seen.add(code);
      const state = stateOf(municipality);
      const stateCode = String(state.id);
      if (!byCode.has(stateCode) || byCode.get(stateCode)[1] !== state.sigla) {
        throw new SourceProblem(
          `municipality ${code} names a state the states list does not have (${state.sigla})`,
        );
      }
      if (!code.startsWith(stateCode)) {
        throw new SourceProblem(
          `municipality ${code} does not begin with its state's code ${stateCode}`,
        );
      }
      return [code, officialName(municipality.nome, `municipality ${code}`)];
    })
    .sort((a, b) => (a[0] < b[0] ? -1 : 1));
  return { states, municipalities };
}

/** Every catalogue: where its sources are, what builds it, where it goes. */
export const CATALOGUES = [
  {
    name: 'br-ibge',
    sources: {
      states:
        'docs/fiscal/br-brasil/04-tabelas/IBGE-Localidades-Estados-2027-01-02.json',
      municipalities:
        'docs/fiscal/br-brasil/04-tabelas/IBGE-Localidades-Municipios-2027-01-02.json',
    },
    output: 'apps/backend/api/src/app/markets/br/profile/ibge-localities.json',
    build: buildIbge,
  },
];

/**
 * A catalogue as it is written: its sources with their hashes, then one row per line, so a change
 * of the authority's reads as the rows it changed.
 */
export function serialise(sources, built) {
  const section = (rows) =>
    rows.map((row) => `    ${JSON.stringify(row)}`).join(',\n');
  const lines = [
    '{',
    `  "sources": ${JSON.stringify(sources)},`,
    ...Object.entries(built).map(
      ([key, rows], index, all) =>
        `  ${JSON.stringify(key)}: [\n${section(rows)}\n  ]${index === all.length - 1 ? '' : ','}`,
    ),
    '}',
    '',
  ];
  return lines.join('\n');
}

/** What each catalogue should contain, from its sources as they are on disk. */
export function expected(root = ROOT, catalogues = CATALOGUES) {
  return catalogues.map((catalogue) => {
    const read = {};
    const sources = {};
    for (const [key, path] of Object.entries(catalogue.sources)) {
      const full = join(root, path);
      if (!existsSync(full))
        throw new SourceProblem(
          `${catalogue.name}: the source ${path} is not there`,
        );
      const bytes = readFileSync(full);
      read[key] = bytes.toString('utf8');
      sources[key] = { file: path, sha256: sha256(bytes) };
    }
    return { catalogue, content: serialise(sources, catalogue.build(read)) };
  });
}

function main() {
  const write = process.argv.includes('--write');
  const problems = [];
  let built;
  try {
    built = expected();
  } catch (error) {
    if (!(error instanceof SourceProblem)) throw error;
    console.error(`✗ market-catalogues: ${error.message}`);
    process.exit(1);
  }
  for (const { catalogue, content } of built) {
    const path = join(ROOT, catalogue.output);
    const written = existsSync(path) ? readFileSync(path, 'utf8') : '';
    if (written === content) continue;
    if (write) writeFileSync(path, content);
    else problems.push(`${catalogue.output} is not what its sources produce`);
  }
  if (problems.length) {
    console.error(
      '✗ market-catalogues: a generated catalogue does not match its official sources.\n',
    );
    for (const problem of problems) console.error(`  ${problem}`);
    console.error('\n  Regenerate with: npm run market-catalogues:write');
    process.exit(1);
  }
  console.log(
    `✓ market-catalogues: ${write ? 'regenerated' : 'every catalogue matches its sources'} — ${built.length} catalogue(s).`,
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1])
  main();
