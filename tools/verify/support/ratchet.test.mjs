// El trinquete común: compara clave por clave, y una subida solo se escribe con `force` y un motivo que cite un ADR,
// que queda en el historial (ADR-0039 §5).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { citesAdr, compare, planHistory, sorted, sum } from './ratchet.mjs';

const TODAY = '2026-12-18';

test('las claves se guardan en orden y se suman', () => {
  const counts = sorted({ z: 2, a: 1 });
  assert.deepEqual(Object.entries(counts), [
    ['a', 1],
    ['z', 2],
  ]);
  assert.equal(sum(counts), 3);
});

test('una clave nueva o más alta es una regresión; una más baja o ausente, una mejora', () => {
  const { regressions, improvements } = compare({ a: 3, n: 1 }, { a: 2, c: 4 });
  assert.deepEqual(regressions, [
    { key: 'a', before: 2, now: 3 },
    { key: 'n', before: 0, now: 1 },
  ]);
  assert.deepEqual(improvements, [{ key: 'c', before: 4, now: 0 }]);
});

test('sin subidas se escribe y el historial no cambia', () => {
  const history = [{ date: '2026-01-01', reason: 'ADR-0001: x' }];
  assert.deepEqual(planHistory({ counts: { a: 2 }, baseline: { counts: { a: 3 }, history }, today: TODAY }), { ok: true, history });
});

test('una clave que sube no se escribe aunque el total baje', () => {
  // El agujero que el trinquete por totales dejaba abierto: +1 en una clave, −5 en otra.
  assert.deepEqual(planHistory({ counts: { a: 2, c: 1 }, baseline: { counts: { a: 1, c: 6 } }, today: TODAY }), {
    ok: false,
    error: 'rise-without-force',
    regressions: [{ key: 'a', before: 1, now: 2 }],
  });
});

test('con `force`, pero sin un ADR en el motivo, no se escribe', () => {
  const plan = planHistory({ counts: { a: 1 }, baseline: {}, force: true, reason: 'porque sí', today: TODAY });
  assert.deepEqual([plan.ok, plan.error], [false, 'reason-without-adr']);
  assert.deepEqual(['ADR-39: x', 'Según ADR-0039 §5', undefined].map(citesAdr), [false, true, false]);
});

test('con `force` y un ADR se escribe, y la subida queda en el historial', () => {
  const previous = { date: '2026-01-01', reason: 'ADR-0001: x' };
  const plan = planHistory({ counts: { a: 3 }, baseline: { counts: { a: 1 }, history: [previous] }, force: true, reason: 'ADR-0039: primera medición', today: TODAY });
  assert.deepEqual(plan, {
    ok: true,
    history: [previous, { date: TODAY, reason: 'ADR-0039: primera medición', total: { before: 1, now: 3 }, raised: [{ key: 'a', before: 1, now: 3 }] }],
  });
});

test('un cambio con `record` deja su entrada aunque ninguna clave suba', () => {
  const update = { counts: { a: 1 }, baseline: { counts: { a: 1 } }, today: TODAY, record: { kind: 'rekey' } };
  assert.equal(planHistory(update).error, 'rise-without-force');
  assert.equal(planHistory({ ...update, force: true, reason: 'sin citar' }).error, 'reason-without-adr');
  assert.deepEqual(planHistory({ ...update, force: true, reason: 'ADR-0044: contextos' }).history, [
    { date: TODAY, reason: 'ADR-0044: contextos', total: { before: 1, now: 1 }, kind: 'rekey' },
  ]);
});
