#!/usr/bin/env node
/**
 * Que cada tabla y cada vista de la base tiene dueña (ADR-0045 §3).
 *
 * `verify:boundaries` no cuenta un nombre que nadie declara, porque puede ser una CTE o una vista del sistema. Si al
 * catálogo le faltara una tabla, las consultas que la leen saldrían de la medición sin que nadie lo supiera. Aquí se
 * compara con una base recién migrada, y falla si:
 *
 * - una tabla o una vista no tiene dueña;
 * - una entrada de `TABLES_WITHOUT_ENTITY` ya no existe;
 * - una entidad declara una tabla que ninguna migración crea y no está en `ENTITIES_WITHOUT_TABLE`;
 * - una de esa lista ya existe, o ninguna entidad la declara.
 *
 * Solo lee el catálogo de PostgreSQL. La conexión sale de las variables DB_*, como la de las migraciones.
 *
 *   npm run migration:run && npm run verify:table-owners
 */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { databaseClient } from '../db/connection.mjs';
import { readTree, refusalLines } from './boundaries/cli.mjs';
import { catalogProblems } from './boundaries/owners.mjs';
import * as config from './module-boundaries.config.mjs';

const appRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'apps', 'backend', 'api', 'src', 'app');

/** Las tablas, las vistas y las tablas externas, sin las particiones de otra ni lo que instala una extensión. */
const RELATIONS = `
  SELECT n.nspname || '.' || c.relname AS name
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f')
     AND NOT c.relispartition
     AND n.nspname <> 'information_schema'
     AND n.nspname !~ '^pg_'
     AND NOT EXISTS (
       SELECT 1 FROM pg_depend d
        WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e'
     )
   ORDER BY 1`;

async function readDatabase() {
  const client = databaseClient();
  await client.connect();
  try {
    const { rows: relations } = await client.query(RELATIONS);
    const { rows: extensions } = await client.query('SELECT extname AS name FROM pg_extension');
    return { relations: relations.map(({ name }) => name), extensions: extensions.map(({ name }) => name) };
  } finally {
    await client.end();
  }
}

async function main() {
  const { refused, facts } = readTree({ appRoot, config });
  if (refused) return refusalLines(refused);
  let database;
  try {
    database = await readDatabase();
  } catch (error) {
    return [`\n✗ No se pudo leer la base de datos: ${error.message || error.code}`];
  }
  if (!database.relations.length) return ['\n✗ La base no tiene ninguna tabla. Aplica antes las migraciones: npm run migration:run'];

  const withoutTable = config.ENTITIES_WITHOUT_TABLE;
  const problems = catalogProblems({ tables: facts.tables, listed: config.TABLES_WITHOUT_ENTITY, withoutTable }, database);
  if (problems.length) return ['\n✗ El catálogo de tablas y la base no coinciden:', ...problems.map((problem) => `   ${problem}`)];
  console.log(`✓ ${database.relations.length} tablas y vistas, todas con dueña.`);
  for (const [table, reason] of Object.entries(withoutTable)) console.log(`  Entidad sin tabla, anotada: ${table}. ${reason}`);
  return [];
}

const errors = await main();
errors.forEach((line) => console.error(line));
process.exitCode = errors.length ? 1 : 0;
