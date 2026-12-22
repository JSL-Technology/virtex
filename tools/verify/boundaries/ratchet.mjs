/**
 * El trinquete: el baseline registra cuántas violaciones hay por clave `regla|origen|destino`, y una
 * medición falla si **alguna** clave sube. Bajar es gratis; subir cuesta el build.
 *
 * La comparación es clave por clave. Antes bastaba con que el total no subiera, así que una clave
 * podía empeorar mientras otra mejoraba más, y la subida quedaba escrita sin que nadie la pidiera
 * (ADR-0039 §5).
 */
import { keyOf } from './rules.mjs';

/** `regla|origen|destino` → cuántas, con las claves ordenadas para que el archivo sea estable. */
export function countByKey(violations) {
  const counts = {};
  for (const v of violations) counts[keyOf(v)] = (counts[keyOf(v)] ?? 0) + 1;
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

export function countByRule(violations) {
  const byRule = {};
  for (const v of violations) byRule[v.rule] = (byRule[v.rule] ?? 0) + 1;
  return byRule;
}

export const sum = (counts) => Object.values(counts).reduce((a, b) => a + b, 0);

/** Las claves que suben (o aparecen) y las que bajan (o desaparecen) respecto al baseline. */
export function compare(counts, previous) {
  const regressions = [];
  const improvements = [];
  for (const [key, now] of Object.entries(counts)) {
    const before = previous[key] ?? 0;
    if (now > before) regressions.push({ key, before, now });
  }
  for (const [key, before] of Object.entries(previous)) {
    const now = counts[key] ?? 0;
    if (now < before) improvements.push({ key, before, now });
  }
  const order = (a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  return { regressions: regressions.sort(order), improvements: improvements.sort(order) };
}

/** Un motivo vale si cita el ADR que justifica la subida. */
export const citesAdr = (reason) => /\bADR-\d{4}\b/.test(reason ?? '');

/**
 * El baseline nuevo de un `--update`, o el motivo por el que no se escribe.
 *
 * Una subida deliberada exige `force` y un `reason` que cite un ADR. El motivo, la fecha y las claves
 * que subieron quedan en `history`, dentro del propio baseline: una excepción a un trinquete sin
 * rastro escrito es la forma más barata de que el trinquete deje de existir.
 *
 * Un reclaveado (`record`, ADR-0044 §4) siempre deja su entrada, suba o no alguna clave, porque cambia lo
 * que mide el baseline. Sus claves cambian de nombre, así que qué pasó con cada una lo dice la
 * correspondencia que cita, no la lista de las que subieron.
 *
 * @returns {{ ok: true, baseline: object } | { ok: false, error: string, regressions: object[] }}
 */
export function planUpdate({ baseline, violations, force = false, reason = '', today, generatedFrom, record = null }) {
  const counts = countByKey(violations);
  const previous = baseline.counts ?? {};
  const { regressions } = compare(counts, previous);
  const history = Array.isArray(baseline.history) ? [...baseline.history] : [];
  if (regressions.length || record) {
    if (!force) return { ok: false, error: 'rise-without-force', regressions };
    if (!citesAdr(reason)) return { ok: false, error: 'reason-without-adr', regressions };
    history.push({
      date: today,
      reason,
      total: { before: sum(previous), now: sum(counts) },
      ...(record ?? { raised: regressions }),
    });
  }
  return {
    ok: true,
    baseline: { generatedFrom, total: sum(counts), byRule: countByRule(violations), counts, history },
  };
}
