/**
 * El trinquete: una línea base guarda la cuenta de cada clave, y una medición falla si **alguna** sube. Bajar es
 * gratis; subir cuesta el build.
 *
 * Lo usan los verificadores que empiezan con deuda heredada: `verify:boundaries` cuenta violaciones por par de
 * contextos o carpetas, y `verify:file-size`, líneas por archivo.
 *
 * La comparación es clave por clave. Antes bastaba con que el total no subiera, así que una clave podía empeorar
 * mientras otra mejoraba más, y la subida quedaba escrita sin que nadie la pidiera (ADR-0039 §5).
 */

const byKey = (a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

/** Las cuentas con sus claves en orden, para que el archivo de la línea base sea estable. */
export const sorted = (counts) => Object.fromEntries(Object.entries(counts).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

export const sum = (counts) => Object.values(counts).reduce((a, b) => a + b, 0);

/** Las claves que suben (o aparecen) y las que bajan (o desaparecen) respecto a la línea base. */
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
  return { regressions: regressions.sort(byKey), improvements: improvements.sort(byKey) };
}

/** Un motivo vale si cita el ADR que justifica la subida. */
export const citesAdr = (reason) => /\bADR-\d{4}\b/.test(reason ?? '');

/**
 * El historial que deja escribir `counts` sobre `baseline`, o el motivo por el que no se escriben.
 *
 * Una subida deliberada exige `force` y un `reason` que cite un ADR. El motivo, la fecha y las claves que subieron
 * quedan en `history`, dentro de la propia línea base: una excepción a un trinquete sin rastro escrito es la forma
 * más barata de que el trinquete deje de existir.
 *
 * `record` es lo que anota un cambio que no es una subida, y siempre deja su entrada: un reclaveado, que cambia lo
 * que se mide (ADR-0044 §4).
 *
 * @returns {{ ok: true, history: object[] } | { ok: false, error: string, regressions: object[] }}
 */
export function planHistory({ counts, baseline, force = false, reason = '', today, record = null }) {
  const previous = baseline.counts ?? {};
  const { regressions } = compare(counts, previous);
  const history = Array.isArray(baseline.history) ? [...baseline.history] : [];
  if (!regressions.length && !record) return { ok: true, history };
  if (!force) return { ok: false, error: 'rise-without-force', regressions };
  if (!citesAdr(reason)) return { ok: false, error: 'reason-without-adr', regressions };
  const entry = { date: today, reason, total: { before: sum(previous), now: sum(counts) }, ...(record ?? { raised: regressions }) };
  return { ok: true, history: [...history, entry] };
}
