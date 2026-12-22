/**
 * De quién es cada tabla (ADR-0045 §3): de la carpeta que la declara con una entidad o, si ninguna la declara, de la
 * que dice `TABLES_WITHOUT_ENTITY`. Si el catálogo está completo lo dice la base de datos: `npm run
 * verify:table-owners` lo compara con una recién migrada.
 */
import { folderOf } from './source.mjs';

const DEFAULT_SCHEMA = 'public';

/** `esquema.tabla`, con `public` si no dice el esquema. */
export const fullName = (table) => (table.includes('.') ? table : `${DEFAULT_SCHEMA}.${table}`);

/** Como se escribe en una consulta y en un informe: sin el esquema, si es `public`. */
export const shortName = (table) => (table.startsWith(`${DEFAULT_SCHEMA}.`) ? table.slice(DEFAULT_SCHEMA.length + 1) : table);

/**
 * Tabla → `{ folder, file }`: su dueña y el archivo que la declara, que es `null` si está en la lista.
 *
 * @param {{ tables: { file: string, table: string }[], folders: Set<string> }} facts las que declara producción
 * @param {Record<string, string>} tablesWithoutEntity las que ninguna entidad declara, con su dueña
 */
export function tableOwners({ tables, folders }, tablesWithoutEntity) {
  return new Map([
    ...Object.entries(tablesWithoutEntity).map(([table, folder]) => [table, { folder, file: null }]),
    ...tables.map(({ file, table }) => [table, { folder: folderOf(file, folders), file }]),
  ]);
}

/**
 * Las tablas que no tienen una sola dueña, en frases: las que declaran dos carpetas y las que están en la lista
 * aunque ya las declare una entidad.
 */
export function ownershipProblems({ tables, folders }, tablesWithoutEntity) {
  const declared = new Map();
  for (const { file, table } of tables) declared.set(table, [...(declared.get(table) ?? []), file]);
  return [...declared].flatMap(([table, files]) => {
    if (new Set(files.map((file) => folderOf(file, folders))).size > 1) return [`${shortName(table)} la declaran dos carpetas: ${files.join(' y ')}`];
    return Object.hasOwn(tablesWithoutEntity, table) ? [`${shortName(table)} ya la declara ${files[0]}: quítala de TABLES_WITHOUT_ENTITY`] : [];
  });
}

/**
 * En qué no coinciden el catálogo de tablas y la base, en frases.
 *
 * @param {object} catalog `tables`, las que declara producción (`facts.tables`); `listed`, los grupos de
 *   `TABLES_WITHOUT_ENTITY`; y `withoutTable`, `ENTITIES_WITHOUT_TABLE`
 * @param {{ relations: string[], extensions: string[] }} database las tablas y vistas de la base (`esquema.tabla`) y
 *   sus extensiones
 */
export function catalogProblems({ tables, listed, withoutTable }, { relations, extensions }) {
  const present = new Set(relations);
  const declared = new Map(tables.map(({ file, table }) => [table, file]));
  const owned = new Set([...declared.keys(), ...listed.flatMap((group) => group.tables.map(fullName))]);
  const expected = listed.filter(({ requires }) => !requires || extensions.includes(requires)).flatMap((group) => group.tables.map(fullName));
  const known = Object.keys(withoutTable).map(fullName);
  const missing = [...declared.keys()].filter((table) => !present.has(table));
  return [
    ...relations.filter((table) => !owned.has(table)).map((table) => `${shortName(table)} no tiene dueña: declárala con una entidad o añádela a TABLES_WITHOUT_ENTITY`),
    ...expected.filter((table) => !present.has(table)).map((table) => `${shortName(table)} está en TABLES_WITHOUT_ENTITY y ya no existe`),
    ...missing.filter((table) => !known.includes(table)).map((table) => `${shortName(table)}, de ${declared.get(table)}, no la crea ninguna migración`),
    ...known.filter((table) => !missing.includes(table)).map((table) => `${shortName(table)} sobra en ENTITIES_WITHOUT_TABLE: ${declared.has(table) ? 'ya existe' : 'ninguna entidad la declara'}`),
  ];
}
