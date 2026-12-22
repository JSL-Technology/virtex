/**
 * El informe de `--report`, por contexto y por carpeta (ADR-0039 §6).
 *
 * Primero, cuántas violaciones salen de cada contexto y de cada carpeta y cuántas entran: el número con
 * el que un frente empieza y que lleva a cero. Después, cada regla por par de contextos y de carpetas,
 * con archivo y línea.
 */

/** Cuántas instancias se listan de cada par de carpetas. */
const LISTED = 12;

const byCount = ([a, x], [b, y]) => y - x || (a < b ? -1 : 1);

/** `[clave, elementos]` de mayor a menor, y a igualdad por nombre: el orden no depende de la máquina. */
function groupBy(items, keyOf) {
  const groups = new Map();
  for (const item of items) {
    const key = keyOf(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return [...groups].sort(([a, x], [b, y]) => byCount([a, x.length], [b, y.length]));
}

/**
 * @param {object[]} violations las de `analyze`
 * @param {Record<string, string>} groupOfFolder el mapa del modelo con el que se midieron
 * @returns {string[]}
 */
export function reportLines(violations, groupOfFolder) {
  return [...totals(violations, groupOfFolder), ...details(violations, groupOfFolder)];
}

/** Un ciclo es de dos contextos, no de una carpeta: solo está en el detalle. */
function totals(violations, groupOfFolder) {
  const contexts = new Map();
  const bump = (folder, side) => {
    if (!folder) return;
    const context = contexts.get(groupOfFolder[folder]) ?? { out: 0, in: 0, folders: new Map() };
    contexts.set(groupOfFolder[folder], context);
    const counts = context.folders.get(folder) ?? { out: 0, in: 0 };
    context.folders.set(folder, counts);
    context[side] += 1;
    counts[side] += 1;
  };
  for (const { fromFolder, toFolder } of violations) {
    bump(fromFolder, 'out');
    bump(toFolder, 'in');
  }
  const sorted = (map) => [...map].sort(([a, x], [b, y]) => byCount([a, x.out + x.in], [b, y.out + y.in]));
  const row = (indent, name, counts) =>
    `${`${indent}${name}`.padEnd(32)}${String(counts.out).padStart(6)}${String(counts.in).padStart(8)}`;
  const lines = ['', '═══ Por contexto y carpeta ═══', '', `${''.padEnd(32)}${'salen'.padStart(6)}${'entran'.padStart(8)}`];
  for (const [context, counts] of sorted(contexts)) {
    lines.push(row('  ', context, counts));
    for (const [folder, own] of sorted(counts.folders)) lines.push(row('    ', folder, own));
  }
  return lines;
}

function details(violations, groupOfFolder) {
  const contextPair = (v) =>
    v.fromFolder && v.toFolder ? `${groupOfFolder[v.fromFolder]} -> ${groupOfFolder[v.toFolder]}` : `${v.from} -> ${v.to}`;
  const folderPair = (v) => [v.fromFolder, v.toFolder].filter(Boolean).join(' -> ');
  const lines = [];
  for (const [rule, ofRule] of groupBy(violations, (v) => v.rule)) {
    lines.push('', `═══ ${rule} (${ofRule.length}) ═══`);
    for (const [contexts, ofContexts] of groupBy(ofRule, contextPair)) {
      lines.push('', `  ${contexts}  (${ofContexts.length})`);
      for (const [folders, items] of groupBy(ofContexts, folderPair)) {
        if (folders) lines.push(`    ${folders}  (${items.length})`);
        for (const v of items.slice(0, LISTED)) lines.push(`      ${v.file}:${v.line}  ${v.spec}`);
        if (items.length > LISTED) lines.push(`      … y ${items.length - LISTED} más`);
      }
    }
  }
  return lines;
}
