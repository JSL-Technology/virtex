/**
 * La correspondencia entre dos mediciones del mismo árbol (ADR-0044 §4).
 *
 * Una medición puede cambiar sin que cambie el código: cambia el modelo (qué carpeta es de qué
 * contexto, de quién puede depender cada uno, qué es superficie pública) o cambia el lector (cómo se
 * leen los archivos). En los dos casos el baseline se reclavea, y el trinquete no sabe por sí solo si
 * una clave que sube es una violación nueva o una vieja con otro nombre.
 *
 * La correspondencia lo resuelve instancia por instancia. Cada violación tiene una identidad que no
 * depende del modelo (regla, archivo, línea y especificador). Entre dos mediciones del mismo árbol,
 * cada instancia está en uno de tres casos:
 *
 * - **reclaveada**: está en las dos, quizá con otra clave. `folder-private-import|auth|saas` pasa a
 *   `private-import|identidad|monetizacion`: el mismo import, medido entre contextos;
 * - **medida por primera vez**: solo está en la nueva, con el motivo por el que la vieja no la contaba
 *   (`same-group`: las dos carpetas eran del mismo grupo; `allowed`: el DAG viejo lo permitía…);
 * - **deja de medirse**: solo está en la vieja, con el motivo por el que la nueva no la cuenta.
 *
 * Una correspondencia tiene una sola causa: cambia el modelo o cambia el lector, nunca los dos. Si
 * cambia el lector, cada diferencia es `extraction`. Si cambia el modelo, cada diferencia la explica el
 * predicado de su regla aplicado al otro modelo, y una diferencia que ningún predicado explica es un
 * error, no una entrada.
 */
import { compile } from './model.mjs';
import { receiverId } from './receivers.mjs';
import { EDGE_RULES, RULES, keyOf, whyAllowed } from './rules.mjs';

/**
 * `private-import` y `folder-private-import` son la misma pregunta («¿importa el interior de otro?»)
 * medida entre grupos o dentro de uno: nunca se dan las dos sobre el mismo import, y al cambiar de
 * modelo una se convierte en la otra. Que el archivo sea o no de prueba tampoco es de la instancia, sino del
 * modelo.
 */
const FAMILY = { [RULES.FOLDER_PRIVATE_IMPORT]: RULES.PRIVATE_IMPORT };

const ruleOf = (rule) => rule.replace(/:spec$/, '');
const familyOf = (rule) => FAMILY[ruleOf(rule)] ?? ruleOf(rule);

/** JSON con las claves en orden: dos modelos iguales se escriben igual. */
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

export const sameModel = (a, b) => canonical(a) === canonical(b);

/**
 * Identidad para emparejar: la de la instancia con la regla en su familia, más el número de
 * aparición si la misma identidad se repite en una medición.
 */
function matchIds(violations, regrouped) {
  const seen = new Map();
  return violations.map((v) => {
    const base =
      v.rule === RULES.MODULE_CYCLE && regrouped
        ? null // un ciclo entre grupos de otro modelo no es el mismo ciclo, aunque sus nombres coincidan
        : `${familyOf(v.rule)}|${v.file}|${v.line}|${v.spec}`;
    if (base == null) return null;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base}#${n}`;
  });
}

/**
 * Lo mismo para una tabla ajena: además de la arista, el modelo dice de quién es una tabla que ninguna entidad
 * declara y qué funciones reciben su nombre. Dentro de una de esas funciones el nombre lo da quien la llama.
 */
function whyNotTable(m, v, edge) {
  const allowed = whyAllowed(m, RULES.FOREIGN_TABLE_SQL, edge);
  if (allowed !== null) return allowed;
  if (v.receiver) return m.receivers.some((receiver) => receiverId(receiver) === v.receiver) ? null : 'undeclared-receiver';
  if (!v.table) return m.receivers.some(({ module }) => v.file === `${module}.ts`) ? 'declared-receiver' : null;
  return edge.toFolder ? null : 'unowned-table';
}

/**
 * Por qué `v` (una violación de la otra medición) no es una violación con `model`, o `null` si lo
 * es: entonces la diferencia no la explica el modelo.
 */
export function whyNot(model, v) {
  const m = compile(model);
  const rule = ruleOf(v.rule);
  if (rule === RULES.MODULE_CYCLE) return 'regrouped';
  // Un par se mide siempre; un ciclo más largo, si todas sus carpetas son del mismo grupo.
  if (rule === RULES.FOLDER_CYCLE) {
    const groups = new Set(v.edges.map((edge) => m.groupOf(edge.from)));
    return v.edges.length > 2 && groups.size > 1 ? 'other-group' : null;
  }
  if (rule === RULES.FORWARD_REF) return m.isTest(v.file) ? 'test-code' : m.groupOf(v.fromFolder) ? null : 'unmapped';
  const edge = { fromFolder: v.fromFolder, toFolder: v.toFolder, target: v.target, fromTest: m.isTest(v.file) };
  // Una tabla con entidad (`target`) es de la misma carpeta en los dos modelos; una de la lista, de la que diga cada uno.
  if (rule === RULES.FOREIGN_TABLE_SQL) return whyNotTable(m, v, v.target ? edge : { ...edge, toFolder: m.listedOwner(v.table) ?? null });
  if (rule !== RULES.PRIVATE_IMPORT && rule !== RULES.FOLDER_PRIVATE_IMPORT) return whyAllowed(m, rule, edge);
  const between = EDGE_RULES[RULES.PRIVATE_IMPORT](m, edge);
  const within = EDGE_RULES[RULES.FOLDER_PRIVATE_IMPORT](m, edge);
  if (between === null || within === null) return null;
  // Dentro de un grupo, el import solo se mide si una de las dos carpetas es `strict`.
  if (between === 'same-group') return within === 'not-strict' ? 'same-group' : within;
  return between;
}

const bump = (map, key, n = 1) => {
  map[key] = (map[key] ?? 0) + n;
};

const sortedEntries = (map) => Object.fromEntries(Object.entries(map).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

/**
 * @param {{ model: object, extractor: string, violations: object[] }} before
 * @param {{ model: object, extractor: string, violations: object[] }} after
 */
export function correspond(before, after) {
  const modelChanged = !sameModel(before.model, after.model);
  const extractorChanged = before.extractor !== after.extractor;
  if (modelChanged && extractorChanged) throw new Error('two-causes');
  if (!modelChanged && !extractorChanged) throw new Error('no-cause');
  const cause = modelChanged ? 'model' : 'extractor';
  const regrouped = !sameModel(before.model.groupOfFolder, after.model.groupOfFolder);

  const explain = (model, v) => {
    if (cause === 'extractor') return 'extraction';
    // Los contextos son los mismos: si un ciclo entre ellos cambia, no es por el modelo.
    return v.rule === RULES.MODULE_CYCLE && !regrouped ? null : whyNot(model, v);
  };

  const beforeIds = matchIds(before.violations, regrouped);
  const afterIds = matchIds(after.violations, regrouped);
  const afterById = new Map();
  after.violations.forEach((v, i) => afterIds[i] && afterById.set(afterIds[i], v));
  const matched = new Set();

  const byOldKey = {};
  const byNewKey = {};
  const newlyMeasured = [];
  const noLongerMeasured = [];
  const unexplained = [];
  const entry = (v, why) => ({ key: keyOf(v), file: v.file, line: v.line, spec: v.spec, why });
  let relabeled = 0;
  let unchanged = 0;

  before.violations.forEach((v, i) => {
    const old = (byOldKey[keyOf(v)] ??= { before: 0, to: {}, noLongerMeasured: {} });
    old.before += 1;
    const twin = beforeIds[i] && afterById.get(beforeIds[i]);
    if (twin) {
      matched.add(beforeIds[i]);
      bump(old.to, keyOf(twin));
      relabeled += 1;
      if (keyOf(twin) === keyOf(v)) unchanged += 1;
      return;
    }
    const why = explain(after.model, v);
    if (why === null) unexplained.push({ side: 'before', ...entry(v, null) });
    bump(old.noLongerMeasured, why ?? 'unexplained');
    noLongerMeasured.push(entry(v, why));
  });

  after.violations.forEach((v, i) => {
    const now = (byNewKey[keyOf(v)] ??= { now: 0, from: {}, newlyMeasured: {} });
    now.now += 1;
    if (afterIds[i] && matched.has(afterIds[i])) return;
    const why = explain(before.model, v);
    if (why === null) unexplained.push({ side: 'after', ...entry(v, null) });
    bump(now.newlyMeasured, why ?? 'unexplained');
    newlyMeasured.push(entry(v, why));
  });

  // Las procedencias de cada clave nueva, desde el lado viejo.
  for (const [oldKey, { to }] of Object.entries(byOldKey)) {
    for (const [newKey, n] of Object.entries(to)) bump(byNewKey[newKey].from, oldKey, n);
  }

  const sortKey = (e) => `${e.key}\u0000${e.file}\u0000${String(e.line).padStart(6, '0')}\u0000${e.spec}`;
  const order = (list) => list.sort((a, b) => (sortKey(a) < sortKey(b) ? -1 : sortKey(a) > sortKey(b) ? 1 : 0));
  const tidy = (map, fields) =>
    sortedEntries(Object.fromEntries(Object.entries(map).map(([k, v]) => [k, { ...v, ...Object.fromEntries(fields.map((f) => [f, sortedEntries(v[f])])) }])));

  return {
    cause,
    before: { extractor: before.extractor, grouping: before.model.grouping, total: before.violations.length },
    after: { extractor: after.extractor, grouping: after.model.grouping, total: after.violations.length },
    summary: { relabeled, unchanged, newlyMeasured: newlyMeasured.length, noLongerMeasured: noLongerMeasured.length },
    byNewKey: tidy(byNewKey, ['from', 'newlyMeasured']),
    byOldKey: tidy(byOldKey, ['to', 'noLongerMeasured']),
    newlyMeasured: order(newlyMeasured),
    noLongerMeasured: order(noLongerMeasured),
    unexplained: order(unexplained),
  };
}
