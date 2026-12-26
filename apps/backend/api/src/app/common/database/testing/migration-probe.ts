import { DataSource, MigrationInterface } from 'typeorm';
import { sessionStartupOptions } from '../session-declarations';

/**
 * A database of its own for a suite that takes a migration down and up again.
 *
 * Doing that on the shared test database holds exclusive locks on the tables the migration alters
 * for as long as the suite runs, and every suite running beside it waits on them until its hooks
 * time out. Here the suite gets a fresh database, migrated in timestamp order up to (not including)
 * `before`, and drops it when done — the same way `verify:upgrade-path` builds its probe.
 */
export interface MigrationProbe {
  dataSource: DataSource;
  /** Closes the connection and drops the database. */
  drop(): Promise<void>;
}

/**
 * The database as it stands just before `underTest`: every migration older than it, in order.
 *
 * The suite names the migration, not a timestamp. A timestamp written by hand stayed behind when
 * migrations were renumbered on integrating another branch, and the probe then skipped every
 * migration in between — the one under test ran on a schema it was never written for, and failed
 * for a reason that was not its own (`function virtex_let_owner_maintain() does not exist`).
 */
export async function openMigrationProbe(label: string, underTest: MigrationInterface): Promise<MigrationProbe> {
  const before = stampOf(underTest);
  const name = `virtex_probe_${label}_${process.pid}_${Date.now()}`.toLowerCase().replace(/[^a-z0-9_]/g, '_');
  await withAdmin((admin) => admin.query(`CREATE DATABASE "${name}"`));

  const dataSource = new DataSource({
    type: 'postgres',
    host: process.env['DB_HOST'],
    port: Number(process.env['DB_PORT'] ?? 5432),
    username: process.env['DB_USERNAME'],
    password: process.env['DB_PASSWORD'] || undefined,
    database: name,
    synchronize: false,
    logging: false,
    entities: [`${__dirname}/../../../**/*.entity.{js,ts}`],
    migrations: [`${__dirname}/../../../database/migrations/*.{js,ts}`],
    extra: { options: sessionStartupOptions() },
  });
  try {
    await dataSource.initialize();
    // The two bookkeeping tables `runMigrations()` would create; migrations are applied one by one.
    await dataSource.query(`CREATE TABLE "migrations" ("id" SERIAL PRIMARY KEY, "timestamp" bigint NOT NULL, "name" varchar NOT NULL)`);
    await dataSource.query(
      `CREATE TABLE "typeorm_metadata" ("type" varchar NOT NULL, "database" varchar, "schema" varchar, "table" varchar, "name" varchar, "value" text)`,
    );
    const ordered = [...dataSource.migrations].filter((m) => stampOf(m) < before).sort((x, y) => stampOf(x) - stampOf(y));
    for (const migration of ordered) {
      const runner = dataSource.createQueryRunner();
      await runner.startTransaction();
      try {
        await migration.up(runner);
        await runner.query(`INSERT INTO "migrations"("timestamp", "name") VALUES ($1, $2)`, [stampOf(migration), nameOf(migration)]);
        await runner.commitTransaction();
      } catch (error) {
        await runner.rollbackTransaction();
        throw new Error(`${nameOf(migration)}: ${(error as Error).message}`);
      } finally {
        await runner.release();
      }
    }
  } catch (error) {
    await dropDatabase(dataSource, name);
    throw error;
  }
  return { dataSource, drop: () => dropDatabase(dataSource, name) };
}

function nameOf(migration: MigrationInterface): string {
  return migration.name ?? migration.constructor.name;
}

/** TypeORM reads the timestamp from the class name; so does this. */
function stampOf(migration: MigrationInterface): number {
  const digits = /(\d{13,})$/.exec(nameOf(migration));
  if (!digits) throw new Error(`migration "${nameOf(migration)}" does not end in its timestamp`);
  return Number(digits[1]);
}

async function dropDatabase(dataSource: DataSource, name: string): Promise<void> {
  if (dataSource.isInitialized) await dataSource.destroy();
  await withAdmin((admin) => admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`));
}

/** A connection to the server's `postgres` database, where databases are created and dropped. */
async function withAdmin<T>(work: (admin: DataSource) => Promise<T>): Promise<T> {
  const admin = new DataSource({
    type: 'postgres',
    host: process.env['DB_HOST'],
    port: Number(process.env['DB_PORT'] ?? 5432),
    username: process.env['DB_USERNAME'],
    password: process.env['DB_PASSWORD'] || undefined,
    database: 'postgres',
    logging: false,
    extra: { options: sessionStartupOptions() },
  });
  await admin.initialize();
  try {
    return await work(admin);
  } finally {
    await admin.destroy();
  }
}
