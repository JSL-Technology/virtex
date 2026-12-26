#!/usr/bin/env node
/**
 * Comprueba la frontera entre módulos declarada en `module-boundaries.config.mjs`.
 *
 * ## Qué comprueba
 *
 * Seis familias de violación, todas medidas sobre los imports reales del árbol:
 *
 * 1. `forbidden-dependency` — una arista hacia un módulo que el DAG no permite.
 * 2. `module-cycle` — A ↔ B. Ninguno se extrae sin el otro.
 * 3. `private-import` — import de `entities/`, `services/`, `dto/`… de otra carpeta. Acoplarse al
 *    interior de otro módulo es acoplarse a algo que su dueño tiene derecho a cambiar sin avisar.
 * 4. `foreign-entity-registration` — `forFeature([X])` con `X` de otro dueño: repositorio directo
 *    sobre la tabla ajena, que es la negación de «una tabla, un dueño».
 * 5. `cross-module-transaction` — pasar un `EntityManager` o un `QueryRunner` a un servicio de otro
 *    módulo. Una transacción que abarca dos dueños es el bloqueo más duro para separarlos: dos
 *    bases de datos no comparten un `BEGIN`.
 * 6. `forward-ref` — `forwardRef` en un `@Module`. No resuelve el ciclo; lo esconde del compilador
 *    dejándolo intacto en el grafo de despliegue.
 *
 * ## Cómo falla (el trinquete)
 *
 * El proyecto arranca con miles de violaciones, así que un fallo binario sería un gate que nadie
 * puede pasar y que por lo tanto se desactiva en una semana. En su lugar, `module-boundaries.baseline.json`
 * registra cuántas violaciones de cada tipo hay por par de módulos, y este verificador falla si
 * **alguna cuenta sube** o aparece un par nuevo. Bajar es gratis; subir cuesta el build.
 *
 * `--update` reescribe el baseline. Solo debe usarse cuando las cuentas bajan: el verificador se
 * niega a escribir un baseline peor que el vigente salvo con `--force`, para que una regresión no
 * se normalice por accidente.
 *
 * `--report` imprime el detalle completo con archivo y línea, sin fallar. Es el modo para trabajar
 * sobre una fase concreta.
 *
 * ## Por qué los `.spec.ts` se cuentan aparte
 *
 * El DAG existe para responder una pregunta: ¿se puede extraer este módulo? Un archivo de prueba no
 * se despliega, así que no cambia la respuesta — contarlo junto al código de producción no es más
 * estricto, es medir otra cosa, y además hace imposible llevar la cifra de producción a cero.
 *
 * Una prueba de integración cruza módulos **por definición**: eso es lo que integra. Las 32 suites
 * con `describeWithDb` de este repositorio ejercitan el ciclo completo de una factura o un cierre, y
 * prohibirles ver dos módulos sería prohibir la prueba de integración.
 *
 * Así que van a sus propias claves, con sufijo `:spec`, y tienen su propio trinquete. Cuando los
 * módulos sean proyectos Nx, estas pruebas serán un proyecto aparte con su propio tag —que es la
 * forma canónica de decir lo mismo— y este sufijo desaparece.
 */
import { readdirSync, readFileSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { join, relative, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pathToFileURL } from 'node:url';

const HERE = join(fileURLToPath(new URL('.', import.meta.url)));
const ROOT = join(HERE, '..', '..');

/**
 * `BOUNDARIES_FIXTURE=<dir>` ejecuta la puerta sobre un árbol de prueba (`<dir>/app`,
 * `config.mjs`, `baseline.json`, `goals.json`, `doc.md`): así cada regla se prueba contra un caso que
 * debe detectar (`module-boundaries.test.mjs`), y no solo contra el repositorio de hoy.
 */
const FIXTURE = process.env.BOUNDARIES_FIXTURE ? resolve(process.env.BOUNDARIES_FIXTURE) : null;
const APP = FIXTURE ? join(FIXTURE, 'app') : join(ROOT, 'apps', 'backend', 'api', 'src', 'app');
const BASELINE_PATH = FIXTURE ? join(FIXTURE, 'baseline.json') : join(HERE, 'module-boundaries.baseline.json');
const GOALS_PATH = FIXTURE ? join(FIXTURE, 'goals.json') : join(HERE, 'module-boundaries.goals.json');
const DOC_PATH = FIXTURE ? join(FIXTURE, 'doc.md') : join(ROOT, 'docs', 'arquitectura', '03-dominios-y-contextos.md');
const CONFIG_PATH = FIXTURE ? join(FIXTURE, 'config.mjs') : join(HERE, 'module-boundaries.config.mjs');

const {
  MODULE_OF_FOLDER,
  ALLOWED_DEPENDENCIES,
  PUBLIC_SURFACE,
  PUBLIC_SURFACE_EXEMPT_TARGETS,
  RULES,
  VENDOR_SDKS,
  ENTITY_SCOPED_HELPERS = [],
  COMPOSITION_ROOT = null,
} = await import(pathToFileURL(CONFIG_PATH).href);

const args = new Set(process.argv.slice(2));
const MODE_UPDATE = args.has('--update');
const MODE_REPORT = args.has('--report');
/** Con `--report`, lista todas las violaciones de cada par en vez de las doce primeras. */
const REPORT_ALL = args.has('--all');
const FORCE = args.has('--force');
/** Reescribe la tabla de estado del doc 03 §5 desde la medición (ARQ-16). */
const MODE_WRITE_DOC = args.has('--write-doc');
/** «Hoy», para evaluar las metas. Inyectable para probar una fecha de exigencia. */
const TODAY = process.env.BOUNDARIES_TODAY ?? new Date().toISOString().slice(0, 10);

// ── Recolección ─────────────────────────────────────────────────────────────────────────────────

function collect(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) collect(full, out);
    else if (entry.endsWith('.ts') && !entry.endsWith('.d.ts')) out.push(full);
  }
  return out;
}

/**
 * Comentarios fuera. Un docstring que cita el antipatrón —como el de este archivo— no es una
 * violación, y un import comentado tampoco es una dependencia.
 */
function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/\/\/[^\n]*/g, '');
}

const files = collect(APP);
const violations = [];

/** Toda carpeta de primer nivel necesita dueño declarado. */
const unmapped = readdirSync(APP)
  .filter((e) => statSync(join(APP, e)).isDirectory())
  .filter((e) => !(e in MODULE_OF_FOLDER));

/**
 * Y al revés: todo dueño declarado necesita su carpeta (ARQ-16). El mapa citaba `batch-processes`
 * y `jurisdictions`, que no existen, y el doc 03 afirmaba que la revaluación cambiaria vivía en la
 * primera. Una frontera escrita sobre carpetas que no están orienta mal a quien refactoriza.
 */
const phantom = Object.keys(MODULE_OF_FOLDER).filter((folder) => !existsSync(join(APP, folder)));

/**
 * El andamiaje de pruebas (`testing/`, `*.testing.ts`) no se despliega: se cuenta como los `.spec.ts`,
 * en todas las reglas. Antes solo dos reglas lo hacían, y las de imports contaban como producción un
 * ayudante que solo importan las pruebas (`numberSeriesFor`, ARQ-01).
 *
 * Que eso no esconda nada lo garantiza `testing-helper-in-production`: si un archivo de producción
 * importa andamiaje, la puerta lo nombra.
 */
const isTestSupport = (rel) => /(^|\/)testing\//.test(rel) || /\.testing\.ts$/.test(rel);
const isTestCode = (rel) => rel.endsWith('.spec.ts') || isTestSupport(rel);
/** Lo mismo para la ruta de un import, que no lleva extensión. */
const importsTestSupport = (target) => /(^|\/)testing(\/|$)/.test(target) || /\.testing(\.ts)?$/.test(target);

// ── Reglas 1-3: el grafo de imports ─────────────────────────────────────────────────────────────

const isPublic = (relPath) => PUBLIC_SURFACE.some((re) => re.test(relPath));

for (const file of files) {
  const rel = relative(APP, file).split('\\').join('/');
  const fromFolder = rel.split('/')[0];
  const fromModule = MODULE_OF_FOLDER[fromFolder];
  if (!fromModule) continue;

  const isSpec = isTestCode(rel);
  const source = stripComments(readFileSync(file, 'utf8'));
  const lines = source.split('\n');

  lines.forEach((line, i) => {
    const m = line.match(/from\s+['"](\.[^'"]+)['"]/) || line.match(/import\(\s*['"](\.[^'"]+)['"]\s*\)/);
    if (!m) return;

    const targetRel = relative(APP, resolve(dirname(file), m[1])).split('\\').join('/');
    if (targetRel.startsWith('..')) return;

    // Producción que importa andamiaje de pruebas: el andamiaje se cuenta como prueba, así que esto
    // es lo único que impide esconder una dependencia real dentro de un `*.testing.ts`.
    if (!isSpec && RULES.TESTING_HELPER_IN_PRODUCTION && importsTestSupport(targetRel)) {
      const to = MODULE_OF_FOLDER[targetRel.split('/')[0]] ?? fromModule;
      violations.push({ rule: RULES.TESTING_HELPER_IN_PRODUCTION, file: rel, line: i + 1, spec: m[1], from: fromModule, to, isSpec });
    }

    const scoped = (rule) => (isSpec ? `${rule}:spec` : rule);

    // Un archivo suelto de la raíz es la raíz de composición: nadie depende de ella (config).
    if (COMPOSITION_ROOT && !targetRel.includes('/') && existsSync(join(APP, `${targetRel.replace(/\.ts$/, '')}.ts`))) {
      violations.push({
        rule: scoped(RULES.FORBIDDEN_DEPENDENCY),
        file: rel,
        line: i + 1,
        spec: m[1],
        from: fromModule,
        to: COMPOSITION_ROOT,
        isSpec,
      });
      return;
    }

    const toFolder = targetRel.split('/')[0];
    const toModule = MODULE_OF_FOLDER[toFolder];
    if (!toModule || toModule === fromModule) return;

    const where = { file: rel, line: i + 1, spec: m[1], from: fromModule, to: toModule, isSpec };

    if (!(ALLOWED_DEPENDENCIES[fromModule] ?? []).includes(toModule)) {
      violations.push({ rule: scoped(RULES.FORBIDDEN_DEPENDENCY), ...where });
    }
    if (!PUBLIC_SURFACE_EXEMPT_TARGETS.includes(toModule) && !isPublic(targetRel)) {
      violations.push({ rule: scoped(RULES.PRIVATE_IMPORT), ...where });
    }
  });
}

/**
 * Ciclos de dos nodos sobre el grafo agregado por módulo, **solo con aristas de producción**: una
 * prueba no se despliega, así que no puede impedir que un módulo se extraiga.
 */
const edge = new Set();
for (const f of files) {
  const rel = relative(APP, f).split('\\').join('/');
  if (isTestCode(rel)) continue;
  const fromModule = MODULE_OF_FOLDER[rel.split('/')[0]];
  if (!fromModule) continue;
  const source = stripComments(readFileSync(f, 'utf8'));
  for (const m of source.matchAll(/from\s+['"](\.[^'"]+)['"]/g)) {
    const t = relative(APP, resolve(dirname(f), m[1])).split('\\').join('/');
    if (t.startsWith('..')) continue;
    const toModule = MODULE_OF_FOLDER[t.split('/')[0]];
    if (toModule && toModule !== fromModule) edge.add(`${fromModule}>${toModule}`);
  }
}
const cycles = new Set();
for (const e of edge) {
  const [a, b] = e.split('>');
  if (edge.has(`${b}>${a}`)) cycles.add([a, b].sort().join(' <-> '));
}
for (const c of cycles) {
  const [a, b] = c.split(' <-> ');
  violations.push({ rule: RULES.MODULE_CYCLE, from: a, to: b, file: '(grafo)', line: 0, spec: c });
}

// ── Regla 4: entidades ajenas registradas ───────────────────────────────────────────────────────

/** Clase de entidad → carpeta que la declara. */
/** `snake_case` de TypeORM por defecto, para las entidades sin nombre de tabla explícito. */
const snake = (name) => name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/([A-Z])([A-Z][a-z])/g, '$1_$2').toLowerCase();

/**
 * Cada `@Entity(...)` del archivo con su clase y su tabla.
 *
 * Con paréntesis balanceados y no con una expresión regular: la versión anterior exigía que entre
 * `@Entity` y `export class` solo hubiera decoradores sin paréntesis anidados ni saltos de línea, y
 * un `@Index(…, { where: '…' })` de varias líneas bastaba para perder la entidad. Se perdían 77 de
 * 245 (31 %), y con ellas las violaciones de `foreign-entity-registration` sobre esas tablas.
 */
function entitiesIn(source) {
  const found = [];
  for (const start of source.matchAll(/@Entity\(/g)) {
    let depth = 0;
    let end = start.index + start[0].length - 1;
    for (; end < source.length; end++) {
      if (source[end] === '(') depth++;
      else if (source[end] === ')' && --depth === 0) break;
    }
    const args = source.slice(start.index + start[0].length, end);
    const cls = /export\s+(?:abstract\s+)?class\s+(\w+)/.exec(source.slice(end));
    if (!cls) continue;
    const named = /^\s*['"](\w+)['"]/.exec(args) ?? /\bname:\s*['"](\w+)['"]/.exec(args);
    found.push({ cls: cls[1], table: named ? named[1] : snake(cls[1]) });
  }
  return found;
}

/** Clase de entidad → carpeta que la declara; tabla → la misma. */
const entityOwner = new Map();
const tableOwner = new Map();
for (const file of files) {
  const rel = relative(APP, file).split('\\').join('/');
  if (isTestCode(rel)) continue;
  const folder = rel.split('/')[0];
  const module = MODULE_OF_FOLDER[folder];
  for (const { cls, table } of entitiesIn(stripComments(readFileSync(file, 'utf8')))) {
    entityOwner.set(cls, { folder, module, file: rel });
    if (module) tableOwner.set(table, { module, folder });
  }
}

for (const file of files) {
  const rel = relative(APP, file).split('\\').join('/');
  if (isTestCode(rel)) continue;
  const fromModule = MODULE_OF_FOLDER[rel.split('/')[0]];
  if (!fromModule) continue;
  const source = stripComments(readFileSync(file, 'utf8'));
  for (const m of source.matchAll(/forFeature\(\s*\[([^\]]*)\]/gs)) {
    const at = source.slice(0, m.index).split('\n').length;
    for (const raw of m[1].split(',')) {
      const cls = raw.trim();
      if (!/^\w+$/.test(cls)) continue;
      const owner = entityOwner.get(cls);
      if (owner && owner.module && owner.module !== fromModule) {
        violations.push({
          rule: RULES.FOREIGN_ENTITY_REGISTRATION,
          from: fromModule,
          to: owner.module,
          file: rel,
          line: at,
          spec: `${cls} (${owner.folder})`,
        });
      }
    }
  }
}

// ── Regla 5: transacción compartida entre módulos ───────────────────────────────────────────────

/**
 * `this.<algo>Service.metodo(..., manager)` — el `EntityManager` del llamador entregado a otro
 * servicio. Se resuelve el módulo destino por el import del tipo de ese servicio en el archivo.
 */
const HANDOFF =
  /this\.(\w+)\s*\.\s*(\w+)\s*\(([^;]{0,400}?)\b(manager|em|entityManager|queryRunner|outerManager|trxManager)\b/g;

/** The text between the parenthesis at `open` and the one that closes it. */
function argumentsAt(source, open) {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '(') depth++;
    else if (source[i] === ')' && --depth === 0) return source.slice(open + 1, i);
  }
  return '';
}

/**
 * The module owning the entity a helper held in `this.<prop>` is built over — `this.store = new
 * EntitySettingsStore(db, { entity: SecurityPolicy, … })`, or the same as a field initialiser — or
 * `null` when the file does not say.
 */
function entityOwnerOfHelper(source, prop, className) {
  const built = new RegExp(`(?:this\\.${prop}|\\b${prop}\\s*(?::[^=;]+)?)\\s*=\\s*new\\s+${className}\\s*(?:<[^>]*>)?\\s*\\(`).exec(source);
  if (!built) return null;
  const entity = /\bentity\s*:\s*(\w+)/.exec(argumentsAt(source, built.index + built[0].length - 1));
  return (entity && entityOwner.get(entity[1])?.module) || null;
}

for (const file of files) {
  const rel = relative(APP, file).split('\\').join('/');
  if (isTestCode(rel)) continue;
  const fromModule = MODULE_OF_FOLDER[rel.split('/')[0]];
  if (!fromModule) continue;
  const source = stripComments(readFileSync(file, 'utf8'));

  /** propiedad inyectada → módulo, leído del constructor y de los imports del archivo. */
  const propModule = new Map();
  // Declared with its type (`private readonly x: T`, the constructor's injections) or built in place
  // without one (`private readonly x = new T(…)`): the second was invisible to this rule.
  const declared = [
    ...source.matchAll(/(?:private|public|protected)\s+(?:readonly\s+)?(\w+)\s*:\s*(\w+)/g),
    ...source.matchAll(/(?:private|public|protected)\s+(?:readonly\s+)?(\w+)\s*=\s*new\s+(\w+)/g),
  ];
  for (const m of declared) {
    const [, prop, type] = m;
    const imp = source.match(new RegExp(`import\\s*\\{[^}]*\\b${type}\\b[^}]*\\}\\s*from\\s*['"](\\.[^'"]+)['"]`));
    if (!imp) continue;
    const t = relative(APP, resolve(dirname(file), imp[1])).split('\\').join('/');
    if (t.startsWith('..')) continue;
    // A registry declared in `contracts/` is the sanctioned seam: the transaction crosses an
    // explicit, typed contract whose implementation the owning module registers. That is the
    // legitimate, bounded form of a shared transaction (e.g. checking the accounting period inside
    // the inventory adjustment's own transaction, so a close cannot slip in between). What this
    // rule exists to catch is a module reaching ANOTHER module's service with its manager.
    if (t.startsWith('contracts/')) continue;
    // The unit of work (ADR-0041) is where a transaction is OPENED, not a service it is handed to:
    // `this.db.transaction(async (manager) => …)` is what `this.dataSource.transaction(…)` was, and
    // TypeORM's own `DataSource` never resolved to a module here either.
    if (t === 'shared/tenancy/tenant-unit-of-work') continue;
    // A data-access helper over an entity the caller names (config `ENTITY_SCOPED_HELPERS`): the
    // transaction goes where that entity lives.
    const helper = ENTITY_SCOPED_HELPERS.find((h) => h.path === t && h.className === type);
    if (helper) {
      const owner = entityOwnerOfHelper(source, prop, helper.className);
      if (owner === fromModule) continue;
      if (owner) {
        propModule.set(prop, owner);
        continue;
      }
    }
    const mod = MODULE_OF_FOLDER[t.split('/')[0]];
    if (mod) propModule.set(prop, mod);
  }

  for (const m of source.matchAll(HANDOFF)) {
    const target = propModule.get(m[1]);
    if (!target || target === fromModule) continue;
    violations.push({
      rule: RULES.CROSS_MODULE_TRANSACTION,
      from: fromModule,
      to: target,
      file: rel,
      line: source.slice(0, m.index).split('\n').length,
      spec: `${m[1]}.${m[2]}(…, ${m[4]})`,
    });
  }
}

// ── Regla 6: forwardRef en módulos ──────────────────────────────────────────────────────────────

for (const file of files.filter((f) => f.endsWith('.module.ts'))) {
  const rel = relative(APP, file).split('\\').join('/');
  const fromModule = MODULE_OF_FOLDER[rel.split('/')[0]];
  if (!fromModule) continue;
  const source = stripComments(readFileSync(file, 'utf8'));
  for (const m of source.matchAll(/forwardRef\(\s*\(\)\s*=>\s*(\w+)/g)) {
    violations.push({
      rule: RULES.FORWARD_REF,
      from: fromModule,
      to: m[1],
      file: rel,
      line: source.slice(0, m.index).split('\n').length,
      spec: m[1],
    });
  }
}

/** Código que existe para probar y no se despliega. */

// ── Regla 7: SQL crudo que escribe en tablas ajenas ────────────────────────────────────────────

const RAW_WRITE = /\b(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+(?:ONLY\s+)?"?(\w+)"?/gi;
/** Las cadenas del archivo: literales y plantillas. El SQL crudo vive ahí y en ningún otro lado. */
const STRINGS = /`(?:[^`\\]|\\.)*`|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g;

for (const file of files) {
  const rel = relative(APP, file).split('\\').join('/');
  // Las migraciones escriben por definición sobre todo el esquema: son del esquema, no de un módulo.
  if (rel.endsWith('.spec.ts') || /(^|\/)migrations\//.test(rel)) continue;
  // El andamiaje de pruebas (`testing/`, `*.testing.ts`) no se despliega: se cuenta aparte, como
  // los `.spec.ts`, por la misma razón que explica la cabecera.
  const testSupport = isTestSupport(rel);
  const fromModule = MODULE_OF_FOLDER[rel.split('/')[0]];
  if (!fromModule) continue;
  const source = stripComments(readFileSync(file, 'utf8'));
  for (const literal of source.matchAll(STRINGS)) {
    for (const m of literal[0].matchAll(RAW_WRITE)) {
      const owner = tableOwner.get(m[2]);
      if (!owner || owner.module === fromModule) continue;
      violations.push({
        rule: testSupport ? `${RULES.FOREIGN_RAW_WRITE}:spec` : RULES.FOREIGN_RAW_WRITE,
        from: fromModule,
        to: owner.module,
        file: rel,
        line: source.slice(0, literal.index + m.index).split('\n').length,
        spec: `${m[1].replace(/\s+/g, ' ').toUpperCase()} ${m[2]} (${owner.folder})`,
      });
    }
  }
}

// ── Regla 8: controladores que devuelven entidades ajenas ──────────────────────────────────────

/**
 * Dos señales, porque la mayoría de los métodos de controlador no anotan su retorno (83 anotados en
 * todo el árbol):
 *
 * 1. El tipo de retorno anotado nombra una entidad ajena: el contrato lo declara.
 * 2. El controlador importa una entidad ajena: no tiene otra razón para hacerlo que exponerla o
 *    manejarla en su superficie HTTP.
 *
 * Límite conocido, a propósito: una entidad ajena devuelta por inferencia a través de un servicio,
 * sin import ni anotación, no se ve. Verla exige el comprobador de tipos completo, que haría esta
 * puerta treinta veces más lenta; la regla de entrada (`verify:body-dto`) y estas dos señales
 * cubren la forma en que el acoplamiento se escribe en la práctica.
 */
const RETURN_TYPE = /\)\s*:\s*([^{;=]+?)\s*\{/g;
for (const file of files.filter((f) => f.endsWith('.controller.ts'))) {
  const rel = relative(APP, file).split('\\').join('/');
  const fromModule = MODULE_OF_FOLDER[rel.split('/')[0]];
  if (!fromModule) continue;
  const source = stripComments(readFileSync(file, 'utf8'));
  const reported = new Set();
  for (const m of source.matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*['"](\.[^'"]+)['"]/g)) {
    const target = relative(APP, resolve(dirname(file), m[2])).split('\\').join('/');
    for (const name of m[1].split(',').map((n) => n.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0])) {
      const owner = entityOwner.get(name);
      if (!owner || !owner.module || owner.module === fromModule || !target.startsWith(owner.folder)) continue;
      reported.add(name);
      violations.push({
        rule: RULES.FOREIGN_ENTITY_IN_CONTROLLER,
        from: fromModule,
        to: owner.module,
        file: rel,
        line: source.slice(0, m.index).split('\n').length,
        spec: `import ${name} (${owner.folder})`,
      });
    }
  }
  for (const m of source.matchAll(RETURN_TYPE)) {
    for (const id of new Set(m[1].match(/\b[A-Z]\w*\b/g) ?? [])) {
      if (reported.has(id)) continue;
      const owner = entityOwner.get(id);
      if (!owner || !owner.module || owner.module === fromModule) continue;
      violations.push({
        rule: RULES.FOREIGN_ENTITY_IN_CONTROLLER,
        from: fromModule,
        to: owner.module,
        file: rel,
        line: source.slice(0, m.index).split('\n').length,
        spec: `${id} (${owner.folder})`,
      });
    }
  }
}

// ── Regla 9: SDK de proveedores fuera de su adaptador ──────────────────────────────────────────

for (const file of files) {
  const rel = relative(APP, file).split('\\').join('/');
  if (isTestCode(rel)) continue;
  const fromModule = MODULE_OF_FOLDER[rel.split('/')[0]] ?? 'plataforma';
  const source = stripComments(readFileSync(file, 'utf8'));
  for (const m of source.matchAll(/(?:from\s+|import\(\s*|require\(\s*)['"]([^.'"][^'"]*)['"]/g)) {
    const vendor = VENDOR_SDKS.find((v) => v.sdk.test(m[1]));
    if (!vendor || vendor.adapters.some((re) => re.test(rel))) continue;
    violations.push({
      rule: isTestSupport(rel) ? `${RULES.VENDOR_SDK_OUTSIDE_ADAPTER}:spec` : RULES.VENDOR_SDK_OUTSIDE_ADAPTER,
      from: fromModule,
      to: m[1],
      file: rel,
      line: source.slice(0, m.index).split('\n').length,
      spec: m[1],
    });
  }
}

// ── Trinquete ───────────────────────────────────────────────────────────────────────────────────

/** `regla|origen|destino` → cuántas. El par es la granularidad: mueve una y se ve. */
const counts = {};
for (const v of violations) {
  const key = `${v.rule}|${v.from}|${v.to}`;
  counts[key] = (counts[key] ?? 0) + 1;
}

const baseline = existsSync(BASELINE_PATH) ? JSON.parse(readFileSync(BASELINE_PATH, 'utf8')) : { counts: {} };
const previous = baseline.counts ?? {};

const regressions = [];
const improvements = [];
for (const [key, n] of Object.entries(counts)) {
  const before = previous[key] ?? 0;
  if (n > before) regressions.push({ key, before, now: n });
}
for (const [key, before] of Object.entries(previous)) {
  const now = counts[key] ?? 0;
  if (now < before) improvements.push({ key, before, now });
}

const total = Object.values(counts).reduce((a, b) => a + b, 0);
const totalBefore = Object.values(previous).reduce((a, b) => a + b, 0);

const byRule = {};
for (const v of violations) byRule[v.rule] = (byRule[v.rule] ?? 0) + 1;

// ── Metas por fase (ARQ-18) ─────────────────────────────────────────────────────────────────────

/**
 * El trinquete impide subir; las metas obligan a bajar. Cada fase declara topes por regla, por
 * total y por agrupación de origen, y una fecha desde la que bloquean. Antes de esa fecha —o sin
 * fecha— la puerta dice cuánto falta y no falla: el «modo aviso» con el que la auditoría pide
 * introducirlas, para que el ruido inicial no lleve a desactivar la puerta.
 */
const goals = existsSync(GOALS_PATH) ? JSON.parse(readFileSync(GOALS_PATH, 'utf8')).phases ?? [] : [];

/** Solo producción: lo que decide si un módulo se puede extraer. */
const production = violations.filter((v) => !v.rule.endsWith(':spec'));
const productionByRule = {};
const productionByModule = {};
for (const v of production) {
  productionByRule[v.rule] = (productionByRule[v.rule] ?? 0) + 1;
  productionByModule[v.from] = (productionByModule[v.from] ?? 0) + 1;
}
const productionTotal = production.length;

function evaluatePhase(phase) {
  const gaps = [];
  for (const [rule, limit] of Object.entries(phase.limits ?? {})) {
    const now = rule === 'total' ? productionTotal : (productionByRule[rule] ?? 0);
    if (now > limit) gaps.push({ what: rule, now, limit });
  }
  const byModule = phase.byModule ?? {};
  const modules = new Set([...Object.keys(productionByModule), ...Object.keys(byModule).filter((m) => m !== '*')]);
  for (const module of modules) {
    const limit = byModule[module] ?? byModule['*'];
    if (limit === undefined) continue;
    const now = productionByModule[module] ?? 0;
    if (now > limit) gaps.push({ what: `agrupación ${module}`, now, limit });
  }
  const enforced = typeof phase.enforceFrom === 'string' && TODAY >= phase.enforceFrom;
  return { phase, gaps, enforced };
}
const phaseResults = goals.map(evaluatePhase);

// ── Tabla de estado del doc 03 §5, generada (ARQ-16) ───────────────────────────────────────────

const DOC_START = '<!-- verify:boundaries:estado — generado por tools/verify/module-boundaries.mjs --write-doc; no editar a mano -->';
const DOC_END = '<!-- /verify:boundaries:estado -->';

/**
 * Desde el baseline, no desde la medición en vivo: el documento cambia cuando el avance se fija
 * (`--update`), no con cada archivo que se toca. Así la comprobación no falla por mejorar.
 */
function statusTable(baselineData) {
  const fmt = (n) => (n === undefined ? '—' : n.toLocaleString('es-ES'));
  const byRuleProd = {};
  let totalProd = 0;
  for (const [key, n] of Object.entries(baselineData.counts ?? {})) {
    const rule = key.split('|')[0];
    if (rule.endsWith(':spec')) continue;
    byRuleProd[rule] = (byRuleProd[rule] ?? 0) + n;
    totalProd += n;
  }
  const bySpec = {};
  for (const [key, n] of Object.entries(baselineData.counts ?? {})) {
    const rule = key.split('|')[0];
    if (rule.endsWith(':spec')) bySpec[rule.slice(0, -5)] = (bySpec[rule.slice(0, -5)] ?? 0) + n;
  }
  const rules = Object.values(RULES);
  const head = `| Regla | Hoy (producción) | ${goals.map((g) => `${g.label} (exigible: ${g.enforceFrom ?? 'sin fecha'})`).join(' | ')} |`;
  const sep = `|---|---|${goals.map(() => '---').join('|')}|`;
  const rows = rules.map((rule) => {
    const tests = bySpec[rule] ? ` (+${fmt(bySpec[rule])} en pruebas)` : '';
    return `| \`${rule}\` | ${fmt(byRuleProd[rule] ?? 0)}${tests} | ${goals.map((g) => fmt(g.limits?.[rule])).join(' | ')} |`;
  });
  const total = `| **Total** | **${fmt(totalProd)}** | ${goals.map((g) => `**${fmt(g.limits?.total)}**`).join(' | ')} |`;
  const allTotal = Object.values(baselineData.counts ?? {}).reduce((a, b) => a + b, 0);
  return [
    DOC_START,
    `Baseline de \`verify:boundaries\`: ${fmt(allTotal)} violaciones en total, ${fmt(totalProd)} en código de producción. Metas en \`tools/verify/module-boundaries.goals.json\`.`,
    '',
    head,
    sep,
    ...rows,
    total,
    DOC_END,
  ].join('\n');
}

function docWithTable(doc, table) {
  const start = doc.indexOf(DOC_START);
  const end = doc.indexOf(DOC_END);
  if (start === -1 || end === -1) return null;
  return doc.slice(0, start) + table + doc.slice(end + DOC_END.length);
}

// ── Salida ──────────────────────────────────────────────────────────────────────────────────────

if (MODE_REPORT) {
  const grouped = {};
  for (const v of violations) (grouped[v.rule] ??= []).push(v);
  for (const [rule, list] of Object.entries(grouped)) {
    console.log(`\n═══ ${rule} (${list.length}) ═══`);
    const pairs = {};
    for (const v of list) (pairs[`${v.from} -> ${v.to}`] ??= []).push(v);
    for (const [pair, items] of Object.entries(pairs).sort((a, b) => b[1].length - a[1].length)) {
      console.log(`\n  ${pair}  (${items.length})`);
      const shown = REPORT_ALL ? items : items.slice(0, 12);
      for (const it of shown) console.log(`    ${it.file}:${it.line}  ${it.spec}`);
      if (items.length > shown.length) console.log(`    … y ${items.length - shown.length} más (--all para verlas todas)`);
    }
  }
}

console.log('\n── Frontera entre módulos ──');
if (unmapped.length) {
  console.error(`✗ Carpetas sin dueño declarado en MODULE_OF_FOLDER: ${unmapped.join(', ')}`);
}
if (phantom.length) {
  console.error(`✗ MODULE_OF_FOLDER declara carpetas que no existen: ${phantom.join(', ')}`);
}
for (const [rule, n] of Object.entries(byRule).sort((a, b) => b[1] - a[1])) {
  console.log(`   ${String(n).padStart(5)}  ${rule}`);
}
console.log(`   ${String(total).padStart(5)}  TOTAL   (baseline: ${totalBefore})`);

if (phaseResults.length) {
  console.log('\n── Metas por fase (solo producción) ──');
  for (const { phase, gaps, enforced } of phaseResults) {
    const when = phase.enforceFrom ? `exigible desde ${phase.enforceFrom}` : 'sin fecha de exigencia: solo aviso';
    if (!gaps.length) {
      console.log(`   ✓ ${phase.label}: cumplida (${when})`);
      continue;
    }
    const mark = enforced ? '✗' : '!';
    console.log(`   ${mark} ${phase.label}: ${gaps.length} meta(s) por cumplir (${when})`);
    for (const gap of gaps.slice(0, 12)) {
      console.log(`       ${gap.what}: ${gap.now} > ${gap.limit}  (faltan ${gap.now - gap.limit})`);
    }
    if (gaps.length > 12) console.log(`       … y ${gaps.length - 12} más`);
  }
}

if (MODE_UPDATE || MODE_WRITE_DOC) {
  const source = MODE_UPDATE ? { counts } : baseline;
  const doc = readFileSync(DOC_PATH, 'utf8');
  const updated = docWithTable(doc, statusTable(source));
  if (updated === null) {
    console.error(`\n✗ ${DOC_PATH} no tiene los marcadores de la tabla de estado.`);
    process.exit(1);
  }
  if (MODE_WRITE_DOC && !MODE_UPDATE) {
    writeFileSync(DOC_PATH, updated);
    console.log(`\n✓ Tabla de estado reescrita en ${relative(ROOT, DOC_PATH)}`);
    process.exit(0);
  }
}

if (MODE_UPDATE) {
  if (total > totalBefore && !FORCE) {
    console.error(
      `\n✗ El baseline no se reescribe hacia arriba (${totalBefore} → ${total}).\n` +
        `  Si la subida es deliberada y está justificada, --force.`,
    );
    process.exit(1);
  }
  writeFileSync(
    BASELINE_PATH,
    `${JSON.stringify({ generatedFrom: 'tools/verify/module-boundaries.mjs', total, byRule, counts }, null, 2)}\n`,
  );
  const doc = readFileSync(DOC_PATH, 'utf8');
  writeFileSync(DOC_PATH, docWithTable(doc, statusTable({ counts })));
  console.log(`\n✓ Baseline actualizado: ${totalBefore} → ${total}; tabla del doc 03 §5 regenerada.`);
  process.exit(0);
}

if (unmapped.length || phantom.length) process.exit(1);

// El doc 03 §5 dice lo que dice el baseline (ARQ-16): una cifra escrita a mano ya estaba desfasada.
{
  const doc = readFileSync(DOC_PATH, 'utf8');
  const expected = docWithTable(doc, statusTable(baseline));
  if (expected === null || expected !== doc) {
    console.error(
      `\n✗ La tabla de estado de ${relative(ROOT, DOC_PATH)} §5 no coincide con el baseline.\n` +
        `  Regénérala con:  npm run verify:boundaries -- --write-doc\n`,
    );
    process.exit(1);
  }
}

const blocking = phaseResults.filter((r) => r.enforced && r.gaps.length);
if (blocking.length) {
  console.error(`\n✗ ${blocking.length} meta(s) de fase vencida(s) sin cumplir; ver el detalle arriba.`);
  process.exit(1);
}

if (regressions.length) {
  console.error(`\n✗ ${regressions.length} par(es) empeoraron respecto al baseline:\n`);
  for (const r of regressions.sort((a, b) => b.now - b.before - (a.now - a.before))) {
    const [rule, from, to] = r.key.split('|');
    console.error(`   ${rule}: ${from} -> ${to}   ${r.before} → ${r.now}  (+${r.now - r.before})`);
    for (const v of violations.filter((v) => `${v.rule}|${v.from}|${v.to}` === r.key).slice(0, 6)) {
      console.error(`       ${v.file}:${v.line}  ${v.spec}`);
    }
  }
  console.error(
    `\n  La frontera está declarada en tools/verify/module-boundaries.config.mjs.\n` +
      `  Para ver todo el detalle: npm run verify:boundaries -- --report\n`,
  );
  process.exit(1);
}

if (improvements.length) {
  console.log(`\n✓ ${improvements.length} par(es) mejoraron. Fija el avance con:  npm run verify:boundaries -- --update`);
}
console.log('\n✓ Sin regresiones de frontera.\n');
