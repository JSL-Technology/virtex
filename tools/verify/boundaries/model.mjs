/**
 * El modelo de frontera con el que se mide: la configuración en forma de datos.
 *
 * Las reglas no leen `module-boundaries.config.mjs` directamente, sino este modelo. Así una
 * instantánea (`--json`) guarda el modelo con el que se tomó, y dos mediciones del mismo árbol con
 * modelos distintos se pueden comparar y explicar instancia por instancia.
 */
import { closingCyclesOf, graphOfTable } from './graph.mjs';
import { fullName } from './owners.mjs';

/** Versión de la forma del modelo. Sube si cambia el significado de un campo. */
export const MODEL_FORMAT = 5;

/**
 * - `groupOfFolder`: carpeta → grupo. Las reglas de grupo comparan grupos: hoy, contextos (ADR-0039 §1).
 * - `dependencies`: grupo → grupos de los que puede depender. No es transitivo.
 * - `buildingBlocks`: las piezas de construcción, que se importan por ruta. `folders` son las carpetas y
 *   `except`, las rutas dentro de ellas que son interior como el de cualquier otra carpeta.
 * - `publicSurface`: fuentes de las expresiones de lo que una carpeta publica para todos.
 * - `testingSurface`: fuentes de las expresiones de lo que publica solo para las pruebas.
 * - `testFiles`: fuentes de las expresiones de los archivos que son código de prueba.
 * - `folderBoundaries`: fronteras entre carpetas (`strict`, `notImportedBy`).
 * - `platformDependencies`: carpeta de la plataforma → las de la plataforma de las que puede depender.
 * - `schemaFolder`: la que crea el esquema, y nombra las tablas de todos.
 * - `tablesWithoutEntity`: tabla (`esquema.tabla`) → su dueña, de las que ninguna entidad declara.
 * - `tableNameReceivers`: las funciones y las propiedades que reciben el nombre de una tabla.
 */
export function modelFromConfig(config) {
  return {
    format: MODEL_FORMAT,
    grouping: 'context',
    groupOfFolder: { ...config.CONTEXT_OF_FOLDER },
    dependencies: structuredClone(config.CONTEXT_DEPENDENCIES),
    buildingBlocks: {
      folders: [...config.BUILDING_BLOCKS.folders].sort(),
      except: [...config.BUILDING_BLOCKS.except].sort(),
    },
    publicSurface: config.PUBLIC_SURFACE.map((re) => re.source),
    testingSurface: config.TESTING_SURFACE.map((re) => re.source),
    testFiles: config.TEST_FILES.map((re) => re.source),
    folderBoundaries: structuredClone(config.FOLDER_BOUNDARIES),
    platformDependencies: structuredClone(config.PLATFORM_DEPENDENCIES),
    schemaFolder: config.SCHEMA_FOLDER,
    tablesWithoutEntity: Object.fromEntries(config.TABLES_WITHOUT_ENTITY.flatMap(({ owner, tables }) => tables.map((table) => [fullName(table), owner]))),
    tableNameReceivers: structuredClone(config.TABLE_NAME_RECEIVERS),
  };
}

/** Una entrada propia del mapa, nunca una propiedad heredada (`constructor`, `toString`…). */
const own = (map, key) => (key != null && Object.hasOwn(map, key) ? map[key] : undefined);

/** Un modelo con sus expresiones compiladas, una sola vez por medición. */
export function compile(model) {
  const publicSurface = model.publicSurface.map((source) => new RegExp(source));
  const testingSurface = model.testingSurface.map((source) => new RegExp(source));
  const testFiles = model.testFiles.map((source) => new RegExp(source));
  const isTest = (file) => testFiles.some((re) => re.test(file));
  const blocks = new Set(model.buildingBlocks.folders);
  const isInside = (path, target) => target === path || target.startsWith(`${path}/`);
  return {
    groupOf: (folder) => own(model.groupOfFolder, folder),
    allows: (from, to) => (own(model.dependencies, from) ?? []).includes(to),
    boundary: (folder) => own(model.folderBoundaries, folder),
    layerOf: (folder) => own(model.platformDependencies, folder),
    isBuildingBlock: (folder, target) => blocks.has(folder) && !model.buildingBlocks.except.some((path) => isInside(path, target)),
    isPublic: (target) => publicSurface.some((re) => re.test(target)),
    isPublicToTests: (target) => testingSurface.some((re) => re.test(target)),
    isTest,
    /** Lo mismo para la ruta de un import, que no lleva extensión y puede ser el índice de una carpeta. */
    isTestModule: (target) => isTest(`${target}.ts`) || isTest(`${target}/index.ts`),
    schemaFolder: model.schemaFolder,
    tablesWithoutEntity: model.tablesWithoutEntity,
    listedOwner: (table) => own(model.tablesWithoutEntity, table),
    receivers: model.tableNameReceivers,
  };
}

/**
 * Lo que está mal en la configuración, en frases. Una configuración que no describe el árbol no mide lo
 * que dice medir: el verificador la rechaza sin comparar ni escribir nada.
 *
 * @param {object} config los valores de `module-boundaries.config.mjs`
 * @param {{ folders: string[], files: string[] }} tree carpetas de primer nivel y archivos de la aplicación
 * @returns {string[]}
 */
export function configProblems(config, { folders, files }) {
  return [
    ...mapProblems('PRODUCT_MODULE_OF_FOLDER', config.PRODUCT_MODULE_OF_FOLDER, folders),
    ...mapProblems('CONTEXT_OF_FOLDER', config.CONTEXT_OF_FOLDER, folders),
    ...contextProblems(config.CONTEXT_OF_FOLDER, config.CONTEXT_DEPENDENCIES),
    ...layerProblems(config.CONTEXT_OF_FOLDER, config.PLATFORM_CONTEXT, config.PLATFORM_DEPENDENCIES),
    ...surfaceProblems(config.BUILDING_BLOCKS, folders, files),
    ...named('FOLDER_BOUNDARIES nombra carpetas que no existen', missing(boundaryFolders(config.FOLDER_BOUNDARIES), folders)),
    ...named('SCHEMA_FOLDER nombra una carpeta que no existe', missing([config.SCHEMA_FOLDER], folders)),
    ...tableProblems(config.TABLES_WITHOUT_ENTITY, folders),
  ];
}

const missing = (names, present) => [...new Set(names)].filter((name) => !present.includes(name));
const named = (message, names) => (names.length ? [`${message}: ${names.join(', ')}`] : []);
const boundaryFolders = (boundaries) => Object.entries(boundaries).flatMap(([folder, { notImportedBy = [] }]) => [folder, ...notImportedBy]);

/**
 * Un mapa de carpetas es exacto en los dos sentidos: toda carpeta de primer nivel tiene entrada, y
 * toda entrada tiene carpeta. Una entrada sin carpeta describe un árbol que ya no existe
 * (`jurisdictions` y `batch-processes` lo hicieron durante meses sin que nada lo dijera, ADR-0039).
 */
function mapProblems(name, map, folders) {
  return [
    ...named(`Carpetas sin entrada en ${name}`, missing(folders, Object.keys(map))),
    ...named(`Entradas de ${name} sin carpeta`, missing(Object.keys(map), folders)),
  ];
}

/** Las tablas sin entidad tienen una dueña que existe, un motivo y una sola entrada (ADR-0045 §3). */
function tableProblems(groups, folders) {
  const tables = groups.flatMap((group) => group.tables.map(fullName));
  return [
    ...named('TABLES_WITHOUT_ENTITY nombra dueñas que no son carpetas', missing(groups.map((group) => group.owner), folders)),
    ...named('TABLES_WITHOUT_ENTITY no dice el motivo de', groups.filter((group) => !group.reason?.trim()).flatMap((group) => group.tables)),
    ...named('TABLES_WITHOUT_ENTITY repite', [...new Set(tables.filter((table, i) => tables.indexOf(table) !== i))]),
  ];
}

/** El grafo de destino nombra los contextos del mapa, ni uno más ni uno menos, y no tiene ciclos (ADR-0039 §2). */
function contextProblems(contextOfFolder, dependencies) {
  const used = Object.values(contextOfFolder);
  const declared = Object.keys(dependencies);
  return [
    ...named('Contextos de CONTEXT_OF_FOLDER sin entrada en CONTEXT_DEPENDENCIES', missing(used, declared)),
    ...named('Contextos de CONTEXT_DEPENDENCIES sin ninguna carpeta', missing(declared, used)),
    ...graphProblems('CONTEXT_DEPENDENCIES', 'contextos', dependencies),
  ];
}

/** Las capas son de todas las carpetas de la plataforma y de ninguna otra, y no tienen ciclos (ADR-0045 §2). */
function layerProblems(contextOfFolder, platform, dependencies) {
  const inPlatform = Object.keys(contextOfFolder).filter((folder) => contextOfFolder[folder] === platform);
  const declared = Object.keys(dependencies);
  return [
    ...named(`Carpetas de ${platform} sin entrada en PLATFORM_DEPENDENCIES`, missing(inPlatform, declared)),
    ...named(`Entradas de PLATFORM_DEPENDENCIES que no son carpetas de ${platform}`, missing(declared, inPlatform)),
    ...graphProblems('PLATFORM_DEPENDENCIES', 'carpetas', dependencies),
  ];
}

/** Lo que no puede tener ninguna tabla de dependencias de destino: un nombre que no declara o un ciclo. */
function graphProblems(name, nodes, dependencies) {
  const declared = Object.keys(dependencies);
  const unknown = Object.entries(dependencies).flatMap(([from, list]) => missing(list, declared).map((to) => `${from} → ${to}`));
  return [
    ...named(`${name} nombra ${nodes} que no declara`, unknown),
    ...closingCyclesOf(graphOfTable(dependencies)).map((cycle) => `${name} tiene un ciclo: ${cycle.join(' → ')}`),
  ];
}

/**
 * Las piezas de construcción y sus excepciones existen. Una excepción que se queda atrás cuando su código
 * sale de la carpeta no mide nada, y parece que sí.
 */
function surfaceProblems({ folders: blocks, except }, folders, files) {
  const outside = except.filter((path) => !blocks.some((folder) => path.startsWith(`${folder}/`)));
  const gone = except.filter((path) => !files.some((file) => file === `${path}.ts` || file.startsWith(`${path}/`)));
  return [
    ...named('BUILDING_BLOCKS.folders nombra carpetas que no existen', missing(blocks, folders)),
    ...named('BUILDING_BLOCKS.except nombra rutas fuera de esas carpetas', outside),
    ...named('BUILDING_BLOCKS.except nombra rutas que no existen', gone),
  ];
}
