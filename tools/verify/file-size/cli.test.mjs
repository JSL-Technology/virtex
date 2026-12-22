// La línea de órdenes: qué falla, qué se fija y qué deja rastro (ADR-0045 §4, ADR-0039 §5).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { GENERATED_FROM, run } from './cli.mjs';
import { LIMIT } from './measure.mjs';
import { big, lines, repository } from './test-support.mjs';

const FILE = 'apps/a/x.ts';

/** Ejecuta el verificador sobre un repositorio de ejemplo con esta línea base (archivo → líneas). */
function exec(t, files, before, ...argv) {
  const root = repository(t, files);
  const baselinePath = join(root, 'baseline.json');
  if (before) writeFileSync(baselinePath, JSON.stringify({ counts: before, history: [] }));
  const written = { out: [], err: [] };
  const code = run({ argv, root, baselinePath, out: (line) => written.out.push(line), err: (line) => written.err.push(line), today: '2026-12-22' });
  return { code, out: written.out.join('\n'), err: written.err.join('\n'), baseline: existsSync(baselinePath) ? JSON.parse(readFileSync(baselinePath, 'utf8')) : null };
}

test('falla si un archivo de la línea base crece, y no si se queda igual o baja', (t) => {
  const grown = exec(t, { [FILE]: lines(702) }, { [FILE]: 700 });
  assert.equal(grown.code, 1);
  assert.match(grown.err, /apps\/a\/x\.ts {3}700 → 702 líneas {2}\(\+2\)/);
  assert.match(grown.err, /guía 16 §4\.14/);

  const same = exec(t, { [FILE]: lines(700) }, { [FILE]: 700 });
  assert.deepEqual([same.code, same.err], [0, '']);
  assert.doesNotMatch(same.out, /bajan/);

  const shrunk = exec(t, { [FILE]: lines(650) }, { [FILE]: 700 });
  assert.equal(shrunk.code, 0);
  assert.match(shrunk.out, /1 archivo\(s\) bajan.*--update/);
});

test('falla si otro archivo pasa del límite, aunque el total baje', (t) => {
  const { code, err } = exec(t, { [FILE]: big(), 'apps/a/y.ts': lines(700) }, { 'apps/a/y.ts': 900 });
  assert.equal(code, 1);
  assert.match(err, new RegExp(`apps/a/x\\.ts {3}${LIMIT + 1} líneas, y el límite es ${LIMIT}`));
  assert.doesNotMatch(err, /y\.ts/);
});

test('cada medición lista los eximidos, y una exención que no vale no deja medir', (t) => {
  const exempt = exec(t, { [FILE]: big('// file-size-allow: una tabla.') }, {});
  assert.equal(exempt.code, 0);
  assert.match(exempt.out, new RegExp(`Eximido: apps/a/x\\.ts, ${LIMIT + 1} líneas: una tabla\\.`));

  const invalid = exec(t, { [FILE]: big('// file-size-allow:') }, {});
  assert.deepEqual([invalid.code, invalid.out], [1, '']);
  assert.match(invalid.err, /no dice el motivo/);
});

test('--update fija lo que baja, y olvida el que ya cabe', (t) => {
  const { code, baseline } = exec(t, { [FILE]: lines(650), 'apps/a/y.ts': lines(500) }, { [FILE]: 700, 'apps/a/y.ts': 800 }, '--update');
  assert.equal(code, 0);
  assert.deepEqual(baseline, { generatedFrom: GENERATED_FROM, limit: LIMIT, files: 1, total: 650, counts: { [FILE]: 650 }, history: [] });
});

test('una subida solo se escribe con --force y un motivo que cite un ADR, y queda en el historial', (t) => {
  const files = { [FILE]: lines(702) };
  const refused = exec(t, files, { [FILE]: 700 }, '--update');
  assert.deepEqual([refused.code, refused.baseline.counts], [1, { [FILE]: 700 }]);
  assert.match(refused.err, /no se reescribe hacia arriba/);

  const unjustified = exec(t, files, { [FILE]: 700 }, '--update', '--force', '--reason', 'porque sí');
  assert.deepEqual([unjustified.code, unjustified.baseline.counts], [1, { [FILE]: 700 }]);
  assert.match(unjustified.err, /--force exige --reason con el ADR/);

  const { code, baseline } = exec(t, files, { [FILE]: 700 }, '--update', '--force', '--reason=ADR-0045: x');
  assert.equal(code, 0);
  assert.deepEqual(baseline.history, [
    { date: '2026-12-22', reason: 'ADR-0045: x', total: { before: 700, now: 702 }, raised: [{ key: FILE, before: 700, now: 702 }] },
  ]);
});

test('sin línea base, lo primero que se mide también es una subida', (t) => {
  assert.equal(exec(t, { [FILE]: big() }, null).code, 1);
  assert.equal(exec(t, { [FILE]: big() }, null, '--update').baseline, null);
  assert.deepEqual(exec(t, { [FILE]: big() }, null, '--update', '--force', '--reason', 'ADR-0045: primera medición').baseline.counts, { [FILE]: LIMIT + 1 });
});

test('una opción que no existe falla sin medir', (t) => {
  const { code, out, err } = exec(t, { [FILE]: big() }, {}, '--actualiza');
  assert.deepEqual([code, out], [1, '']);
  assert.match(err, /--actualiza/);
});
