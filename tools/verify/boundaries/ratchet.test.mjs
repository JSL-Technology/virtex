// El trinquete: compara clave por clave, y una subida solo se escribe con --force y un motivo que
// cite un ADR, que queda en el historial (ADR-0039 §5).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { citesAdr, compare, countByKey, planUpdate, sum } from './ratchet.mjs';

const v = (rule, from, to) => ({ rule, from, to });
const many = (n, rule, from, to) => Array.from({ length: n }, () => v(rule, from, to));
const TODAY = '2026-12-18';

test('cuenta por clave, con las claves en orden', () => {
  const counts = countByKey([v('z', 'a', 'b'), v('a', 'x', 'y'), v('z', 'a', 'b')]);
  assert.deepEqual(Object.entries(counts), [
    ['a|x|y', 1],
    ['z|a|b', 2],
  ]);
  assert.equal(sum(counts), 3);
});

test('una clave nueva o más alta es una regresión; una más baja o ausente, una mejora', () => {
  const { regressions, improvements } = compare({ 'r|a|b': 3, 'r|n|m': 1 }, { 'r|a|b': 2, 'r|c|d': 4 });
  assert.deepEqual(regressions, [
    { key: 'r|a|b', before: 2, now: 3 },
    { key: 'r|n|m', before: 0, now: 1 },
  ]);
  assert.deepEqual(improvements, [{ key: 'r|c|d', before: 4, now: 0 }]);
});

test('un --update sin subidas escribe y no añade historial', () => {
  const baseline = { counts: { 'r|a|b': 3 }, history: [{ date: '2026-01-01', reason: 'ADR-0001: x' }] };
  const plan = planUpdate({ baseline, violations: many(2, 'r', 'a', 'b'), today: TODAY, generatedFrom: 'g' });
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.baseline.counts, { 'r|a|b': 2 });
  assert.deepEqual(plan.baseline.history, baseline.history);
  assert.equal(plan.baseline.total, 2);
});

test('una clave que sube no se escribe aunque el total baje', () => {
  // El agujero que el trinquete por totales dejaba abierto: +1 en una clave, −5 en otra.
  const baseline = { counts: { 'r|a|b': 1, 'r|c|d': 6 } };
  const violations = [...many(2, 'r', 'a', 'b'), ...many(1, 'r', 'c', 'd')];
  const plan = planUpdate({ baseline, violations, today: TODAY, generatedFrom: 'g' });
  assert.equal(plan.ok, false);
  assert.equal(plan.error, 'rise-without-force');
  assert.deepEqual(plan.regressions, [{ key: 'r|a|b', before: 1, now: 2 }]);
});

test('--force sin un ADR en el motivo no escribe', () => {
  const plan = planUpdate({
    baseline: { counts: {} },
    violations: many(1, 'r', 'a', 'b'),
    force: true,
    reason: 'porque sí',
    today: TODAY,
    generatedFrom: 'g',
  });
  assert.equal(plan.ok, false);
  assert.equal(plan.error, 'reason-without-adr');
  assert.equal(citesAdr('ADR-39: x'), false);
  assert.equal(citesAdr('Según ADR-0039 §5'), true);
});

test('--force con un ADR escribe y deja la subida en el historial', () => {
  const previous = { date: '2026-01-01', reason: 'ADR-0001: x' };
  const plan = planUpdate({
    baseline: { counts: { 'r|a|b': 1 }, history: [previous] },
    violations: many(3, 'r', 'a', 'b'),
    force: true,
    reason: 'ADR-0039: primera medición',
    today: TODAY,
    generatedFrom: 'g',
  });
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.baseline.history, [
    previous,
    { date: TODAY, reason: 'ADR-0039: primera medición', total: { before: 1, now: 3 }, raised: [{ key: 'r|a|b', before: 1, now: 3 }] },
  ]);
});

test('un reclaveado deja su entrada aunque ninguna clave suba, y cita la correspondencia', () => {
  const record = { kind: 'rekey', cause: 'model', correspondence: 'rekeys/x.json', summary: { relabeled: 1 } };
  const args = { baseline: { counts: { 'r|a|b': 1 } }, violations: many(1, 'r', 'a', 'b'), today: TODAY, generatedFrom: 'g', record };
  assert.equal(planUpdate({ ...args, force: true, reason: 'sin citar' }).error, 'reason-without-adr');
  const plan = planUpdate({ ...args, force: true, reason: 'ADR-0044: contextos' });
  assert.deepEqual(plan.baseline.history, [{ date: TODAY, reason: 'ADR-0044: contextos', total: { before: 1, now: 1 }, ...record }]);
});
