/**
 * Las reglas de frontera: los hechos del árbol (`extract.mjs`) interpretados con un modelo
 * (`model.mjs`).
 *
 * Cada regla sobre una arista (de una carpeta a otra) es un predicado que devuelve `null` si la arista
 * la viola, o el motivo por el que no la viola (`same-group`, `allowed`, `public-surface`…). El
 * analizador emite las violaciones; el mismo predicado, aplicado con otro modelo, explica por qué una
 * instancia aparece o desaparece al cambiar de modelo.
 */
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
  /** Pasar un `EntityManager`/`QueryRunner` a un servicio de otro grupo: transacción compartida. */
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
};

export const isSpecFile = (file) => file.endsWith('.spec.ts');

/** La clave del baseline: `regla|origen|destino`. El par es la granularidad: mueve una y se ve. */
export const keyOf = (v) => `${v.rule}|${v.from}|${v.to}`;

/** Una entrada propia del mapa, nunca una propiedad heredada (`constructor`, `toString`…). */
const own = (map, key) => (key != null && Object.hasOwn(map, key) ? map[key] : undefined);

/** Un modelo con sus expresiones compiladas, una sola vez por medición. */
export function compile(model) {
  const publicSurface = model.publicSurface.map((source) => new RegExp(source));
  const testingSurface = model.testingSurface.map((source) => new RegExp(source));
  const blocks = new Set(model.buildingBlocks.folders);
  const isInside = (path, target) => target === path || target.startsWith(`${path}/`);
  return {
    groupOf: (folder) => own(model.groupOfFolder, folder),
    allows: (from, to) => (own(model.dependencies, from) ?? []).includes(to),
    boundary: (folder) => own(model.folderBoundaries, folder),
    isBuildingBlock: (folder, target) => blocks.has(folder) && !model.buildingBlocks.except.some((path) => isInside(path, target)),
    isPublic: (target) => publicSurface.some((re) => re.test(target)),
    isPublicToTests: (target) => testingSurface.some((re) => re.test(target)),
  };
}

/** Por qué una arista no cruza de un grupo a otro, o `null` si lo hace. */
function staysInside(m, edge) {
  const from = m.groupOf(edge.fromFolder);
  const to = m.groupOf(edge.toFolder);
  if (!from || !to) return 'unmapped';
  return from === to ? 'same-group' : null;
}

/** Por qué el destino de una arista se puede importar, o `null` si es interior de su carpeta. */
function isPublished(m, edge) {
  if (m.isBuildingBlock(edge.toFolder, edge.target)) return 'building-block';
  if (m.isPublic(edge.target)) return 'public-surface';
  return edge.fromSpec && m.isPublicToTests(edge.target) ? 'testing-surface' : null;
}

/**
 * Las reglas sobre una arista. `edge` es `{ fromFolder, toFolder, target, fromSpec }`: ningún campo
 * depende del modelo.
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
  [RULES.CROSS_MODULE_TRANSACTION]: staysInside,
};

/** Las que se aplican a cada import. Cuentan las pruebas en su clave `:spec`; las demás, solo producción. */
const ON_IMPORTS = [
  RULES.FOLDER_FORBIDDEN_DEPENDENCY,
  RULES.FOLDER_PRIVATE_IMPORT,
  RULES.FORBIDDEN_DEPENDENCY,
  RULES.PRIVATE_IMPORT,
];

/** Las reglas de carpeta usan el par de carpetas; las de grupo, el par de grupos. */
const FOLDER_PAIR = new Set([RULES.FOLDER_FORBIDDEN_DEPENDENCY, RULES.FOLDER_PRIVATE_IMPORT]);

/** Identidad de una instancia: no depende del modelo, así que sirve para comparar dos modelos. */
const instanceId = (rule, file, line, spec) => `${rule}|${file}|${line}|${spec}`;

/**
 * Todas las violaciones del árbol con un modelo. Cada una lleva:
 *
 * - `id`, su identidad: regla, archivo, línea y especificador;
 * - `rule`, con el sufijo `:spec` cuando aplica, y `from`/`to`, el par de la clave del baseline;
 * - `fromFolder`, `toFolder` y `target`, la arista tal como está en el árbol, sea cual sea el grupo
 *   (`null` donde no la hay, como en un ciclo o en la clase de un `forwardRef`);
 * - `file`, `line` y `spec`.
 */
export function analyze(facts, model) {
  const m = compile(model);
  const violations = [];
  const push = (rule, { from, to, fromFolder = null, toFolder = null, target = null, file, line, spec }) =>
    violations.push({ id: instanceId(rule, file, line, spec), rule, from, to, fromFolder, toFolder, target, file, line, spec });

  /** Una arista desde `file` hasta `target`, o `null` si el destino está fuera de la aplicación. */
  const edgeTo = (file, target) =>
    target == null
      ? null
      : { fromFolder: folderOf(file, facts.folders), toFolder: folderOf(target, facts.folders), target, fromSpec: isSpecFile(file) };
  /** Emite `rule` si la arista la viola. */
  const check = (rule, edge, at) => {
    if (!edge || EDGE_RULES[rule](m, edge) !== null) return;
    const { fromFolder, toFolder, target } = edge;
    const pair = FOLDER_PAIR.has(rule)
      ? { from: fromFolder, to: toFolder }
      : { from: m.groupOf(fromFolder), to: m.groupOf(toFolder) };
    push(edge.fromSpec ? `${rule}:spec` : rule, { ...pair, fromFolder, toFolder, target, ...at });
  };

  // ── Imports: reglas de carpeta y de grupo ─────────────────────────────────────────────────────
  for (const { file, line, specifier: spec, target } of facts.imports) {
    const edge = edgeTo(file, target);
    for (const rule of ON_IMPORTS) check(rule, edge, { file, line, spec });
  }

  // ── Ciclos de dos nodos entre grupos, solo con aristas de producción ──────────────────────────
  // Una prueba no se despliega, así que no puede impedir que un grupo se extraiga.
  const edges = new Set();
  for (const { file, target } of facts.imports) {
    const edge = isSpecFile(file) ? null : edgeTo(file, target);
    if (edge && staysInside(m, edge) === null) edges.add(`${m.groupOf(edge.fromFolder)}>${m.groupOf(edge.toFolder)}`);
  }
  const cycles = new Set();
  for (const e of edges) {
    const [a, b] = e.split('>');
    if (edges.has(`${b}>${a}`)) cycles.add([a, b].sort().join(' <-> '));
  }
  for (const cycle of [...cycles].sort()) {
    const [a, b] = cycle.split(' <-> ');
    push(RULES.MODULE_CYCLE, { from: a, to: b, file: '(grafo)', line: 0, spec: cycle });
  }

  // ── Entidades ajenas registradas ──────────────────────────────────────────────────────────────
  /** Clase de entidad → archivo que la declara. */
  const entityFile = new Map(facts.entities.map(({ className, file }) => [className, file]));
  for (const { file, line, className } of facts.registrations) {
    if (isSpecFile(file) || !entityFile.has(className)) continue;
    const edge = edgeTo(file, entityFile.get(className));
    check(RULES.FOREIGN_ENTITY_REGISTRATION, edge, { file, line, spec: `${className} (${edge.toFolder})` });
  }

  // ── Transacción compartida entre grupos ───────────────────────────────────────────────────────
  const injected = new Map();
  for (const { file, line, property, method, argument } of facts.handoffs) {
    if (isSpecFile(file)) continue;
    if (!injected.has(file)) injected.set(file, injectedServices(m, facts, file));
    const edge = edgeTo(file, injected.get(file).get(property) ?? null);
    check(RULES.CROSS_MODULE_TRANSACTION, edge, { file, line, spec: `${property}.${method}(…, ${argument})` });
  }

  // ── forwardRef en módulos ─────────────────────────────────────────────────────────────────────
  for (const { file, line, target: className } of facts.forwardRefs) {
    const fromFolder = folderOf(file, facts.folders);
    const from = m.groupOf(fromFolder);
    if (from) push(RULES.FORWARD_REF, { from, to: className, fromFolder, file, line, spec: className });
  }

  return violations;
}

/**
 * Propiedad inyectada → archivo que declara el tipo del servicio, leído del tipo de la propiedad y del
 * import de ese tipo.
 *
 * Un registro declarado en `contracts/` es la costura sancionada: la transacción cruza un contrato
 * explícito y tipado cuya implementación registra el grupo dueño. Es la forma legítima y acotada de
 * una transacción compartida (por ejemplo, comprobar el periodo contable dentro de la transacción del
 * ajuste de inventario, para que un cierre no se cuele entre medias). Lo que esta regla caza es un
 * grupo que alcanza el servicio de OTRO grupo con su manager.
 */
function injectedServices(m, facts, file) {
  const byProperty = new Map();
  for (const { property, target } of facts.injections.get(file) ?? []) {
    if (target == null || target.startsWith('contracts/')) continue;
    if (m.groupOf(folderOf(target, facts.folders))) byProperty.set(property, target);
  }
  return byProperty;
}
