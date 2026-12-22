/**
 * El modelo de frontera con el que se mide: la configuración en forma de datos.
 *
 * Las reglas no leen `module-boundaries.config.mjs` directamente, sino este modelo. Así una
 * instantánea (`--json`) guarda el modelo con el que se tomó, y dos mediciones del mismo árbol con
 * modelos distintos se pueden comparar y explicar instancia por instancia.
 */

/** Versión de la forma del modelo. Sube si cambia el significado de un campo. */
export const MODEL_FORMAT = 2;

/**
 * - `groupOfFolder`: carpeta → grupo. Las reglas de grupo comparan grupos: hoy, contextos (ADR-0039 §1).
 * - `dependencies`: grupo → grupos de los que puede depender. No es transitivo.
 * - `buildingBlocks`: las piezas de construcción, que se importan por ruta. `folders` son las carpetas y
 *   `except`, las rutas dentro de ellas que son interior como el de cualquier otra carpeta.
 * - `publicSurface`: fuentes de las expresiones de lo que una carpeta publica para todos.
 * - `testingSurface`: fuentes de las expresiones de lo que publica solo para las pruebas.
 * - `folderBoundaries`: fronteras entre carpetas (`strict`, `notImportedBy`).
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
    folderBoundaries: structuredClone(config.FOLDER_BOUNDARIES),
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
    ...graphProblems(config.CONTEXT_OF_FOLDER, config.CONTEXT_DEPENDENCIES),
    ...surfaceProblems(config.BUILDING_BLOCKS, folders, files),
    ...named('FOLDER_BOUNDARIES nombra carpetas que no existen', missing(boundaryFolders(config.FOLDER_BOUNDARIES), folders)),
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

/** El grafo de destino nombra los contextos del mapa, ni uno más ni uno menos, y no tiene ciclos (ADR-0039 §2). */
function graphProblems(contextOfFolder, dependencies) {
  const used = Object.values(contextOfFolder);
  const declared = Object.keys(dependencies);
  const unknown = Object.entries(dependencies).flatMap(([from, list]) => missing(list, declared).map((to) => `${from} → ${to}`));
  return [
    ...named('Contextos de CONTEXT_OF_FOLDER sin entrada en CONTEXT_DEPENDENCIES', missing(used, declared)),
    ...named('Contextos de CONTEXT_DEPENDENCIES sin ninguna carpeta', missing(declared, used)),
    ...named('CONTEXT_DEPENDENCIES nombra contextos que no declara', unknown),
    ...cyclesOf(dependencies).map((cycle) => `CONTEXT_DEPENDENCIES tiene un ciclo: ${cycle.join(' → ')}`),
  ];
}

/** Un ciclo por cada arista que cierra uno, como camino: `['a', 'b', 'a']`. */
export function cyclesOf(dependencies) {
  const cycles = [];
  const done = new Set();
  const path = [];
  const visit = (node) => {
    const at = path.indexOf(node);
    if (at >= 0) cycles.push([...path.slice(at), node]);
    if (at >= 0 || done.has(node)) return;
    path.push(node);
    for (const next of Object.hasOwn(dependencies, node) ? dependencies[node] : []) visit(next);
    path.pop();
    done.add(node);
  };
  Object.keys(dependencies).forEach(visit);
  return cycles;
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
