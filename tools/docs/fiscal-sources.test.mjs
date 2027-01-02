import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  controlProblems,
  csvField,
  generated,
  parseCsv,
} from './fiscal-sources.mjs';

const sha = (text) => createHash('sha256').update(text).digest('hex');

function tree(files) {
  const root = mkdtempSync(join(tmpdir(), 'fiscal-sources-'));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

test('a CSV field is quoted only when it must be, and parses back to itself', () => {
  assert.equal(csvField('plain.pdf'), 'plain.pdf');
  assert.equal(csvField('Tabla, anexo "A".xlsx'), '"Tabla, anexo ""A"".xlsx"');
  assert.deepEqual(parseCsv('a,"b, ""c""",d\r\ne,f,g\r\n'), [
    ['a', 'b, "c"', 'd'],
    ['e', 'f', 'g'],
  ]);
});

test('the indexes list every file of every country, in byte order, each country its own sums', (t) => {
  const root = tree({
    'cl-chile/b.xsd': 'B',
    'cl-chile/a/z.pdf': 'Z',
    'br-brasil/x.zip': 'X',
  });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { expected } = generated(root);
  assert.equal(
    expected.get('cl-chile/SHA256SUMS.txt'),
    `${sha('Z')}  a/z.pdf\n${sha('B')}  b.xsd\n`,
  );
  const global = expected
    .get('SHA256SUMS.txt')
    .split('\n')
    .filter(Boolean)
    .map((line) => line.slice(66));
  assert.deepEqual(global, [
    'br-brasil/SHA256SUMS.txt',
    'br-brasil/x.zip',
    'cl-chile/SHA256SUMS.txt',
    'cl-chile/a/z.pdf',
    'cl-chile/b.xsd',
  ]);
  assert.match(
    expected.get('INDICE-GLOBAL.csv'),
    /^Pais,Carpeta,Archivo,Bytes,SHA256\r\nBrasil \(SEFAZ\),br-brasil,SHA256SUMS\.txt,/,
  );
});

test('a folder no country is declared for is an error, not an index without its label', (t) => {
  const root = tree({ 'xx-nowhere/a.pdf': 'A' });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.throws(() => generated(root), /xx-nowhere/);
});

test('a control register row that names a missing file, or states another hash, is reported with its line', (t) => {
  const header = 'Codigo_interno,Fuente_URL,Archivo_local,SHA256\r\n';
  const root = tree({
    'br-brasil/01-tecnica/moc.pdf': 'MOC',
    'br-brasil/INDICE-CONTROL-DOCUMENTAL.csv':
      header +
      `TEC-01,https://x,01-tecnica/moc.pdf,${sha('MOC')}\r\nTEC-02,https://y,01-tecnica/nt.pdf,${sha('NT')}\r\nTEC-03,https://z,01-tecnica/moc.pdf,${sha('other')}\r\n`,
  });
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const problems = controlProblems(root, 'br-brasil');
  assert.equal(problems.length, 2);
  assert.match(problems[0], /:3: 01-tecnica\/nt\.pdf does not exist/);
  assert.match(
    problems[1],
    /:4: 01-tecnica\/moc\.pdf has SHA-256 .* the register says/,
  );
});
