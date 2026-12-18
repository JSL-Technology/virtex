/**
 * Las reglas de frontera: los hechos del árbol (`extract.mjs`) interpretados con un modelo
 * (`model.mjs`).
 *
 * Cada regla sobre un import es un predicado que devuelve `null` si el import la viola, o el motivo
 * por el que no la viola (`same-group`, `allowed`, `public-surface`…). El analizador emite las
 * violaciones; el mismo predicado, aplicado con otro modelo, explica por qué una instancia aparece o
 * desaparece al cambiar de modelo.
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
  /** Import de una ruta interna de otro grupo (no `publicSurface` ni `pathPublicFolders`). */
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
  const surface = model.publicSurface.map((source) => new RegExp(source));
  const pathPublic = new Set(model.pathPublicFolders);
  return {
    model,
    groupOf: (folder) => own(model.groupOfFolder, folder),
    allows: (from, to) => (own(model.dependencies, from) ?? []).includes(to),
    isPublic: (target) => surface.some((re) => re.test(target)),
    isPathPublic: (folder) => pathPublic.has(folder),
    boundary: (folder) => own(model.folderBoundaries, folder),
  };
}

/**
 * Las reglas sobre un import. `edge` es `{ fromFolder, toFolder, target }`: ningún campo depende del
 * modelo.
 */
export const IMPORT_RULES = {
  [RULES.FOLDER_FORBIDDEN_DEPENDENCY]: (m, edge) => {
    if (!m.groupOf(edge.fromFolder) || !m.groupOf(edge.toFolder)) return 'unmapped';
    if (edge.toFolder === edge.fromFolder) return 'same-folder';
    return m.boundary(edge.toFolder)?.notImportedBy?.includes(edge.fromFolder) ? null : 'not-excluded';
  },
  [RULES.FOLDER_PRIVATE_IMPORT]: (m, edge) => {
    const from = m.groupOf(edge.fromFolder);
    const to = m.groupOf(edge.toFolder);
    if (!from || !to) return 'unmapped';
    if (edge.toFolder === edge.fromFolder) return 'same-folder';
    if (!m.boundary(edge.toFolder)?.strict && !m.boundary(edge.fromFolder)?.strict) return 'not-strict';
    if (from !== to) return 'other-group';
    return m.isPublic(edge.target) ? 'public-surface' : null;
  },
  [RULES.FORBIDDEN_DEPENDENCY]: (m, edge) => {
    const from = m.groupOf(edge.fromFolder);
    const to = m.groupOf(edge.toFolder);
    if (!from || !to) return 'unmapped';
    if (from === to) return 'same-group';
    return m.allows(from, to) ? 'allowed' : null;
  },
  [RULES.PRIVATE_IMPORT]: (m, edge) => {
    const from = m.groupOf(edge.fromFolder);
    const to = m.groupOf(edge.toFolder);
    if (!from || !to) return 'unmapped';
    if (from === to) return 'same-group';
    if (m.isPathPublic(edge.toFolder)) return 'path-public';
    return m.isPublic(edge.target) ? 'public-surface' : null;
  },
};

/** Las reglas de carpeta usan el par de carpetas; las de grupo, el par de grupos. */
const FOLDER_PAIR = new Set([RULES.FOLDER_FORBIDDEN_DEPENDENCY, RULES.FOLDER_PRIVATE_IMPORT]);

/** La arista de un import, o `null` si no cruza ninguna frontera medible (sale de la aplicación). */
export function importEdge(facts, imp) {
  if (imp.target == null) return null;
  return {
    fromFolder: folderOf(imp.file, facts.folders),
    toFolder: folderOf(imp.target, facts.folders),
    target: imp.target,
  };
}

/** Identidad de una instancia: no depende del modelo, así que sirve para comparar dos modelos. */
const instanceId = (rule, file, line, spec) => `${rule}|${file}|${line}|${spec}`;

/**
 * Todas las violaciones del árbol con un modelo. Cada una lleva `id` (su identidad), `rule` (con el
 * sufijo `:spec` cuando aplica), `from`, `to`, `file`, `line` y `spec`.
 */
export function analyze(facts, model) {
  const m = compile(model);
  const violations = [];

  // ── Imports: reglas de carpeta y de grupo ─────────────────────────────────────────────────────
  for (const imp of facts.imports) {
    const edge = importEdge(facts, imp);
    if (!edge) continue;
    const isSpec = isSpecFile(imp.file);
    for (const [rule, applies] of Object.entries(IMPORT_RULES)) {
      if (applies(m, edge) !== null) continue;
      // Las reglas sobre imports cuentan las pruebas en su clave `:spec`; las demás solo miran
      // producción.
      const scoped = isSpec ? `${rule}:spec` : rule;
      const pair = FOLDER_PAIR.has(rule)
        ? { from: edge.fromFolder, to: edge.toFolder }
        : { from: m.groupOf(edge.fromFolder), to: m.groupOf(edge.toFolder) };
      violations.push({
        id: instanceId(scoped, imp.file, imp.line, imp.specifier),
        rule: scoped,
        ...pair,
        file: imp.file,
        line: imp.line,
        spec: imp.specifier,
      });
    }
  }

  // ── Ciclos de dos nodos entre grupos, solo con aristas de producción ──────────────────────────
  // Una prueba no se despliega, así que no puede impedir que un grupo se extraiga.
  const edges = new Set();
  for (const imp of facts.imports) {
    if (isSpecFile(imp.file)) continue;
    const edge = importEdge(facts, imp);
    if (!edge) continue;
    const from = m.groupOf(edge.fromFolder);
    const to = m.groupOf(edge.toFolder);
    if (from && to && from !== to) edges.add(`${from}>${to}`);
  }
  const cycles = new Set();
  for (const e of edges) {
    const [a, b] = e.split('>');
    if (edges.has(`${b}>${a}`)) cycles.add([a, b].sort().join(' <-> '));
  }
  for (const cycle of [...cycles].sort()) {
    const [a, b] = cycle.split(' <-> ');
    violations.push({
      id: instanceId(RULES.MODULE_CYCLE, '(grafo)', 0, cycle),
      rule: RULES.MODULE_CYCLE,
      from: a,
      to: b,
      file: '(grafo)',
      line: 0,
      spec: cycle,
    });
  }

  // ── Entidades ajenas registradas ──────────────────────────────────────────────────────────────
  /** Clase de entidad → carpeta que la declara. */
  const entityFolder = new Map();
  for (const entity of facts.entities) entityFolder.set(entity.className, folderOf(entity.file, facts.folders));
  for (const reg of facts.registrations) {
    if (isSpecFile(reg.file)) continue;
    const from = m.groupOf(folderOf(reg.file, facts.folders));
    if (!from || !entityFolder.has(reg.className)) continue;
    const ownerFolder = entityFolder.get(reg.className);
    const owner = m.groupOf(ownerFolder);
    if (!owner || owner === from) continue;
    const spec = `${reg.className} (${ownerFolder})`;
    violations.push({
      id: instanceId(RULES.FOREIGN_ENTITY_REGISTRATION, reg.file, reg.line, spec),
      rule: RULES.FOREIGN_ENTITY_REGISTRATION,
      from,
      to: owner,
      file: reg.file,
      line: reg.line,
      spec,
    });
  }

  // ── Transacción compartida entre grupos ───────────────────────────────────────────────────────
  const injected = new Map();
  for (const handoff of facts.handoffs) {
    if (isSpecFile(handoff.file)) continue;
    const from = m.groupOf(folderOf(handoff.file, facts.folders));
    if (!from) continue;
    if (!injected.has(handoff.file)) injected.set(handoff.file, injectedGroup(m, facts, handoff.file));
    const target = injected.get(handoff.file).get(handoff.property);
    if (!target || target === from) continue;
    const spec = `${handoff.property}.${handoff.method}(…, ${handoff.argument})`;
    violations.push({
      id: instanceId(RULES.CROSS_MODULE_TRANSACTION, handoff.file, handoff.line, spec),
      rule: RULES.CROSS_MODULE_TRANSACTION,
      from,
      to: target,
      file: handoff.file,
      line: handoff.line,
      spec,
    });
  }

  // ── forwardRef en módulos ─────────────────────────────────────────────────────────────────────
  for (const ref of facts.forwardRefs) {
    const from = m.groupOf(folderOf(ref.file, facts.folders));
    if (!from) continue;
    violations.push({
      id: instanceId(RULES.FORWARD_REF, ref.file, ref.line, ref.target),
      rule: RULES.FORWARD_REF,
      from,
      to: ref.target,
      file: ref.file,
      line: ref.line,
      spec: ref.target,
    });
  }

  return violations;
}

/**
 * Propiedad inyectada → grupo del servicio, leído del tipo de la propiedad y del import de ese tipo.
 *
 * Un registro declarado en `contracts/` es la costura sancionada: la transacción cruza un contrato
 * explícito y tipado cuya implementación registra el grupo dueño. Es la forma legítima y acotada de
 * una transacción compartida (por ejemplo, comprobar el periodo contable dentro de la transacción del
 * ajuste de inventario, para que un cierre no se cuele entre medias). Lo que esta regla caza es un
 * grupo que alcanza el servicio de OTRO grupo con su manager.
 */
function injectedGroup(m, facts, file) {
  const byProperty = new Map();
  for (const { property, target } of facts.injections.get(file) ?? []) {
    if (target == null || target.startsWith('contracts/')) continue;
    const group = m.groupOf(folderOf(target, facts.folders));
    if (group) byProperty.set(property, group);
  }
  return byProperty;
}
