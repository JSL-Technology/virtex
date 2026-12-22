// La correspondencia de un reclaveado (ADR-0044 §4): cada instancia de la medición vieja y de la
// nueva queda reclaveada, medida por primera vez o fuera de la medición, con su motivo, y las cuentas
// cuadran clave por clave.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { run } from './cli.mjs';
import { correspond, whyNot } from './rekey.mjs';
import { analyze } from './rules.mjs';
import { entity, exampleConfig, exampleModel, factsOf, tree } from './test-support.mjs';

const FILES = {
  // alpha → beta, permitido; interior de beta: private-import.
  'a/x.ts': "import { S } from '../b/services/s';",
  // beta → alpha, prohibido: forbidden-dependency, y con a → b, un ciclo.
  'b/y.ts': "import { AModule } from '../a/a.module';",
  'a/a.module.ts': "import { BModule } from '../b/b.module';",
  'b/b.module.ts': '',
  'b/services/s.ts': '',
  // b2 → interior de b: mismo grupo (beta), no se mide salvo que b sea strict.
  'b2/z.ts': "import { T } from '../b/services/t';",
  'b/services/t.ts': '',
};

const measure = (facts, model) => ({ model, extractor: 'lector-1', violations: analyze(facts, model) });

/** Cada clave cuadra: lo que tenía = lo que se reclaveó + lo que dejó de medirse, y al revés. */
function assertBalanced(result) {
  let before = 0;
  for (const { before: n, to, noLongerMeasured } of Object.values(result.byOldKey)) {
    before += n;
    assert.equal(n, Object.values(to).reduce((a, b) => a + b, 0) + Object.values(noLongerMeasured).reduce((a, b) => a + b, 0));
  }
  let now = 0;
  for (const { now: n, from, newlyMeasured } of Object.values(result.byNewKey)) {
    now += n;
    assert.equal(n, Object.values(from).reduce((a, b) => a + b, 0) + Object.values(newlyMeasured).reduce((a, b) => a + b, 0));
  }
  assert.equal(before, result.before.total);
  assert.equal(now, result.after.total);
  assert.equal(result.summary.relabeled + result.summary.noLongerMeasured, result.before.total);
  assert.equal(result.summary.relabeled + result.summary.newlyMeasured, result.after.total);
}

test('renombrar los grupos reclavea cada instancia y no mide nada nuevo', (t) => {
  const facts = factsOf(t, FILES);
  const renamed = exampleModel({
    groupOfFolder: { a: 'uno', b: 'dos', b2: 'dos', c: 'tres', p: 'base' },
    dependencies: { uno: ['base', 'dos'], dos: ['base'], tres: ['base'], base: [] },
  });
  const result = correspond(measure(facts, exampleModel()), measure(facts, renamed));
  assertBalanced(result);
  assert.equal(result.cause, 'model');
  assert.equal(result.summary.newlyMeasured, 1); // el ciclo, que se vuelve a medir con los grupos nuevos
  assert.deepEqual(result.byOldKey['private-import|alpha|beta'].to, { 'private-import|uno|dos': 1 });
  assert.deepEqual(result.byNewKey['forbidden-dependency|dos|uno'].from, { 'forbidden-dependency|beta|alpha': 1 });
  assert.deepEqual(result.newlyMeasured.map((e) => [e.key, e.why]), [['module-cycle|dos|uno', 'regrouped']]);
  assert.deepEqual(result.noLongerMeasured.map((e) => [e.key, e.why]), [['module-cycle|alpha|beta', 'regrouped']]);
});

test('separar dos carpetas de un grupo mide lo que antes era interno, con su motivo', (t) => {
  const facts = factsOf(t, FILES);
  const split = exampleModel({
    groupOfFolder: { a: 'alpha', b: 'beta', b2: 'gamma2', c: 'gamma', p: 'base' },
    dependencies: { alpha: ['base', 'beta'], beta: ['base'], gamma: ['base'], gamma2: ['base'], base: [] },
  });
  const result = correspond(measure(facts, exampleModel()), measure(facts, split));
  assertBalanced(result);
  const newly = Object.fromEntries(result.newlyMeasured.map((e) => [e.key, e.why]));
  assert.equal(newly['forbidden-dependency|gamma2|beta'], 'same-group');
  assert.equal(newly['private-import|gamma2|beta'], 'same-group');
});

test('un DAG que permite una arista la deja de medir, con el motivo allowed', (t) => {
  const facts = factsOf(t, FILES);
  const allowing = exampleModel({ dependencies: { alpha: ['base', 'beta'], beta: ['base', 'alpha'], gamma: ['base'], base: [] } });
  const result = correspond(measure(facts, exampleModel()), measure(facts, allowing));
  assertBalanced(result);
  assert.deepEqual(
    result.noLongerMeasured.filter((e) => e.key.startsWith('forbidden-dependency')).map((e) => [e.key, e.why]),
    [['forbidden-dependency|beta|alpha', 'allowed']],
  );
});

test('un ciclo de carpetas deja de medirse si sus carpetas ya no comparten grupo, y un par se mide siempre', (t) => {
  const facts = factsOf(t, {
    'b/x.ts': "import { M } from '../b2/b2.module';",
    'b2/x.ts': "import { M } from '../b3/b3.module';",
    'b2/y.ts': "import { M } from '../b/b.module';",
    'b3/x.ts': "import { M } from '../b/b.module';",
  });
  const grouped = (b3) =>
    exampleModel({ groupOfFolder: { b: 'beta', b2: 'beta', b3, p: 'base' }, dependencies: { beta: ['otro'], otro: ['beta'], base: [] } });
  const joined = measure(facts, grouped('beta'));
  const split = measure(facts, grouped('otro'));
  const apart = correspond(joined, split);
  assertBalanced(apart);
  assert.deepEqual(apart.noLongerMeasured.map((e) => [e.key, e.why]), [['folder-cycle|b|b2 → b3', 'other-group']]);
  assert.deepEqual(apart.byOldKey['folder-cycle|b|b2'].to, { 'folder-cycle|b|b2': 1 });
  const together = correspond(split, joined).newlyMeasured.filter((e) => e.key.startsWith('folder-cycle'));
  assert.deepEqual(together.map((e) => [e.key, e.why]), [['folder-cycle|b|b2 → b3', 'other-group']]);
});

test('un archivo que pasa a ser de prueba reclavea sus imports a :spec y deja de medir lo demás', (t) => {
  const facts = factsOf(t, {
    'a/x.testing.ts': [
      "import { EntityManager } from 'typeorm';",
      "import { save } from '../b/services/s';",
      'export const setup = (manager: EntityManager) => save(manager);',
    ].join('\n'),
    'b/services/s.ts': '',
  });
  const strictSpec = exampleModel({ testFiles: ['\\.spec\\.ts$'] });
  const result = correspond(measure(facts, strictSpec), measure(facts, exampleModel()));
  assertBalanced(result);
  assert.deepEqual(result.byOldKey['private-import|alpha|beta'].to, { 'private-import:spec|alpha|beta': 1 });
  assert.deepEqual(result.noLongerMeasured.map((e) => [e.key, e.why]), [['cross-module-transaction|alpha|beta', 'test-code']]);
  assert.deepEqual(result.unexplained, []);
});

test('un ciclo entre contextos que desaparece sin que cambien los contextos no lo explica el modelo', (t) => {
  const facts = factsOf(t, FILES);
  const before = measure(facts, exampleModel());
  const after = measure(facts, exampleModel({ testFiles: ['^b/'] }));
  const result = correspond(before, after);
  assert.deepEqual(result.unexplained.filter((e) => e.key.startsWith('module-cycle')).map((e) => [e.side, e.key]), [['before', 'module-cycle|alpha|beta']]);
});

test('una capa que deja de permitir una carpeta la empieza a medir, con el motivo allowed', (t) => {
  const facts = factsOf(t, { 'q/x.ts': "import { U } from '../p/u';", 'p/u.ts': '' });
  const layered = (q) => exampleModel({ groupOfFolder: { p: 'base', q: 'base' }, platformDependencies: { p: [], q } });
  const result = correspond(measure(facts, layered(['p'])), measure(facts, layered([])));
  assertBalanced(result);
  assert.deepEqual(result.newlyMeasured.map((e) => [e.key, e.why]), [['platform-layer|q|p', 'allowed']]);
});

/** Por qué empieza a medirse, o deja de hacerlo, cada tabla ajena al pasar de un modelo al otro. */
function tablesBetween(t, files, before, after) {
  const measured = (model) => measure(factsOf(t, files, model), model);
  const result = correspond(measured(before), measured(after));
  assertBalanced(result);
  assert.deepEqual(result.unexplained, []);
  return { added: result.newlyMeasured.map((e) => [e.key, e.why]), removed: result.noLongerMeasured.map((e) => [e.key, e.why]), byOldKey: result.byOldKey };
}

test('una tabla sin entidad cambia de dueña, la gana o la pierde', (t) => {
  const files = { 'a/q.ts': "const q = 'SELECT 1 FROM legacy';", 'b/x.ts': '', 'c/x.ts': '' };
  const owned = (owner) => exampleModel({ tablesWithoutEntity: owner ? { 'public.legacy': owner } : {} });
  assert.deepEqual(tablesBetween(t, files, owned('b'), owned('c')).byOldKey['foreign-table-sql|a|b'].to, { 'foreign-table-sql|a|c': 1 });
  assert.deepEqual(tablesBetween(t, files, owned(null), owned('b')).added, [['foreign-table-sql|a|b', 'unowned-table']]);
  assert.deepEqual(tablesBetween(t, files, owned('b'), owned('a')).removed, [['foreign-table-sql|a|b', 'same-folder']]);
});

test('declarar una función que recibe un nombre cuenta sus llamadas en vez de su consulta', (t) => {
  const files = {
    'b/invoice.entity.ts': entity('Invoice', 'invoices'),
    'c/owns.ts': 'export const owns = (table: string) => query(`SELECT 1 FROM ${table}`);',
    'a/x.ts': "import { owns } from '../c/owns';\nowns('invoices');",
  };
  const undeclared = exampleModel();
  const declared = exampleModel({ tableNameReceivers: [{ module: 'c/owns', function: 'owns', argument: 0 }] });
  const { added, removed } = tablesBetween(t, files, undeclared, declared);
  assert.deepEqual(added, [['foreign-table-sql|a|b', 'undeclared-receiver']]);
  assert.deepEqual(removed, [['foreign-table-sql|c|(tabla interpolada)', 'declared-receiver']]);
  assert.deepEqual(tablesBetween(t, files, declared, undeclared).added, [['foreign-table-sql|c|(tabla interpolada)', 'declared-receiver']]);
});

test('la carpeta del esquema y el código de prueba dejan de contar sus consultas', (t) => {
  const files = { 'b/invoice.entity.ts': entity('Invoice', 'invoices'), 'a/q.ts': "const q = 'SELECT 1 FROM invoices';" };
  assert.deepEqual(tablesBetween(t, files, exampleModel(), exampleModel({ schemaFolder: 'a' })).removed, [['foreign-table-sql|a|b', 'schema-folder']]);
  assert.deepEqual(tablesBetween(t, files, exampleModel(), exampleModel({ testFiles: ['^a/q'] })).removed, [['foreign-table-sql|a|b', 'test-code']]);
});

test('folder-private-import pasa a private-import cuando las carpetas dejan de compartir grupo', (t) => {
  const facts = factsOf(t, FILES);
  const strict = exampleModel({ folderBoundaries: { b: { strict: true, notImportedBy: [] } } });
  const split = exampleModel({
    groupOfFolder: { a: 'alpha', b: 'beta', b2: 'gamma2', c: 'gamma', p: 'base' },
    dependencies: { alpha: ['base', 'beta'], beta: ['base'], gamma: ['base'], gamma2: ['base', 'beta'], base: [] },
    folderBoundaries: { b: { strict: true, notImportedBy: [] } },
  });
  const result = correspond(measure(facts, strict), measure(facts, split));
  assertBalanced(result);
  assert.deepEqual(result.byOldKey['folder-private-import|b2|b'].to, { 'private-import|gamma2|beta': 1 });
});

test('un cambio de lector explica cada diferencia como extraction', (t) => {
  const facts = factsOf(t, FILES);
  const before = measure(facts, exampleModel());
  const after = { ...before, extractor: 'otro-1', violations: before.violations.slice(1) };
  const result = correspond(before, after);
  assertBalanced(result);
  assert.equal(result.cause, 'extractor');
  assert.deepEqual(result.noLongerMeasured.map((e) => e.why), ['extraction']);
});

test('una correspondencia tiene exactamente una causa', (t) => {
  const facts = factsOf(t, FILES);
  const before = measure(facts, exampleModel());
  assert.throws(() => correspond(before, before), /no-cause/);
  const other = { ...measure(facts, exampleModel({ buildingBlocks: { folders: [], except: [] } })), extractor: 'otro-1' };
  assert.throws(() => correspond(before, other), /two-causes/);
});

test('una diferencia que el modelo no explica se señala, no se publica como motivo', (t) => {
  const facts = factsOf(t, FILES);
  const before = measure(facts, exampleModel());
  const after = measure(facts, exampleModel({ buildingBlocks: { folders: ['p', 'c'], except: [] } }));
  // Una instancia que el modelo viejo también contaría, pero que falta en la medición vieja.
  const tampered = { ...before, violations: before.violations.filter((v) => v.rule !== 'private-import') };
  const result = correspond(tampered, after);
  assert.equal(result.unexplained.length, 1);
  assert.equal(result.unexplained[0].key, 'private-import|alpha|beta');
});

test('whyNot da el motivo con el modelo, o null si el modelo sí la cuenta', (t) => {
  const facts = factsOf(t, FILES);
  const [violation] = analyze(facts, exampleModel()).filter((v) => v.rule === 'private-import');
  assert.equal(whyNot(exampleModel(), violation), null);
  assert.equal(whyNot(exampleModel({ buildingBlocks: { folders: ['b'], except: [] } }), violation), 'building-block');
  assert.equal(whyNot(exampleModel({ publicSurface: ['^b/services/'] }), violation), 'public-surface');
  assert.equal(whyNot(exampleModel({ groupOfFolder: { a: 'beta', b: 'beta', b2: 'beta', c: 'gamma', p: 'base' } }), violation), 'same-group');
});

// ── La orden ─────────────────────────────────────────────────────────────────────────────────────

const BEFORE = exampleConfig();
const AFTER = exampleConfig({
  CONTEXT_OF_FOLDER: { a: 'uno', b: 'dos', p: 'base' },
  CONTEXT_DEPENDENCIES: { uno: ['dos', 'base'], dos: ['base'], base: [] },
});
const TREE = { 'a/x.ts': "import { S } from '../b/services/s';", 'b/services/s.ts': '', 'p/date.ts': '' };

/** Un árbol con su baseline fijado y una instantánea de la medición vieja. */
function prepared(t) {
  const appRoot = tree(t, TREE);
  const dir = tree(t, {});
  const baselinePath = join(dir, 'baseline.json');
  const snapshot = join(dir, 'snapshot.json');
  const quiet = { out: () => undefined, err: () => undefined, today: '2026-12-18' };
  assert.equal(run({ argv: ['--update', '--force', '--reason', 'ADR-0039: inicio'], appRoot, baselinePath, config: BEFORE, ...quiet }), 0);
  assert.equal(run({ argv: ['--json', snapshot], appRoot, baselinePath, config: BEFORE, ...quiet }), 0);
  const exec = (argv, cfg = AFTER) => {
    const lines = { out: [], err: [] };
    const code = run({ argv, appRoot, baselinePath, config: cfg, out: (l) => lines.out.push(l), err: (l) => lines.err.push(l), today: '2026-12-18' });
    return { code, out: lines.out.join('\n'), err: lines.err.join('\n') };
  };
  return { appRoot, dir, baselinePath, snapshot, exec };
}

test('--rekey-from sin --update muestra la correspondencia y no escribe nada', (t) => {
  const { baselinePath, snapshot, exec } = prepared(t);
  const before = readFileSync(baselinePath, 'utf8');
  const r = exec(['--rekey-from', snapshot]);
  assert.equal(r.code, 0);
  assert.match(r.out, /reclaveadas: 1 \(sin cambio de clave: 0\)/);
  assert.equal(readFileSync(baselinePath, 'utf8'), before);
});

test('--rekey-from con --update publica la correspondencia y la cita en el historial', (t) => {
  const { dir, baselinePath, snapshot, exec } = prepared(t);
  assert.equal(exec(['--rekey-from', snapshot, '--update', '--reason', 'ADR-0044: prueba']).code, 1, 'sin nombre');
  assert.equal(exec(['--rekey-from', snapshot, '--update', '--rekey-name', 'prueba']).code, 1, 'sin motivo');
  const r = exec(['--rekey-from', snapshot, '--update', '--reason', 'ADR-0044: prueba', '--rekey-name', 'prueba']);
  assert.equal(r.code, 0, r.err);
  const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'));
  assert.deepEqual(baseline.counts, { 'private-import|uno|dos': 1 });
  const entry = baseline.history.at(-1);
  assert.equal(entry.kind, 'rekey');
  assert.equal(entry.correspondence, 'module-boundaries.rekeys/2026-12-18-prueba.json');
  const published = JSON.parse(readFileSync(join(dir, entry.correspondence), 'utf8'));
  assert.equal(published.reason, 'ADR-0044: prueba');
  assert.deepEqual(published.byOldKey['private-import|alpha|beta'].to, { 'private-import|uno|dos': 1 });
  assert.equal('unexplained' in published, false);
  // Una correspondencia publicada no se reescribe.
  writeFileSync(baselinePath, JSON.stringify({ counts: { 'private-import|alpha|beta': 1 } }));
  const again = exec(['--rekey-from', snapshot, '--update', '--reason', 'ADR-0044: prueba', '--rekey-name', 'prueba']);
  assert.equal(again.code, 1);
  assert.match(again.err, /no se reescribe/);
});

test('--rekey-from se niega con otro árbol, con una instantánea que no es el baseline o sin causa', (t) => {
  const { appRoot, baselinePath, snapshot, exec } = prepared(t);
  assert.match(exec(['--rekey-from', snapshot], BEFORE).err, /Nada que reclavear/);

  writeFileSync(baselinePath, JSON.stringify({ counts: { 'private-import|alpha|beta': 2 } }));
  assert.match(exec(['--rekey-from', snapshot]).err, /no es la medición del baseline/);

  writeFileSync(join(appRoot, 'a/x.ts'), "import { S } from '../b/services/s';\n// otro árbol");
  assert.match(exec(['--rekey-from', snapshot]).err, /es de otro árbol/);
  assert.equal(existsSync(join(appRoot, '..', 'module-boundaries.rekeys')), false);
});
