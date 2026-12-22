/**
 * Los ciclos de un grafo dirigido, sin saber qué son sus nodos: contextos, carpetas o capas.
 *
 * Un grafo es un `Map` de cada nodo a sus destinos, y los destinos, cualquier cosa con `keys()` (un `Map` con
 * datos de cada arista o un `Set`). Todo sale en orden alfabético: dos mediciones del mismo árbol se escriben
 * igual en cualquier máquina.
 */

const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const targetsOf = (graph, node) => [...(graph.get(node)?.keys() ?? [])].sort(byName);

/** El grafo de una tabla `nodo → lista de destinos`, como las de la configuración. */
export const graphOfTable = (table) => new Map(Object.entries(table).map(([node, targets]) => [node, new Set(targets)]));

/** Los pares A ↔ B, cada uno una vez y con el menor delante. */
export function pairsOf(graph) {
  return [...graph.keys()]
    .sort(byName)
    .flatMap((a) => targetsOf(graph, a).filter((b) => a < b && graph.get(b)?.has(a)).map((b) => [a, b]));
}

/**
 * Los ciclos elementales de tres o más nodos: los que no pasan dos veces por el mismo. Cada uno sale una vez,
 * como su recorrido desde el nodo menor: `['a', 'b', 'c']` es a → b → c → a.
 *
 * Solo se alarga un camino si todavía puede volver al principio, así que el tiempo depende de cuántos ciclos
 * hay y no de cuántos caminos.
 */
export function longCyclesOf(graph) {
  const cycles = [];
  for (const start of [...graph.keys()].sort(byName)) {
    // Los nodos menores ya se recorrieron: sus ciclos salieron al empezar por ellos.
    const open = (node, path) => node > start && !path.includes(node);
    const returns = (node, path) => {
      const seen = new Set([node]);
      for (const at of seen) {
        if (graph.get(at)?.has(start)) return true;
        for (const next of targetsOf(graph, at)) if (open(next, path)) seen.add(next);
      }
      return false;
    };
    const walk = (path) => {
      for (const next of targetsOf(graph, path.at(-1))) {
        if (next === start && path.length > 2) cycles.push(path);
        else if (open(next, path) && returns(next, path)) walk([...path, next]);
      }
    };
    walk([start]);
  }
  return cycles;
}

/**
 * Un ciclo por cada arista que cierra uno, con el nodo repetido al final: `['a', 'b', 'a']`. Vacío si el grafo
 * no tiene ninguno. Es para grafos que no deben tenerlos: dice dónde está el error sin enumerar todas las
 * formas de dar la vuelta.
 */
export function closingCyclesOf(graph) {
  const cycles = [];
  const done = new Set();
  const path = [];
  const visit = (node) => {
    const at = path.indexOf(node);
    if (at >= 0) cycles.push([...path.slice(at), node]);
    if (at >= 0 || done.has(node)) return;
    path.push(node);
    for (const next of graph.get(node)?.keys() ?? []) visit(next);
    path.pop();
    done.add(node);
  };
  for (const node of graph.keys()) visit(node);
  return cycles;
}
