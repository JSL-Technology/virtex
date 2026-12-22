// Qué archivos se miden, cuántas líneas tienen y qué exenciones valen (ADR-0045 §4).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { LIMIT, measure } from './measure.mjs';
import { big, git, lines, repository } from './test-support.mjs';

test('pasa del límite el que tiene una línea más, acabe o no en un salto', (t) => {
  const files = { 'apps/a/exact.ts': lines(LIMIT), 'apps/a/open.ts': `${lines(LIMIT)}x`, 'apps/a/over.ts': big(), 'apps/a/empty.ts': '' };
  assert.deepEqual(measure(repository(t, files)).counts, { 'apps/a/open.ts': LIMIT + 1, 'apps/a/over.ts': LIMIT + 1 });
});

test('mide el código de producción de apps/ y libs/, con sus plantillas, sus estilos y su Python', (t) => {
  const measured = ['apps/a/x.ts', 'apps/b/x.cjs', 'apps/b/x.html', 'apps/b/x.js', 'apps/b/x.mjs', 'apps/b/x.scss', 'apps/c/x.css', 'apps/c/x.py', 'libs/d/x.ts'];
  const tests = ['apps/a/x.spec.ts', 'apps/a/x.testing.ts', 'apps/a/testing/x.ts', 'apps/a/x.test.js', 'apps/a/src/test-setup.ts', 'apps/c/tests/x.py'];
  const others = ['tools/x.mjs', 'apps/a/x.json', 'apps/a/x.md'];
  const root = repository(t, Object.fromEntries([...measured, ...tests, ...others].map((file) => [file, big()])));
  assert.deepEqual(Object.keys(measure(root).counts), measured);
});

test('cuenta un archivo sin confirmar, y no uno ignorado ni uno borrado', (t) => {
  const root = repository(t, { '.gitignore': 'dist/\n', 'apps/a/dist/x.js': big(), 'apps/a/gone.ts': big(), 'apps/a/tracked.ts': big() });
  git(root, 'add', '-A');
  rmSync(join(root, 'apps/a/gone.ts'));
  assert.deepEqual(Object.keys(measure(root).counts), ['apps/a/tracked.ts']);
  const fresh = repository(t, { 'apps/a/new.ts': big() });
  assert.deepEqual(Object.keys(measure(fresh).counts), ['apps/a/new.ts']);
});

test('se exime con su motivo en el primer comentario, como se escriba en cada lenguaje', (t) => {
  const files = {
    'apps/a/block.ts': big("import a from 'a';\n\n/**\n * Qué es.\n *\n * file-size-allow: una tabla.\n */"),
    'apps/a/line.scss': big('// Qué es.\n// file-size-allow: una hoja.'),
    'apps/a/page.html': big('<main>\n<!-- file-size-allow: una plantilla. -->'),
    'apps/a/script.py': big('"""Qué es."""\n\n# Qué es.\n# file-size-allow: un modelo.'),
    'apps/a/windows.ts': big('// Qué es.\r\n// file-size-allow: un archivo de Windows.\r'),
  };
  const { counts, exempt, problems } = measure(repository(t, files));
  assert.deepEqual([counts, problems], [{}, []]);
  assert.deepEqual(
    exempt.map(({ file, lines: count, reason }) => [file, count, reason]),
    [
      ['apps/a/block.ts', LIMIT + 1, 'una tabla.'],
      ['apps/a/line.scss', LIMIT + 1, 'una hoja.'],
      ['apps/a/page.html', LIMIT + 1, 'una plantilla.'],
      ['apps/a/script.py', LIMIT + 1, 'un modelo.'],
      ['apps/a/windows.ts', LIMIT + 1, 'un archivo de Windows.'],
    ],
  );
});

test('una exención sin motivo, en otro sitio o en un archivo que ya cabe no vale', (t) => {
  const files = {
    'apps/a/later.ts': big('// Qué es.\n\n// file-size-allow: tarde.'),
    'apps/a/silent.ts': big('/* file-size-allow: */'),
    'apps/a/small.ts': '// file-size-allow: era grande.\n',
    'apps/a/string.ts': big("const text = 'file-size-allow: un texto';"),
  };
  assert.deepEqual(measure(repository(t, files)), {
    counts: {},
    exempt: [],
    problems: [
      'apps/a/later.ts: file-size-allow solo vale en el primer comentario del archivo',
      'apps/a/silent.ts: file-size-allow no dice el motivo',
      'apps/a/small.ts: tiene 1 líneas, así que file-size-allow sobra',
      'apps/a/string.ts: file-size-allow solo vale en el primer comentario del archivo',
    ],
  });
});
