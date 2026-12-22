/**
 * El informe de `--report`, por contexto y por carpeta (ADR-0039 §6).
 *
 * Primero, cuántas violaciones salen de cada contexto y de cada carpeta, cuántas entran y cuántos ciclos
 * pasan por ella: los números con los que un frente empieza y que lleva a cero. Después, cada regla por par de
 * contextos y de carpetas, con archivo y línea.
 */
import { RULES } from './rules.mjs';

/** Cuántas instancias se listan de cada par de carpetas. */
const LISTED = 12;

const byCount = ([a, x], [b, y]) => y - x || (a < b ? -1 : 1);

/**
 * Dónde está una violación, en líneas. De un ciclo, cada uno de sus tramos: cuántos imports lo forman y cuál es
 * el primero. El tramo con menos imports suele ser por donde se corta.
 */
export function locate(v) {
  if (!v.edges) return [`${v.file}:${v.line}  ${v.spec}`];
  return v.edges.map(({ from, to, imports, file, line }) => {
    const count = imports === 1 ? 'un import, en' : `${imports} imports, el primero en`;
    return `${from} → ${to}: ${count} ${file}:${line}`;
  });
}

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

/**
 * Por dónde pasa un ciclo: sus carpetas, si es de carpetas, y sus contextos, cada uno una vez. La regla dice de
 * qué es, y no el nombre: `control-plane` es a la vez una carpeta y un contexto.
 */
function nodesOf(cycle, groupOfFolder) {
  const nodes = cycle.edges.map(({ from }) => from);
  if (cycle.rule !== RULES.FOLDER_CYCLE) return { folders: [], contexts: nodes };
  return { folders: nodes, contexts: [...new Set(nodes.map((folder) => groupOfFolder[folder]))] };
}

/** En qué suma una violación: la columna, y las carpetas y los contextos que la llevan. */
function countedIn(v, groupOfFolder) {
  if (v.edges) return [{ column: 'cycles', ...nodesOf(v, groupOfFolder) }];
  const at = (column, folder) => (folder ? [{ column, folders: [folder], contexts: [groupOfFolder[folder]] }] : []);
  return [...at('out', v.fromFolder), ...at('in', v.toFolder)];
}

function totals(violations, groupOfFolder) {
  const contexts = new Map();
  const zero = () => ({ out: 0, in: 0, cycles: 0 });
  const ofContext = (context) => {
    if (!contexts.has(context)) contexts.set(context, { ...zero(), folders: new Map() });
    return contexts.get(context);
  };
  const ofFolder = (folder) => {
    const { folders } = ofContext(groupOfFolder[folder]);
    if (!folders.has(folder)) folders.set(folder, zero());
    return folders.get(folder);
  };
  for (const { column, ...nodes } of violations.flatMap((v) => countedIn(v, groupOfFolder))) {
    for (const folder of nodes.folders) ofFolder(folder)[column] += 1;
    for (const context of nodes.contexts) ofContext(context)[column] += 1;
  }
  const size = (counts) => counts.out + counts.in + counts.cycles;
  const sorted = (map) => [...map].sort(([a, x], [b, y]) => byCount([a, size(x)], [b, size(y)]));
  const line = (name, ...columns) => name.padEnd(32) + columns.map((column, i) => String(column).padStart(i ? 8 : 6)).join('');
  const row = (indent, name, counts) => line(`${indent}${name}`, counts.out, counts.in, counts.cycles);
  const lines = ['', '═══ Por contexto y carpeta ═══', '', line('', 'salen', 'entran', 'ciclos')];
  for (const [context, counts] of sorted(contexts)) {
    lines.push(row('  ', context, counts));
    for (const [folder, own] of sorted(counts.folders)) lines.push(row('    ', folder, own));
  }
  return lines;
}

function details(violations, groupOfFolder) {
  const contextsOf = (v) => {
    if (v.edges) return nodesOf(v, groupOfFolder).contexts.sort().join(' <-> ');
    // Un extremo sin carpeta (la clase de un `forwardRef`, una tabla que no se puede leer) se llama por su nombre.
    return `${groupOfFolder[v.fromFolder] ?? v.from} -> ${groupOfFolder[v.toFolder] ?? v.to}`;
  };
  // Cada ciclo es su propio grupo, así que se listan todos.
  const foldersOf = (v) => (v.edges ? v.spec : [v.fromFolder, v.toFolder].filter(Boolean).join(' -> '));
  const lines = [];
  for (const [rule, ofRule] of groupBy(violations, (v) => v.rule)) {
    lines.push('', `═══ ${rule} (${ofRule.length}) ═══`);
    for (const [contexts, ofContexts] of groupBy(ofRule, contextsOf)) {
      lines.push('', `  ${contexts}  (${ofContexts.length})`);
      for (const [folders, items] of groupBy(ofContexts, foldersOf)) {
        if (folders && folders !== contexts) lines.push(`    ${folders}  (${items.length})`);
        for (const v of items.slice(0, LISTED)) for (const where of locate(v)) lines.push(`      ${where}`);
        if (items.length > LISTED) lines.push(`      … y ${items.length - LISTED} más`);
      }
    }
  }
  return lines;
}
