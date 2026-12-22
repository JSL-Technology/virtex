// La línea de órdenes sobre un árbol de ejemplo: cuándo falla, qué escribe y qué se niega a escribir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SNAPSHOT_FORMAT, parseArgs, run } from './cli.mjs';
import { EXTRACTOR } from './extract.mjs';
import { entity, exampleConfig, tree, writeTree } from './test-support.mjs';

const FILES = {
  'a/x.ts': "import { S } from '../b/services/s';",
  'b/services/s.ts': 'export class S {}',
  'p/date.ts': 'export const today = 0;',
};

/** Ejecuta la orden y devuelve el código de salida y lo que escribió. */
function exec(t, { files = FILES, baseline, argv = [], cfg = exampleConfig() } = {}) {
  const appRoot = tree(t, files);
  const baselinePath = join(tree(t, {}), 'baseline.json');
  if (baseline) writeFileSync(baselinePath, JSON.stringify(baseline));
  const lines = { out: [], err: [] };
  const code = run({
    argv,
    appRoot,
    baselinePath,
    config: cfg,
    out: (l) => lines.out.push(l),
    err: (l) => lines.err.push(l),
    today: '2026-12-18',
  });
  const written = existsSync(baselinePath) ? JSON.parse(readFileSync(baselinePath, 'utf8')) : null;
  return { code, appRoot, baselinePath, written, out: lines.out.join('\n'), err: lines.err.join('\n') };
}

const KEY = 'private-import|alpha|beta';

test('pasa cuando cada clave está en su baseline', (t) => {
  const r = exec(t, { baseline: { counts: { [KEY]: 1 } } });
  assert.equal(r.code, 0);
  assert.match(r.out, /Sin regresiones de frontera/);
});

test('falla cuando una clave sube, y nombra el par y el archivo', (t) => {
  const r = exec(t, { baseline: { counts: {} } });
  assert.equal(r.code, 1);
  assert.match(r.err, /private-import: alpha -> beta {3}0 → 1/);
  assert.match(r.err, /a\/x\.ts:1 {2}\.\.\/b\/services\/s/);
});

test('un ciclo nuevo se enseña por sus tramos: el del import que lo cierra es uno de ellos', (t) => {
  const files = { ...FILES, 'a/a.module.ts': "import { BModule } from '../b/b.module';", 'b/b.module.ts': "import { AModule } from '../a/a.module';" };
  const r = exec(t, { files, baseline: { counts: { [KEY]: 1, 'forbidden-dependency|beta|alpha': 1, 'module-cycle|alpha|beta': 1 } } });
  assert.equal(r.code, 1);
  assert.match(r.err, /folder-cycle: a -> b {3}0 → 1 {2}\(\+1\)\n +a → b: 2 imports, el primero en a\/a\.module\.ts:1\n +b → a: un import, en b\/b\.module\.ts:1/);
});

test('una configuración que no describe el árbol falla sin medir, comparar ni escribir', (t) => {
  const baseline = { counts: { [KEY]: 9 } };
  const snapshot = join(tree(t, {}), 'snapshot.json');
  const unmapped = exec(t, { files: { ...FILES, 'c/y.ts': '' }, baseline, argv: ['--update', '--json', snapshot] });
  assert.equal(unmapped.code, 1);
  assert.match(unmapped.err, /sin entrada en CONTEXT_OF_FOLDER: c/);
  assert.equal(unmapped.out, '');
  assert.deepEqual(unmapped.written, baseline);
  assert.equal(existsSync(snapshot), false);

  const cyclic = exampleConfig({ CONTEXT_DEPENDENCIES: { alpha: ['beta'], beta: ['alpha'], base: [] } });
  const cycle = exec(t, { baseline, argv: ['--update'], cfg: cyclic });
  assert.equal(cycle.code, 1);
  assert.match(cycle.err, /tiene un ciclo: alpha → beta → alpha/);
  assert.deepEqual(cycle.written, baseline);
});

test('un archivo que no se puede leer entero falla sin medir, comparar ni escribir', (t) => {
  const baseline = { counts: { [KEY]: 9 } };
  const files = { ...FILES, 'b/b.module.ts': 'const all = [];\nTypeOrmModule.forFeature(all);', 'b/roto.ts': 'export class {' };
  const r = exec(t, { files, baseline, argv: ['--update'] });
  assert.equal(r.code, 1);
  assert.match(r.err, /no puede medir/);
  assert.match(r.err, /b\/b\.module\.ts:2 {2}forFeature sin la lista/);
  assert.match(r.err, /b\/roto\.ts:1 /);
  assert.equal(r.out, '');
  assert.deepEqual(r.written, baseline);
});

test('producción que importa código de prueba falla sin medir: contaría como prueba lo que se despliega', (t) => {
  const files = { ...FILES, 'a/y.ts': "import { fakeClock } from './testing/clock';", 'a/testing/clock.ts': '' };
  const r = exec(t, { files, baseline: { counts: { [KEY]: 1 } } });
  assert.equal(r.code, 1);
  assert.match(r.err, /a\/y\.ts:1 {2}producción importa a\/testing\/clock/);
  assert.equal(r.out, '');
});

test('una tabla con dos dueñas falla sin medir: no se sabría a quién se le lee', (t) => {
  const files = { ...FILES, 'a/one.entity.ts': entity('One', 'shared'), 'b/other.entity.ts': entity('Other', 'shared') };
  const r = exec(t, { files, baseline: { counts: { [KEY]: 1 } } });
  assert.equal(r.code, 1);
  assert.match(r.err, /no tienen una sola dueña/);
  assert.match(r.err, /shared la declaran dos carpetas: a\/one\.entity\.ts y b\/other\.entity\.ts/);
  assert.equal(r.out, '');
});

test('--report añade el detalle por contexto y carpeta, y no cambia el resultado', (t) => {
  const r = exec(t, { baseline: { counts: {} }, argv: ['--report'] });
  assert.equal(r.code, 1);
  assert.match(r.out, /═══ Por contexto y carpeta ═══/);
  assert.match(r.out, /alpha -> beta {2}\(1\)\n {4}a -> b {2}\(1\)\n {6}a\/x\.ts:1/);
});

test('--update fija una mejora sin historial', (t) => {
  const r = exec(t, { baseline: { counts: { [KEY]: 3 } }, argv: ['--update'] });
  assert.equal(r.code, 0);
  assert.deepEqual(r.written.counts, { [KEY]: 1 });
  assert.deepEqual(r.written.history, []);
});

test('--update no sube una clave sin --force, ni con --force sin un ADR', (t) => {
  const plain = exec(t, { baseline: { counts: {} }, argv: ['--update'] });
  assert.equal(plain.code, 1);
  assert.match(plain.err, /no se reescribe hacia arriba/);
  assert.deepEqual(plain.written, { counts: {} });

  const noAdr = exec(t, { baseline: { counts: {} }, argv: ['--update', '--force', '--reason', 'porque sí'] });
  assert.equal(noAdr.code, 1);
  assert.match(noAdr.err, /--force exige --reason/);

  const justified = exec(t, { baseline: { counts: {} }, argv: ['--update', '--force', '--reason=ADR-0039: medición nueva'] });
  assert.equal(justified.code, 0);
  assert.deepEqual(justified.written.history, [
    { date: '2026-12-18', reason: 'ADR-0039: medición nueva', total: { before: 0, now: 1 }, raised: [{ key: KEY, before: 0, now: 1 }] },
  ]);
});

test('--json escribe una instantánea con la huella del árbol, el lector, el modelo y cada instancia', (t) => {
  const path = join(tree(t, {}), 'snapshot.json');
  const r = exec(t, { baseline: { counts: { [KEY]: 1 } }, argv: ['--json', path] });
  assert.equal(r.code, 0);
  const snapshot = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(snapshot.format, SNAPSHOT_FORMAT);
  assert.equal(snapshot.extractor, EXTRACTOR);
  assert.match(snapshot.tree, /^[0-9a-f]{64}$/);
  assert.deepEqual(snapshot.model.groupOfFolder, { a: 'alpha', b: 'beta', p: 'base' });
  assert.deepEqual(snapshot.violations, [
    {
      id: 'private-import|a/x.ts|1|../b/services/s',
      rule: 'private-import',
      from: 'alpha',
      to: 'beta',
      fromFolder: 'a',
      toFolder: 'b',
      target: 'b/services/s',
      file: 'a/x.ts',
      line: 1,
      spec: '../b/services/s',
    },
  ]);

  // La huella cambia si cambia el contenido de un archivo o su ruta.
  const again = (mutate) => {
    mutate(r.appRoot);
    const next = join(tree(t, {}), 'snapshot.json');
    run({ argv: ['--json', next], appRoot: r.appRoot, baselinePath: r.baselinePath, config: exampleConfig(), out: () => undefined, err: () => undefined });
    return JSON.parse(readFileSync(next, 'utf8')).tree;
  };
  const edited = again((root) => writeTree(root, { 'b/services/s.ts': 'export class S { x = 1 }' }));
  assert.notEqual(edited, snapshot.tree);
  const moved = again((root) => renameSync(join(root, 'b/services/s.ts'), join(root, 'b/services/t.ts')));
  assert.notEqual(moved, edited);
});

test('las opciones aceptan valor separado o con =', () => {
  assert.deepEqual(parseArgs(['--update', '--force', '--reason', 'ADR-0039: x', '--json=/tmp/s.json']), {
    update: true,
    report: false,
    force: true,
    reason: 'ADR-0039: x',
    json: '/tmp/s.json',
    rekeyFrom: '',
    rekeyName: '',
  });
  assert.equal(parseArgs(['--rekey-from', 'a.json', '--rekey-name=de-modulo-a-contexto']).rekeyName, 'de-modulo-a-contexto');
  assert.equal(parseArgs(['--reason', '--force']).reason, '');
});
