/**
 * Las violaciones, agrupadas: cuántas hay en cada contexto y cada carpeta, y cada regla por par (ADR-0039 §6). Lo
 * presentan el informe de la terminal (`report.mjs`) y el inventario (`inventory.mjs`).
 */
import { RULES } from './rules.mjs';

const byCount = ([a, x], [b, y]) => y - x || (a < b ? -1 : 1);

/** `[clave, elementos]` de mayor a menor, y a igualdad por nombre: el orden no depende de la máquina. */
export function groupBy(items, keyOf) {
  const groups = new Map();
  for (const item of items) {
    const key = keyOf(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return [...groups].sort(([a, x], [b, y]) => byCount([a, x.length], [b, y.length]));
}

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

/**
 * Cuántas violaciones salen de cada contexto y de cada carpeta, cuántas entran y cuántos ciclos pasan por ella: los
 * números con los que un frente empieza y que lleva a cero.
 *
 * @returns `[{ name, counts: { out, in, cycles }, folders: [{ name, counts }] }]`, de mayor a menor
 */
export function totalsOf(violations, groupOfFolder) {
  const contexts = new Map();
  const zero = () => ({ out: 0, in: 0, cycles: 0 });
  const ofContext = (context) => {
    if (!contexts.has(context)) contexts.set(context, { counts: zero(), folders: new Map() });
    return contexts.get(context);
  };
  const ofFolder = (folder) => {
    const { folders } = ofContext(groupOfFolder[folder]);
    if (!folders.has(folder)) folders.set(folder, { counts: zero() });
    return folders.get(folder);
  };
  for (const { column, ...nodes } of violations.flatMap((v) => countedIn(v, groupOfFolder))) {
    for (const folder of nodes.folders) ofFolder(folder).counts[column] += 1;
    for (const context of nodes.contexts) ofContext(context).counts[column] += 1;
  }
  const size = ({ counts }) => counts.out + counts.in + counts.cycles;
  const sorted = (map) => [...map].sort(([a, x], [b, y]) => byCount([a, size(x)], [b, size(y)])).map(([name, entry]) => ({ name, ...entry }));
  return sorted(contexts).map(({ folders, ...context }) => ({ ...context, folders: sorted(folders) }));
}

/** El par de contextos de una violación, como se escribe. De un ciclo, todos por los que pasa. */
function contextsOf(v, groupOfFolder) {
  if (v.edges) return nodesOf(v, groupOfFolder).contexts.sort().join(' <-> ');
  // Un extremo sin carpeta (la clase de un `forwardRef`, una tabla que no se puede leer) se llama por su nombre.
  return `${groupOfFolder[v.fromFolder] ?? v.from} -> ${groupOfFolder[v.toFolder] ?? v.to}`;
}

/** El par de carpetas. Cada ciclo es su propio grupo, así que no se recorta ninguno. */
const foldersOf = (v) => (v.edges ? v.spec : [v.fromFolder, v.toFolder].filter(Boolean).join(' -> '));

/**
 * Por par de contextos y de carpetas, de mayor a menor.
 *
 * @returns `[{ name, count, folders: [{ name, items }] }]`. El nombre de las carpetas está vacío si es el del par de
 *   contextos o si la violación no tiene ninguna.
 */
export const byPair = (violations, groupOfFolder) =>
  groupBy(violations, (v) => contextsOf(v, groupOfFolder)).map(([name, ofContexts]) => ({
    name,
    count: ofContexts.length,
    folders: groupBy(ofContexts, foldersOf).map(([folders, items]) => ({ name: folders === name ? '' : folders, items })),
  }));

/** Cada regla, y dentro sus pares: `[{ rule, count, pairs }]`, de mayor a menor. */
export const byRuleAndPair = (violations, groupOfFolder) =>
  groupBy(violations, (v) => v.rule).map(([rule, ofRule]) => ({ rule, count: ofRule.length, pairs: byPair(ofRule, groupOfFolder) }));
