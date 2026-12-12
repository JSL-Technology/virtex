import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { withoutComments } from './xml-scan';

/**
 * The DGII's published XSDs, read from the copies the repository keeps under
 * `docs/fiscal/do-republica-dominicana/05-xsd` (bundled next to `main.js` as `dgii-xsd/`).
 *
 * ## Where the files are found
 *
 * Relative to this module and never to the working directory. A build reads the copy bundled next
 * to `main.js`; the source tree (tests, ts-node) reads the repository's, found by walking up from
 * this file. The working directory is wherever the process happened to be started: Nx runs the
 * API suite from `apps/backend/api`, where a lookup under `process.cwd()` found nothing and eight
 * suites failed on `main` (2026-12-12), while the same suite passed when started from the
 * repository root. Reading from it would also let a process started elsewhere read another file.
 *
 * ## Why the official files, and why two of them are patched in memory
 *
 * The schema is the authority on what reception accepts, so the product reads the DGII's own
 * files instead of a hand-written transcription of them — a transcription is how the builder came
 * to emit documents that matched the code's idea of the format and not the format (audit
 * 2026-12-10, C-01). Two of the published files do not compile in libxml2, the engine the DGII's
 * own validators are not, but every open-source one is:
 *
 * - `e-CF 31 v.1.0.xsd` names a type `" IndicadorServicioTodoIncluidoType"`, with a leading space;
 * - `ACECF v.1.0.xsd` uses a non-capturing group `(?:20|20)`, which XSD regular expressions do
 *   not have;
 * - `RFCE 32 v.1.0.xsd` uses the same construct four times: `((?:19|20)\d{2})` in its date and
 *   `(?:.[0-9]{2})?` in three amount types. The group is made a plain one; what it matches is
 *   unchanged (the unescaped `.` included, as published).
 *
 * All are corrected here, in memory and only there, so the file on disk stays byte-identical to
 * the DGII's. Each correction asserts that the defect it fixes is present or already fixed, so a
 * new release of the schema cannot be silently rewritten by an old patch.
 */
export type DgiiSchemaName =
  | 'e-CF 31 v.1.0.xsd'
  | 'e-CF 32 v.1.0.xsd'
  | 'e-CF 33 v.1.0.xsd'
  | 'e-CF 34 v.1.0.xsd'
  | 'e-CF 41 v.1.0.xsd'
  | 'e-CF 43 v.1.0.xsd'
  | 'e-CF 44 v.1.0.xsd'
  | 'e-CF 45 v.1.0.xsd'
  | 'e-CF 46 v.1.0.xsd'
  | 'e-CF 47 v.1.0.xsd'
  | 'ACECF v.1.0.xsd'
  | 'ANECF v.1.0.xsd'
  | 'ARECF v1.0.xsd'
  | 'RFCE 32 v.1.0.xsd'
  | 'Semilla v.1.0.xsd';

/** The e-CF types the DGII publishes a schema for. */
export const ECF_TYPES = ['31', '32', '33', '34', '41', '43', '44', '45', '46', '47'] as const;
export type EcfType = (typeof ECF_TYPES)[number];

export function isEcfType(value: string): value is EcfType {
  return (ECF_TYPES as readonly string[]).includes(value);
}

export function ecfSchemaName(tipo: EcfType): DgiiSchemaName {
  return `e-CF ${tipo} v.1.0.xsd` as DgiiSchemaName;
}

const PATCHES: Partial<Record<DgiiSchemaName, ReadonlyArray<readonly [defect: string, fix: string]>>> = {
  'e-CF 31 v.1.0.xsd': [
    ['name=" IndicadorServicioTodoIncluidoType"', 'name="IndicadorServicioTodoIncluidoType"'],
  ],
  'ACECF v.1.0.xsd': [['((?:20|20)\\d{2})', '(20\\d{2})']],
  'RFCE 32 v.1.0.xsd': [
    ['((?:19|20)\\d{2})', '((19|20)\\d{2})'],
    ['(?:.[0-9]{2})?', '(.[0-9]{2})?'],
  ],
};

const cache = new Map<DgiiSchemaName, string>();

/** The schema's text, with the documented corrections applied. Throws when it cannot be found. */
export function loadDgiiSchema(name: DgiiSchemaName): string {
  const cached = cache.get(name);
  if (cached) return cached;

  const file = locateDgiiSchema(name);
  if (!file) {
    throw new Error(
      `DGII schema "${name}" not found; looked in ${schemaDirectories(__dirname).join(', ')}`,
    );
  }

  let text = readFileSync(file, 'utf8');
  for (const [defect, fix] of PATCHES[name] ?? []) {
    if (text.includes(defect)) text = text.split(defect).join(fix);
    else if (!text.includes(fix)) {
      throw new Error(`DGII schema "${name}" changed: the documented correction no longer applies`);
    }
  }
  cache.set(name, text);
  return text;
}

/** The repository's copy of the DGII's publication, relative to the repository root. */
const REPOSITORY_SCHEMAS = ['docs', 'fiscal', 'do-republica-dominicana', '05-xsd'] as const;

/**
 * The file a schema is read from, or `undefined` if there is none. Uncached: it only says where.
 *
 * `moduleDirectory` is where the code runs from — this module's own directory, or `main.js`'s in a
 * build — and nothing else is consulted (see «Where the files are found»).
 */
export function locateDgiiSchema(
  name: DgiiSchemaName,
  moduleDirectory: string = __dirname,
): string | undefined {
  return schemaDirectories(moduleDirectory)
    .map((directory) => join(directory, name))
    .find((candidate) => existsSync(candidate));
}

/**
 * Where to look, in order: the bundled copy (`webpack.config.js` copies the schemas to `dgii-xsd/`
 * next to `main.js`), then the repository's copy in this directory or the nearest one above it.
 */
function schemaDirectories(moduleDirectory: string): string[] {
  const directories = [join(moduleDirectory, 'dgii-xsd'), join(moduleDirectory, '..', 'dgii-xsd')];
  for (let directory = moduleDirectory; ; directory = dirname(directory)) {
    directories.push(join(directory, ...REPOSITORY_SCHEMAS));
    if (dirname(directory) === directory) return directories;
  }
}

// ── Element order, read from the schema ─────────────────────────────────────────

/** One child the schema allows under an element, in the order the sequence lists it. */
export interface SchemaChild {
  name: string;
  required: boolean;
  repeats: boolean;
}

/** Path (`ECF/Encabezado/IdDoc`) → the children the schema allows there, in sequence order. */
export type SchemaLayout = ReadonlyMap<string, readonly SchemaChild[]>;

const layouts = new Map<DgiiSchemaName, SchemaLayout>();

/**
 * Where each element may appear, and in what order, for one document schema.
 *
 * Every DGII schema is a tree of `xs:sequence`s, so the order of a document's elements is not a
 * matter of taste: a correct value in the wrong position is a rejection. Reading the order from the
 * XSD rather than writing it down by hand is what lets one builder serve ten document types whose
 * sequences differ — `IndicadorNotaCredito` exists only in the 34, `Retencion` sits between
 * `IndicadorFacturacion` and `NombreItem`, the 43 has no `Comprador` at all.
 */
export function schemaLayout(name: DgiiSchemaName): SchemaLayout {
  const cached = layouts.get(name);
  if (cached) return cached;

  const root = parseSchemaTree(loadDgiiSchema(name));
  const namedTypes = new Map<string, XsNode>();
  const collect = (node: XsNode): void => {
    if (node.local === 'complexType' && node.attrs.name) namedTypes.set(node.attrs.name.trim(), node);
    node.children.forEach(collect);
  };
  collect(root);

  const layout = new Map<string, SchemaChild[]>();
  const visit = (container: XsNode, path: string): void => {
    for (const child of container.children) {
      if (child.local === 'element' && child.attrs.name) {
        const list = layout.get(path) ?? [];
        list.push({
          name: child.attrs.name,
          required: (child.attrs.minOccurs ?? '1') !== '0',
          repeats: !['1', undefined].includes(child.attrs.maxOccurs),
        });
        layout.set(path, list);
        visit(namedTypes.get((child.attrs.type ?? '').trim()) ?? child, `${path}/${child.attrs.name}`);
      } else if (['complexType', 'sequence', 'all', 'choice'].includes(child.local)) {
        visit(child, path);
      }
    }
  };
  const schema = root.children.find((node) => node.local === 'schema');
  const top = schema?.children.find((node) => node.local === 'element');
  if (!top?.attrs.name) throw new Error(`DGII schema "${name}" declares no root element`);
  visit(top, top.attrs.name);

  layouts.set(name, layout);
  return layout;
}

interface XsNode {
  local: string;
  attrs: Record<string, string>;
  children: XsNode[];
}

/**
 * The `xs:` element tree of a schema. A tag scanner rather than a DOM: the DGII's schemas are flat,
 * namespace-prefixed XSD with no entities or CDATA, and this keeps the product from depending on an
 * XML parser it does not otherwise declare.
 */
function parseSchemaTree(text: string): XsNode {
  const root: XsNode = { local: '#root', attrs: {}, children: [] };
  const stack: XsNode[] = [root];
  const source = withoutComments(text);
  const tag = /<(\/?)xs:([A-Za-z]+)((?:\s+[\w:]+\s*=\s*"[^"]*")*)\s*(\/?)>/g;
  for (let match = tag.exec(source); match; match = tag.exec(source)) {
    const [, closing, local, rawAttrs, selfClosing] = match;
    if (closing) {
      stack.pop();
      continue;
    }
    const attrs: Record<string, string> = {};
    for (const attr of rawAttrs.matchAll(/([\w:]+)\s*=\s*"([^"]*)"/g)) attrs[attr[1]] = attr[2];
    const node: XsNode = { local, attrs, children: [] };
    stack[stack.length - 1].children.push(node);
    if (!selfClosing) stack.push(node);
  }
  return root;
}
