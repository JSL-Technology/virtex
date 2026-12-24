import assert from 'node:assert/strict';
import { test } from 'node:test';
import { brokenCitations, citedPath } from './cited-paths.mjs';

const cites = (text, document = 'docs/pos.md') => brokenCitations(document, text).map(({ line, path }) => `${line} ${path}`);

test('a code span is a citation only when it is written like a file or a folder of the repository', () => {
  assert.equal(citedPath('apps/pos/src/main.ts:12-20'), 'apps/pos/src/main.ts');
  assert.equal(citedPath('docs/operacion/'), 'docs/operacion');
  for (const other of ['npm run build', 'GET /einvoicing/archive', '@virtex/shared/ecf', '/reports/fiscal-returns', '*.spec.ts', '.spec.ts', 'invoices:view', 'libs/<name>/index.ts', 'virtex_app', 'https://example.com/a.json']) {
    assert.equal(citedPath(other), null, other);
  }
});

test('the citations that were the finding are reported, with their line', () => {
  const text = '# Estado\n\nVer `compliance/reports/dr-reports.ts`\ny `einvoicing/services/ecf-submission.service.ts`.\n';
  assert.deepEqual(cites(text), ['3 compliance/reports/dr-reports.ts', '4 einvoicing/services/ecf-submission.service.ts']);
});

test('a file is found from the root, from the document or by its last parts, but not by half a name', () => {
  assert.deepEqual(cites('`package.json` `operacion/gobierno-de-main.md` `einvoicing/services/fiscal-archive.service.ts` `fiscal-archive.service.ts`'), []);
  assert.deepEqual(cites('`archive.service.ts`'), ['1 archive.service.ts']);
});

test('links are followed from the document; an anchor, an address and an example block are not files', () => {
  assert.deepEqual(cites('[a](operacion/gobierno-de-main.md#3) [b](#x) [c](https://example.com) [d](no-esta.md)'), ['1 no-esta.md']);
  assert.deepEqual(cites('```ts\nimport x from `apps/no/existe.ts`;\n```\n'), []);
});

test('a list of sources still to be obtained names files that are not there yet; its links are followed all the same', () => {
  const pending = 'docs/plataforma/fuentes-por-descargar.md';
  assert.deepEqual(cites('`AAAA-MM-DD_xero-branding-themes.pdf` [e](no-esta.md)', pending), ['1 no-esta.md']);
  assert.deepEqual(cites('`AAAA-MM-DD_xero-branding-themes.pdf`'), ['1 AAAA-MM-DD_xero-branding-themes.pdf']);
});
