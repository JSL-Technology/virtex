/**
 * Los hechos del árbol, sin interpretar la frontera: qué importa cada archivo, qué entidades declara,
 * cuáles registra con `forFeature`, a qué servicio entrega su transacción y qué `forwardRef` usa.
 *
 * Las reglas (`rules.mjs`) los interpretan con un modelo (qué carpeta es de qué grupo, qué grupo puede
 * depender de cuál). Separar los hechos del modelo permite medir el mismo árbol con dos modelos y
 * comparar el resultado instancia por instancia.
 */
import { resolveSpecifier } from './source.mjs';

/** Identifica el lector en las instantáneas: dos mediciones con lectores distintos no se mezclan. */
export const EXTRACTOR = 'regex-1';

/**
 * Comentarios fuera. Un docstring que cita el antipatrón no es una violación, y un import comentado
 * tampoco es una dependencia.
 */
export function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/\/\/[^\n]*/g, '');
}

const lineAt = (source, index) => source.slice(0, index).split('\n').length;

const IMPORT_FROM = /from\s+['"](\.[^'"]+)['"]/;
const DYNAMIC_IMPORT = /import\(\s*['"](\.[^'"]+)['"]\s*\)/;
const ENTITY = /@Entity\([^)]*\)\s*(?:@[\w.]+\([^)]*\)\s*)*export\s+class\s+(\w+)/g;
const FOR_FEATURE = /forFeature\(\s*\[([^\]]*)\]/gs;
const INJECTED = /(?:private|public|protected)\s+(?:readonly\s+)?(\w+)\s*:\s*(\w+)/g;
/**
 * `this.<algo>Service.metodo(..., manager)`: el `EntityManager` (o el `QueryRunner`) del llamador
 * entregado a otro servicio.
 */
const HANDOFF =
  /this\.(\w+)\s*\.\s*(\w+)\s*\(([^;]{0,400}?)\b(manager|em|entityManager|queryRunner|outerManager|trxManager)\b/g;
const FORWARD_REF = /forwardRef\(\s*\(\)\s*=>\s*(\w+)/g;

/**
 * @param {Map<string, string>} sources ruta relativa → texto
 * @param {Set<string>} folders carpetas de primer nivel
 */
export function extractFacts(sources, folders) {
  /** `{ file, line, specifier, target }`; `target` es `null` si el import sale de la aplicación. */
  const imports = [];
  /** `{ file, className }`. */
  const entities = [];
  /** `{ file, line, className }`: cada clase listada en un `forFeature([...])`. */
  const registrations = [];
  /** Archivo → `[{ property, target }]` en orden: el tipo de cada propiedad inyectada y de dónde se importa. */
  const injections = new Map();
  /** `{ file, line, property, method, argument }`. */
  const handoffs = [];
  /** `{ file, line, target }`: la clase que un `@Module` referencia con `forwardRef`. */
  const forwardRefs = [];

  for (const [file, text] of sources) {
    const source = stripComments(text);

    source.split('\n').forEach((line, i) => {
      const m = line.match(IMPORT_FROM) || line.match(DYNAMIC_IMPORT);
      if (m) imports.push({ file, line: i + 1, specifier: m[1], target: resolveSpecifier(file, m[1]) });
    });

    for (const m of source.matchAll(ENTITY)) entities.push({ file, className: m[1] });

    for (const m of source.matchAll(FOR_FEATURE)) {
      const line = lineAt(source, m.index);
      for (const raw of m[1].split(',')) {
        const className = raw.trim();
        if (/^\w+$/.test(className)) registrations.push({ file, line, className });
      }
    }

    const typed = [];
    for (const m of source.matchAll(INJECTED)) {
      const [, property, type] = m;
      const imported = source.match(new RegExp(`import\\s*\\{[^}]*\\b${type}\\b[^}]*\\}\\s*from\\s*['"](\\.[^'"]+)['"]`));
      if (imported) typed.push({ property, target: resolveSpecifier(file, imported[1]) });
    }
    injections.set(file, typed);

    for (const m of source.matchAll(HANDOFF)) {
      handoffs.push({ file, line: lineAt(source, m.index), property: m[1], method: m[2], argument: m[4] });
    }

    if (file.endsWith('.module.ts')) {
      for (const m of source.matchAll(FORWARD_REF)) forwardRefs.push({ file, line: lineAt(source, m.index), target: m[1] });
    }
  }

  return { folders, imports, entities, registrations, injections, handoffs, forwardRefs };
}
