/**
 * Lo que guarda la línea base de fronteras: cuántas violaciones hay por clave `regla|origen|destino`. Cómo se
 * compara y qué exige una subida lo dice el trinquete común (`support/ratchet.mjs`).
 */
import { planHistory, sorted, sum } from '../support/ratchet.mjs';
import { keyOf } from './rules.mjs';

/** `regla|origen|destino` → cuántas. */
export function countByKey(violations) {
  const counts = {};
  for (const v of violations) counts[keyOf(v)] = (counts[keyOf(v)] ?? 0) + 1;
  return sorted(counts);
}

export function countByRule(violations) {
  const byRule = {};
  for (const v of violations) byRule[v.rule] = (byRule[v.rule] ?? 0) + 1;
  return byRule;
}

/**
 * La línea base nueva de un `--update`, o el motivo por el que no se escribe.
 *
 * Un reclaveado (`record`) no lista las claves que subieron, porque cambian de nombre: qué pasó con cada una lo dice
 * la correspondencia que cita.
 *
 * @returns {{ ok: true, baseline: object } | { ok: false, error: string, regressions: object[] }}
 */
export function planUpdate({ baseline, violations, generatedFrom, ...update }) {
  const counts = countByKey(violations);
  const plan = planHistory({ counts, baseline, ...update });
  if (!plan.ok) return plan;
  return { ok: true, baseline: { generatedFrom, total: sum(counts), byRule: countByRule(violations), counts, history: plan.history } };
}
