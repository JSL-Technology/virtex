// La línea base de fronteras: cuenta por clave y por regla, con el gobierno del trinquete común
// (`support/ratchet.test.mjs`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countByKey, countByRule, planUpdate } from './ratchet.mjs';

const v = (rule, from, to) => ({ rule, from, to });
const TODAY = '2026-12-18';

test('cuenta por clave, con las claves en orden, y por regla', () => {
  const violations = [v('z', 'a', 'b'), v('a', 'x', 'y'), v('z', 'a', 'b')];
  assert.deepEqual(Object.entries(countByKey(violations)), [
    ['a|x|y', 1],
    ['z|a|b', 2],
  ]);
  assert.deepEqual(countByRule(violations), { z: 2, a: 1 });
});

test('la línea base nueva lleva las cuentas y conserva el historial', () => {
  const history = [{ date: '2026-01-01', reason: 'ADR-0001: x' }];
  const baseline = { counts: { 'r|a|b': 3 }, history };
  const plan = planUpdate({ baseline, violations: [v('r', 'a', 'b'), v('r', 'a', 'b')], today: TODAY, generatedFrom: 'g' });
  assert.deepEqual(plan, { ok: true, baseline: { generatedFrom: 'g', total: 2, byRule: { r: 2 }, counts: { 'r|a|b': 2 }, history } });
});

test('una subida sin permiso no se escribe, y con él queda en el historial', () => {
  const update = { baseline: { counts: { 'r|a|b': 1 } }, violations: [v('r', 'a', 'b'), v('r', 'c', 'd')], today: TODAY, generatedFrom: 'g' };
  const raised = [{ key: 'r|c|d', before: 0, now: 1 }];
  assert.deepEqual(planUpdate(update), { ok: false, error: 'rise-without-force', regressions: raised });
  const { baseline } = planUpdate({ ...update, force: true, reason: 'ADR-0039: primera medición' });
  assert.deepEqual(baseline.history, [{ date: TODAY, reason: 'ADR-0039: primera medición', total: { before: 1, now: 2 }, raised }]);
});

test('un reclaveado cita su correspondencia, no las claves que suben', () => {
  const record = { kind: 'rekey', cause: 'model', correspondence: 'rekeys/x.json', summary: { relabeled: 1 } };
  const update = { baseline: { counts: { 'r|a|b': 1 } }, violations: [v('r', 'c', 'd')], today: TODAY, generatedFrom: 'g', record };
  const { baseline } = planUpdate({ ...update, force: true, reason: 'ADR-0044: contextos' });
  assert.deepEqual(baseline.history, [{ date: TODAY, reason: 'ADR-0044: contextos', total: { before: 1, now: 1 }, ...record }]);
});
