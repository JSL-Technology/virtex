/**
 * El inventario de acoplamiento, en Markdown (guía 16 §11): el anexo 16-A con el código de ahora. Lleva las mismas
 * secciones que el anexo, para poder compararlos, y además las relaciones entre entidades que ninguna regla ve.
 */
import { LIMIT } from '../file-size/measure.mjs';
import { cardsOf } from './cards.mjs';
import { byPair, byRuleAndPair, groupBy, locate } from './grouping.mjs';
import { RULES } from './rules.mjs';
import { folderOf } from './source.mjs';

const code = (name) => `\`${name}\``;
const list = (items) => (items.length ? items.join(', ') : '—');
const arrows = (name) => name.replaceAll('<->', '↔').replaceAll('->', '→');
const table = (headers, rows) => [headers, headers.map(() => '---'), ...rows].map((cells) => `| ${cells.join(' | ')} |`);

/**
 * @param measured `{ sources, facts, model }`, lo que devuelve `readTree`, y `violations`, las de `analyze`
 * @param {string} version de qué código es: el commit y su fecha
 * @returns {string[]}
 */
export function inventoryLines(measured, version) {
  const { violations } = measured;
  return [
    '# Inventario de acoplamiento del backend',
    '',
    `**Código medido:** ${version}`,
    '',
    'Es el anexo 16-A de la guía de modularización (`docs/arquitectura/16-anexo-inventario-completo.md`) con el código de',
    'ahora. Lo escribe `npm run architecture:coupling-inventory` con la misma medición que `npm run verify:boundaries`. Qué',
    'hay que hacer con cada carpeta lo dice la guía, §4.0; qué mide cada regla, la cabecera de',
    '`tools/verify/module-boundaries.mjs`.',
    '',
    ...table(['Regla', 'Violaciones'], groupBy(violations, (v) => v.rule).map(([rule, items]) => [code(rule), items.length])),
    `| **Total** | **${violations.length}** |`,
    '',
    ...cardsSection(measured),
    ...cyclesSection(measured),
    ...pairsSection(measured),
    ...violationsSection(measured),
    ...relationsSection(measured),
  ];
}

function cardsSection(measured) {
  const cycles = ({ pairedWith, longCycles }) => list([...pairedWith.map(code), ...(longCycles ? [`${longCycles} de tres o más`] : [])]);
  const within = (folder, file) => code(file.slice(folder.length + 1));
  const headers = ['Carpeta', 'Contexto', 'Archivos', 'Líneas', 'Depende de', 'Dependientes', 'Salen', 'Entran', 'Ciclos con'];
  return [
    '## A. Ficha por carpeta',
    '',
    'Solo cuenta producción, y en el tamaño no entran las migraciones. "Salen" y "Entran" son violaciones. "Internos ajenos"',
    'son los imports de otra carpeta, también del mismo contexto, que no van ni a lo que publica ni a una pieza de',
    'construcción.',
    '',
    ...table(
      [...headers, 'Internos ajenos que importa', `Archivos de más de ${LIMIT} líneas`],
      cardsOf(measured).map((card) => [
        code(card.folder),
        card.context,
        card.files,
        card.lines,
        card.dependsOn.length,
        card.dependents.length,
        card.counts.out,
        card.counts.in,
        cycles(card),
        list(card.internals.map(([folder, count]) => `${code(folder)} ${count}`)),
        list(card.oversized.map(({ file, lines }) => `${within(card.folder, file)} (${lines})`)),
      ]),
    ),
    '',
  ];
}

function cyclesSection({ model, violations }) {
  const cycles = violations.filter((v) => v.rule === RULES.FOLDER_CYCLE);
  const pairs = cycles.filter(({ edges }) => edges.length === 2);
  const longer = cycles.filter(({ edges }) => edges.length > 2);
  const contextOf = (folder) => model.groupOfFolder[folder];
  const traffic = ({ edges }) => edges.reduce((total, { imports }) => total + imports, 0);
  const lightest = ({ edges }) => edges.reduce((least, edge) => (edge.imports < least.imports ? edge : least));
  return [
    `## B. Los ${cycles.length} ciclos entre carpetas`,
    '',
    `### De dos carpetas (${pairs.length})`,
    '',
    ...table(
      ['Carpeta A', 'Carpeta B', 'Imports A → B', 'Imports B → A', 'Contexto A', 'Contexto B'],
      [...pairs].sort((a, b) => traffic(b) - traffic(a)).map(({ edges: [there, back] }) => [code(there.from), code(back.from), there.imports, back.imports, contextOf(there.from), contextOf(back.from)]),
    ),
    '',
    `### De tres o más, dentro de un contexto (${longer.length})`,
    '',
    'El tramo con menos imports suele ser por donde se corta.',
    '',
    ...table(
      ['Ciclo', 'Contexto', 'Tramo con menos imports'],
      longer.map((v) => [v.spec, contextOf(v.edges[0].from), `${lightest(v).from} → ${lightest(v).to} (${lightest(v).imports})`]),
    ),
    '',
  ];
}

function pairsSection({ model, violations }) {
  const perRule = ({ folders }) => groupBy(folders.flatMap(({ items }) => items), (v) => v.rule).map(([rule, items]) => `${code(rule)} ${items.length}`);
  return [
    '## C. Pares de contextos',
    '',
    'Sin los ciclos, que están en la sección B, ni los `forwardRef` y las tablas que no se pueden leer, que no tienen carpeta',
    'de destino.',
    '',
    ...table(
      ['Origen → destino', 'Violaciones', 'Por regla'],
      byPair(violations.filter((v) => v.fromFolder && v.toFolder), model.groupOfFolder).map((pair) => [arrows(pair.name), pair.count, list(perRule(pair))]),
    ),
    '',
  ];
}

/** Cada par de contextos, con todas sus instancias en un bloque de texto. */
const listing = (pairs) =>
  pairs.flatMap(({ name, count, folders }) => [
    `**${arrows(name)}** (${count})`,
    '',
    '```text',
    ...folders.flatMap((pair) => [...(pair.name ? [`${arrows(pair.name)}  (${pair.items.length})`] : []), ...pair.items.flatMap(locate).map((where) => `  ${where}`)]),
    '```',
    '',
  ]);

const violationsSection = ({ model, violations }) => [
  '## D. Violaciones de frontera, completas',
  '',
  'El sufijo `:spec` indica que está en una prueba.',
  '',
  ...byRuleAndPair(violations, model.groupOfFolder).flatMap(({ rule, count, pairs }) => [`### ${rule} (${count})`, '', ...listing(pairs)]),
];

function relationsSection({ facts, model }) {
  const relations = facts.relations
    .map(({ file, line, className, entityFile }) => {
      const fromFolder = folderOf(file, facts.folders);
      const toFolder = entityFile && folderOf(entityFile, facts.folders);
      return { file, line, spec: className, fromFolder, toFolder, from: fromFolder, to: '(ninguna entidad)' };
    })
    .filter(({ fromFolder, toFolder }) => fromFolder !== toFolder);
  return [
    `## E. Relaciones declaradas por el nombre de la entidad (${relations.length})`,
    '',
    "Una relación como `@ManyToOne('Organization')` declara una clave foránea hacia la tabla de otra carpeta sin importar",
    'nada, así que no cuenta en ninguna regla.',
    '',
    ...listing(byPair(relations, model.groupOfFolder)),
  ];
}
