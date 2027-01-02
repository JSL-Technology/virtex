/**
 * The previous version's boot gate, as a production deployment runs it, over this schema.
 *
 * A rollback starts the previous image over the schema this version left. Before it serves anything
 * that image runs its `TenantIsolationCheck`, which in a deployment ABORTS on what it does not
 * recognise: a table in a schema it does not declare, a table it has not classified. Its own probes
 * run in development, where the same findings are a warning, so `verify:previous-version` passed
 * while the previous image could not have started: this version had put the row-change trail in a
 * schema of its own (`audit.row_changes`), and that check stopped at boot with «tabla en un esquema
 * que la aplicación no declara».
 *
 * `previous-version.sh` copies this file into the previous version's tree and runs it there: the
 * import below is then that version's check, with its own classification. It connects as the
 * application role, which is how it runs in production, and with `NODE_ENV=production`.
 */
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { TenantIsolationCheck } from '../../../apps/backend/api/src/app/shared/tenancy/tenant-isolation.check';

async function main(): Promise<void> {
  process.env['NODE_ENV'] = 'production';
  const dataSource = new DataSource({
    type: 'postgres',
    host: process.env['DB_HOST'],
    port: Number(process.env['DB_PORT'] ?? 5432),
    username: process.env['DB_USERNAME'],
    password: process.env['DB_PASSWORD'] || undefined,
    database: process.env['DB_NAME'],
  });
  await dataSource.initialize();
  try {
    // Its configuration is read for one key, the first deploy's door, which a rollback never opens.
    const config = { get: (): undefined => undefined };
    await new TenantIsolationCheck(dataSource, config as never).onApplicationBootstrap();
    console.log(`  ✓ the previous version's boot gate passes, in production, as ${process.env['DB_USERNAME']}`);
  } catch (error) {
    console.error(`  ✗ the previous version would not start: ${(error as Error).message}`);
    process.exitCode = 1;
  } finally {
    await dataSource.destroy();
  }
}

void main();
