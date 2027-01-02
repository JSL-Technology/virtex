import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  buildIbge,
  expected,
  serialise,
  SourceProblem,
} from './catalogues.mjs';

const uf = (id, sigla, nome) => ({
  id,
  sigla,
  nome,
  regiao: { id: 3, sigla: 'SE', nome: 'Sudeste' },
});
const SP = uf(35, 'SP', 'São Paulo');
const RJ = uf(33, 'RJ', 'Rio de Janeiro');
const viaMicro = (id, nome, state) => ({
  id,
  nome,
  microrregiao: {
    id: 1,
    nome: 'x',
    mesorregiao: { id: 1, nome: 'x', UF: state },
  },
  'regiao-imediata': {
    id: 1,
    nome: 'x',
    'regiao-intermediaria': { id: 1, nome: 'x', UF: state },
  },
});
const viaImmediate = (id, nome, state) => ({
  id,
  nome,
  microrregiao: null,
  'regiao-imediata': {
    id: 1,
    nome: 'x',
    'regiao-intermediaria': { id: 1, nome: 'x', UF: state },
  },
});
const sources = (states, municipalities) => ({
  states: JSON.stringify(states),
  municipalities: JSON.stringify(municipalities),
});

test('the IBGE catalogue lists states and municipalities by code, in code order', () => {
  const built = buildIbge(
    sources(
      [SP, RJ],
      [
        viaMicro(3550308, 'São Paulo', SP),
        viaImmediate(3304557, 'Rio de Janeiro', RJ),
        viaMicro(3500105, 'Adamantina', SP),
      ],
    ),
  );
  assert.deepEqual(built.states, [
    ['33', 'RJ', 'Rio de Janeiro'],
    ['35', 'SP', 'São Paulo'],
  ]);
  // A municipality created after the micro-regions were retired names its state through its
  // immediate region only.
  assert.deepEqual(built.municipalities, [
    ['3304557', 'Rio de Janeiro'],
    ['3500105', 'Adamantina'],
    ['3550308', 'São Paulo'],
  ]);
});

test('refuses a source it cannot vouch for, naming what is wrong', () => {
  const refuses = (states, municipalities, message) =>
    assert.throws(
      () => buildIbge(sources(states, municipalities)),
      (error) => {
        assert.ok(error instanceof SourceProblem);
        assert.match(error.message, message);
        return true;
      },
    );
  refuses(
    [SP],
    [viaMicro(3304557, 'Rio de Janeiro', RJ)],
    /names a state the states list does not have \(RJ\)/,
  );
  refuses(
    [SP, RJ],
    [viaMicro(3350308, 'Errado', SP)],
    /does not begin with its state's code 35/,
  );
  refuses(
    [SP],
    [viaMicro(3550308, 'São Paulo', SP), viaMicro(3550308, 'São Paulo', SP)],
    /appears twice/,
  );
  refuses([SP], [viaMicro(355030, 'Curto', SP)], /is not seven digits/);
  refuses(
    [SP],
    [viaMicro(3550308, 'Sa\u0303o Paulo', SP)],
    /is not written in NFC/,
  );
  refuses([SP], [viaMicro(3550308, 'São  Paulo', SP)], /stray spaces/);
  refuses(
    [SP],
    [
      {
        id: 3550308,
        nome: 'São Paulo',
        microrregiao: null,
        'regiao-imediata': null,
      },
    ],
    /names no state/,
  );
  refuses(
    [SP, RJ],
    [
      {
        ...viaMicro(3550308, 'São Paulo', SP),
        'regiao-imediata': viaMicro(1, 'x', RJ)['regiao-imediata'],
      },
    ],
    /names two states/,
  );
  refuses([SP, { ...SP, id: 36 }], [], /abbreviation appears twice/);
});

test('writes one row per line after the sources it was built from', () => {
  const text = serialise(
    { states: { file: 'a.json', sha256: '00' } },
    { states: [['35', 'SP', 'São Paulo']], municipalities: [] },
  );
  assert.equal(
    text,
    '{\n  "sources": {"states":{"file":"a.json","sha256":"00"}},\n  "states": [\n    ["35","SP","São Paulo"]\n  ],\n  "municipalities": [\n\n  ]\n}\n',
  );
  assert.deepEqual(JSON.parse(text).states, [['35', 'SP', 'São Paulo']]);
});

test('a catalogue names the hash of each source, and a missing source is a problem', () => {
  const root = mkdtempSync(join(tmpdir(), 'market-catalogues-'));
  try {
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'src/states.json'), JSON.stringify([SP]));
    writeFileSync(
      join(root, 'src/municipalities.json'),
      JSON.stringify([viaMicro(3550308, 'São Paulo', SP)]),
    );
    const catalogue = {
      name: 'test',
      sources: {
        states: 'src/states.json',
        municipalities: 'src/municipalities.json',
      },
      output: 'out.json',
      build: buildIbge,
    };
    const [{ content }] = expected(root, [catalogue]);
    const parsed = JSON.parse(content);
    assert.equal(parsed.sources.states.file, 'src/states.json');
    assert.match(parsed.sources.states.sha256, /^[0-9a-f]{64}$/);
    assert.deepEqual(parsed.municipalities, [['3550308', 'São Paulo']]);

    rmSync(join(root, 'src/states.json'));
    assert.throws(
      () => expected(root, [catalogue]),
      /the source src\/states.json is not there/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
