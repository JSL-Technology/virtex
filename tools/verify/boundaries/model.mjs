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
 * - `groupOfFolder`: carpeta → grupo. Las reglas de grupo comparan grupos.
 * - `dependencies`: grupo → grupos de los que puede depender. No es transitivo.
 * - `buildingBlocks`: las piezas de construcción, que se importan por ruta. `folders` son las carpetas y
 *   `except`, las rutas dentro de ellas que son interior como el de cualquier otra carpeta.
 * - `publicSurface`: fuentes de las expresiones de lo que una carpeta publica para todos.
 * - `testingSurface`: fuentes de las expresiones de lo que publica solo para las pruebas.
 * - `folderBoundaries`: fronteras entre carpetas (`strict`, `notImportedBy`).
 */
export function modelFromConfig(config) {
  const groupOfFolder = { ...config.PRODUCT_MODULE_OF_FOLDER };
  return {
    format: MODEL_FORMAT,
    grouping: 'product-module',
    groupOfFolder,
    dependencies: structuredClone(config.ALLOWED_DEPENDENCIES),
    buildingBlocks: {
      folders: Object.keys(groupOfFolder)
        .filter((folder) => config.PUBLIC_SURFACE_EXEMPT_TARGETS.includes(groupOfFolder[folder]))
        .sort(),
      except: [],
    },
    publicSurface: config.PUBLIC_SURFACE.map((re) => re.source),
    testingSurface: [],
    folderBoundaries: structuredClone(config.FOLDER_BOUNDARIES),
  };
}

/**
 * Un mapa de carpetas es exacto en los dos sentidos: toda carpeta de primer nivel tiene entrada, y
 * toda entrada tiene carpeta. Una entrada sin carpeta describe un árbol que ya no existe
 * (`jurisdictions` y `batch-processes` lo hicieron durante meses sin que nada lo dijera, ADR-0039).
 */
export function mapProblems(folders, map) {
  const present = new Set(folders);
  return {
    unmapped: [...present].filter((folder) => !Object.hasOwn(map, folder)),
    stale: Object.keys(map).filter((folder) => !present.has(folder)),
  };
}
