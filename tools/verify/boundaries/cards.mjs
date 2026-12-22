/**
 * La ficha de cada carpeta: cuánto pesa, con quién está acoplada y qué violaciones tiene (guía 16 §11). Solo cuenta
 * producción.
 */
import { LIMIT, linesOf } from '../file-size/measure.mjs';
import { groupBy, totalsOf } from './grouping.mjs';
import { compile } from './model.mjs';
import { RULES, edgeOf, importGraph, isPublished } from './rules.mjs';
import { folderOf } from './source.mjs';

/** No cuentan en el tamaño: son historia, y no dicen cuánto código mantiene hoy la carpeta. */
const MIGRATIONS = /(^|\/)migrations\//;

/** Los imports de producción que entran en el interior de otra carpeta, sea cual sea su contexto. */
function internalImports(facts, m) {
  return facts.imports
    .map(({ file, target }) => edgeOf(facts, m, file, target))
    .filter((edge) => edge && !edge.fromTest && edge.fromFolder && edge.toFolder && edge.fromFolder !== edge.toFolder)
    .filter((edge) => isPublished(m, edge) === null);
}

/**
 * @param measured `{ sources, facts, model }`, lo que devuelve `readTree`, y `violations`, las de `analyze`
 * @returns una ficha por carpeta, por nombre:
 *   - `folder`, `context`, `files`, `lines` y `oversized`, los `{ file, lines }` que pasan del límite;
 *   - `dependsOn` y `dependents`, los nombres de las carpetas que importa y de las que la importan;
 *   - `internals`, `[carpeta, cuántos]`: los imports del interior de otra;
 *   - `counts`, las violaciones que salen, las que entran y los ciclos;
 *   - `pairedWith`, las carpetas con las que forma un ciclo de dos, y `longCycles`, en cuántos más largos está.
 */
export function cardsOf({ sources, facts, model, violations }) {
  const m = compile(model);
  const graph = importGraph(facts, m, (folder) => folder);
  const internals = internalImports(facts, m);
  const counts = new Map(totalsOf(violations, model.groupOfFolder).flatMap((context) => context.folders.map((folder) => [folder.name, folder.counts])));
  const cycles = violations.filter((v) => v.rule === RULES.FOLDER_CYCLE).map((v) => v.edges.map(({ from }) => from));
  const sizes = [...sources]
    .filter(([file]) => !m.isTest(file) && !MIGRATIONS.test(file))
    .map(([file, text]) => ({ file, folder: folderOf(file, facts.folders), lines: linesOf(text) }));

  return [...facts.folders].sort().map((folder) => {
    const own = sizes.filter((size) => size.folder === folder);
    const through = cycles.filter((path) => path.includes(folder));
    return {
      folder,
      context: m.groupOf(folder),
      files: own.length,
      lines: own.reduce((total, { lines }) => total + lines, 0),
      oversized: own.filter(({ lines }) => lines > LIMIT).map(({ file, lines }) => ({ file, lines })),
      dependsOn: [...(graph.get(folder)?.keys() ?? [])].sort(),
      dependents: [...graph].filter(([, targets]) => targets.has(folder)).map(([from]) => from).sort(),
      internals: groupBy(internals.filter((edge) => edge.fromFolder === folder), (edge) => edge.toFolder).map(([to, edges]) => [to, edges.length]),
      counts: counts.get(folder) ?? { out: 0, in: 0, cycles: 0 },
      pairedWith: through.filter((path) => path.length === 2).map((path) => path.find((node) => node !== folder)),
      longCycles: through.filter((path) => path.length > 2).length,
    };
  });
}
