/**
 * Las reglas de frontera: los hechos del árbol (`extract.mjs`) interpretados con un modelo
 * (`model.mjs`).
 *
 * Cada regla sobre una arista (de una carpeta a otra) es un predicado que devuelve `null` si la arista
 * la viola, o el motivo por el que no la viola (`same-group`, `allowed`, `public-surface`…). El
 * analizador emite las violaciones; el mismo predicado, aplicado con otro modelo, explica por qué una
 * instancia aparece o desaparece al cambiar de modelo.
 */
import { longCyclesOf, pairsOf } from './graph.mjs';
import { compile } from './model.mjs';
import { shortName, tableOwners } from './owners.mjs';
import { folderOf } from './source.mjs';

/**
 * Familias de reglas. El nombre es la clave del baseline, así que cambiarlo invalida el baseline a
 * propósito.
 */
export const RULES = {
  /** Una arista de import hacia un grupo que el DAG del modelo no permite. */
  FORBIDDEN_DEPENDENCY: 'forbidden-dependency',
  /** A ↔ B: ninguno se extrae sin el otro. */
  MODULE_CYCLE: 'module-cycle',
  /** Import del interior de otro grupo: ni pieza de construcción ni superficie publicada. */
  PRIVATE_IMPORT: 'private-import',
  /** `TypeOrmModule.forFeature([X])` donde `X` pertenece a otro grupo: escribir la tabla ajena. */
  FOREIGN_ENTITY_REGISTRATION: 'foreign-entity-registration',
  /** Entregar la transacción (`EntityManager`/`QueryRunner`) a código de otro grupo, sea clase o función. */
  CROSS_MODULE_TRANSACTION: 'cross-module-transaction',
  /** `forwardRef` en un `@Module`: un ciclo que el equipo ya reconoció. */
  FORWARD_REF: 'forward-ref',
  /**
   * Import del interior de una carpeta `strict` desde otra carpeta del mismo grupo, o del interior
   * de otra carpeta desde una `strict`. Entre grupos distintos ya lo cuenta `private-import`. El par
   * es de carpetas.
   */
  FOLDER_PRIVATE_IMPORT: 'folder-private-import',
  /** Import, por cualquier ruta, desde una carpeta que `folderBoundaries[x].notImportedBy` excluye. */
  FOLDER_FORBIDDEN_DEPENDENCY: 'folder-forbidden-dependency',
  /**
   * Un ciclo entre carpetas: todo par A ↔ B y, dentro de un grupo, todo ciclo de tres o más (ADR-0045 §1).
   * Entre grupos no hace falta: el DAG no tiene ciclos, así que uno que los cruce contiene una arista que
   * `forbidden-dependency` ya cuenta.
   */
  FOLDER_CYCLE: 'folder-cycle',
  /** Una carpeta de la plataforma que importa otra que su capa no permite (ADR-0045 §2). */
  PLATFORM_LAYER: 'platform-layer',
  /**
   * Leer o escribir por su nombre una tabla de otra carpeta (ADR-0045 §3). Es una dependencia que ningún import
   * dice: el dueño cambia una columna, todo compila y la consulta falla en ejecución. El par es de carpetas.
   */
  FOREIGN_TABLE_SQL: 'foreign-table-sql',
};

/** El destino de una tabla cuyo nombre no dice el archivo. */
const UNREADABLE_TABLE = '(tabla interpolada)';
/** El origen de un archivo que no está en ninguna carpeta. */
const ROOT = '(raíz)';

/** La clave del baseline: `regla|origen|destino`. El par es la granularidad: mueve una y se ve. */
export const keyOf = (v) => `${v.rule}|${v.from}|${v.to}`;

/** Por qué una arista no cruza de un grupo a otro, o `null` si lo hace. */
function staysInside(m, edge) {
  const from = m.groupOf(edge.fromFolder);
  const to = m.groupOf(edge.toFolder);
  if (!from || !to) return 'unmapped';
  return from === to ? 'same-group' : null;
}

/** Por qué el destino de una arista se puede importar, o `null` si es interior de su carpeta. */
export function isPublished(m, edge) {
  if (m.isBuildingBlock(edge.toFolder, edge.target)) return 'building-block';
  if (m.isPublic(edge.target)) return 'public-surface';
  return edge.fromTest && m.isPublicToTests(edge.target) ? 'testing-surface' : null;
}

/**
 * Las reglas sobre una arista.
 *
 * Entregar la transacción a una pieza de construcción no la comparte: corre en la base de quien la usa.
 * `contracts` es una de ellas. Lo que declara un contrato lo mide `entity-manager-in-contract` (ADR-0033).
 *
 * `edge` es `{ fromFolder, toFolder, target, fromTest }`.
 */
export const EDGE_RULES = {
  [RULES.FOLDER_FORBIDDEN_DEPENDENCY]: (m, edge) => {
    if (!m.groupOf(edge.fromFolder) || !m.groupOf(edge.toFolder)) return 'unmapped';
    if (edge.toFolder === edge.fromFolder) return 'same-folder';
    return m.boundary(edge.toFolder)?.notImportedBy?.includes(edge.fromFolder) ? null : 'not-excluded';
  },
  [RULES.FOLDER_PRIVATE_IMPORT]: (m, edge) => {
    const inside = staysInside(m, edge);
    if (inside === 'unmapped') return inside;
    if (edge.toFolder === edge.fromFolder) return 'same-folder';
    if (!m.boundary(edge.toFolder)?.strict && !m.boundary(edge.fromFolder)?.strict) return 'not-strict';
    return inside === 'same-group' ? isPublished(m, edge) : 'other-group';
  },
  [RULES.FORBIDDEN_DEPENDENCY]: (m, edge) =>
    staysInside(m, edge) ?? (m.allows(m.groupOf(edge.fromFolder), m.groupOf(edge.toFolder)) ? 'allowed' : null),
  [RULES.PRIVATE_IMPORT]: (m, edge) => staysInside(m, edge) ?? isPublished(m, edge),
  [RULES.FOREIGN_ENTITY_REGISTRATION]: staysInside,
  [RULES.CROSS_MODULE_TRANSACTION]: (m, edge) =>
    staysInside(m, edge) ?? (m.isBuildingBlock(edge.toFolder, edge.target) ? 'building-block' : null),
  [RULES.PLATFORM_LAYER]: (m, edge) => {
    const allowed = m.layerOf(edge.fromFolder);
    if (!allowed || !m.layerOf(edge.toFolder)) return 'outside-platform';
    if (edge.toFolder === edge.fromFolder) return 'same-folder';
    return allowed.includes(edge.toFolder) ? 'allowed' : null;
  },
  [RULES.FOREIGN_TABLE_SQL]: (m, edge) => {
    if (edge.fromFolder === m.schemaFolder) return 'schema-folder';
    // Una tabla ilegible no tiene carpeta, y un archivo de la raíz tampoco: no por eso son la misma.
    return edge.toFolder !== null && edge.toFolder === edge.fromFolder ? 'same-folder' : null;
  },
};

/** Las que se aplican a cada import. Son las únicas que cuentan las pruebas, en su clave `:spec`. */
const ON_IMPORTS = [
  RULES.FOLDER_FORBIDDEN_DEPENDENCY,
  RULES.FOLDER_PRIVATE_IMPORT,
  RULES.FORBIDDEN_DEPENDENCY,
  RULES.PRIVATE_IMPORT,
  RULES.PLATFORM_LAYER,
];

/** Por qué una arista no viola una regla, o `null` si la viola. Una prueba solo cuenta en las reglas de import. */
export const whyAllowed = (m, rule, edge) => (edge.fromTest && !ON_IMPORTS.includes(rule) ? 'test-code' : EDGE_RULES[rule](m, edge));

/** Las reglas de carpeta usan el par de carpetas; las de grupo, el par de grupos. */
const FOLDER_PAIR = new Set([RULES.FOLDER_FORBIDDEN_DEPENDENCY, RULES.FOLDER_PRIVATE_IMPORT, RULES.FOREIGN_TABLE_SQL, RULES.PLATFORM_LAYER]);

/** Identidad de una instancia: no depende del modelo, así que sirve para comparar dos modelos. */
const instanceId = (rule, file, line, spec) => `${rule}|${file}|${line}|${spec}`;

/**
 * Los imports de producción como grafo entre los nodos que da `nodeOf(carpeta)`. Cada arista lleva cuántos
 * imports la forman y dónde está el primero. Una prueba no se despliega, así que no puede impedir que dos
 * nodos se separen: sus imports no forman ciclos.
 */
export function importGraph(facts, m, nodeOf) {
  const graph = new Map();
  for (const { file, line, target } of facts.imports) {
    if (target == null || m.isTest(file)) continue;
    const from = nodeOf(folderOf(file, facts.folders));
    const to = nodeOf(folderOf(target, facts.folders));
    if (!from || !to || from === to) continue;
    if (!graph.has(from)) graph.set(from, new Map());
    const edges = graph.get(from);
    if (!edges.has(to)) edges.set(to, { imports: 0, file, line });
    edges.get(to).imports += 1;
  }
  return graph;
}

/** El mismo grafo, solo con las aristas entre nodos del mismo grupo. */
const insideGroups = (graph, groupOf) =>
  new Map([...graph].map(([from, edges]) => [from, new Map([...edges].filter(([to]) => groupOf(to) === groupOf(from)))]));

/** La arista que va de `file` a `target`, o `null` si el destino está fuera de la aplicación. */
export const edgeOf = (facts, m, file, target) =>
  target == null
    ? null
    : { fromFolder: folderOf(file, facts.folders), toFolder: folderOf(target, facts.folders), target, fromTest: m.isTest(file) };

/**
 * Todas las violaciones del árbol con un modelo. Cada una lleva:
 *
 * - `id`, su identidad: regla, archivo, línea y especificador;
 * - `rule`, con el sufijo `:spec` cuando aplica, y `from`/`to`, el par de la clave del baseline;
 * - `fromFolder`, `toFolder` y `target`, la arista tal como está en el árbol, sea cual sea el grupo
 *   (`null` donde no la hay, como en un ciclo o en la clase de un `forwardRef`);
 * - `file`, `line` y `spec`;
 * - `table` y `receiver`, solo en el SQL ajeno: la tabla (`null` si no se puede leer) y quién recibe su nombre;
 * - `edges`, solo en un ciclo: cada tramo, con cuántos imports lo forman y dónde está el primero. Un ciclo se
 *   rompe por el tramo que se pueda quitar, y eso no lo dice su nombre.
 */
export function analyze(facts, model) {
  const m = compile(model);
  const violations = [];
  const push = (rule, { from, to, fromFolder = null, toFolder = null, target = null, file, line, spec, ...more }) =>
    violations.push({ id: instanceId(rule, file, line, spec), rule, from, to, fromFolder, toFolder, target, file, line, spec, ...more });

  const edgeTo = (file, target) => edgeOf(facts, m, file, target);
  /** Emite `rule` si la arista la viola. */
  const check = (rule, edge, at) => {
    if (!edge || whyAllowed(m, rule, edge) !== null) return;
    const { fromFolder, toFolder, target } = edge;
    const pair = FOLDER_PAIR.has(rule)
      ? { from: fromFolder ?? ROOT, to: toFolder ?? UNREADABLE_TABLE }
      : { from: m.groupOf(fromFolder), to: m.groupOf(toFolder) };
    push(edge.fromTest ? `${rule}:spec` : rule, { ...pair, fromFolder, toFolder, target, ...at });
  };

  // ── Imports: reglas de carpeta y de grupo ─────────────────────────────────────────────────────
  for (const { file, line, specifier: spec, target } of facts.imports) {
    const edge = edgeTo(file, target);
    for (const rule of ON_IMPORTS) check(rule, edge, { file, line, spec });
  }

  // ── Ciclos entre grupos y entre carpetas ──────────────────────────────────────────────────────
  /** Un ciclo no está en un archivo: su identidad es su recorrido. */
  const pushCycle = (rule, graph, path) => {
    const [from, ...rest] = path;
    const spec = path.length === 2 ? path.join(' <-> ') : [...path, from].join(' → ');
    const edges = path.map((node, i) => {
      const to = path[(i + 1) % path.length];
      return { from: node, to, ...graph.get(node).get(to) };
    });
    push(rule, { from, to: rest.join(' → '), file: '(grafo)', line: 0, spec, edges });
  };
  const groups = importGraph(facts, m, m.groupOf);
  for (const path of pairsOf(groups)) pushCycle(RULES.MODULE_CYCLE, groups, path);
  const folders = importGraph(facts, m, (folder) => (m.groupOf(folder) ? folder : null));
  const folderCycles = [...pairsOf(folders), ...longCyclesOf(insideGroups(folders, m.groupOf))];
  for (const path of folderCycles) pushCycle(RULES.FOLDER_CYCLE, folders, path);

  // ── Entidades ajenas registradas ──────────────────────────────────────────────────────────────
  for (const { file, line, className, entityFile } of facts.registrations) {
    if (entityFile == null) continue;
    const edge = edgeTo(file, entityFile);
    check(RULES.FOREIGN_ENTITY_REGISTRATION, edge, { file, line, spec: `${className} (${edge.toFolder})` });
  }

  // ── Transacción compartida entre grupos ───────────────────────────────────────────────────────
  for (const { file, line, receiver, argument, target } of facts.handoffs) {
    check(RULES.CROSS_MODULE_TRANSACTION, edgeTo(file, target), { file, line, spec: `${receiver}(…, ${argument})` });
  }

  // ── Tablas ajenas nombradas en una consulta ───────────────────────────────────────────────────
  const owners = tableOwners(facts, m.tablesWithoutEntity);
  for (const { file, line, action, table, expression, receiver } of facts.tableNames) {
    const owner = owners.get(table);
    if (table && !owner) continue; // una CTE, una vista del sistema: `verify:table-owners` dice que no falta ninguna
    const edge = { fromFolder: folderOf(file, facts.folders), toFolder: owner?.folder ?? null, target: owner?.file ?? null, fromTest: m.isTest(file) };
    const spec = `${table ? shortName(table) : expression} (${action})`;
    check(RULES.FOREIGN_TABLE_SQL, edge, { file, line, spec, table, ...(receiver ? { receiver } : {}) });
  }

  // ── forwardRef en módulos ─────────────────────────────────────────────────────────────────────
  for (const { file, line, target: className } of facts.forwardRefs) {
    if (m.isTest(file)) continue;
    const fromFolder = folderOf(file, facts.folders);
    const from = m.groupOf(fromFolder);
    if (from) push(RULES.FORWARD_REF, { from, to: className, fromFolder, file, line, spec: className });
  }

  return violations;
}
