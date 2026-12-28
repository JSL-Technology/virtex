import type { PostgresConnectionOptions } from 'typeorm/driver/postgres/PostgresConnectionOptions';
import type { Environment } from '../config/environment';
import { pemOf } from '../shared/utils/pem-source';

/** Who a process is to PostgreSQL: the application, or the owner of the schema, which migrates it. */
type DatabaseRole = 'application' | 'owner';

/**
 * Where PostgreSQL is and how to reach it, for whoever opens a connection: the API and the
 * migrations. They carry the same credentials and get the same protection: with TLS, the
 * certificate of the server is checked unless somebody turned that off by name.
 *
 * `ENABLE ROW LEVEL SECURITY` does not apply to the owner of a table, so an API connected as the
 * owner ignores the isolation between companies; creating tables and policies takes being the
 * owner. They are two roles for two jobs. An installation that did not declare the second one
 * migrates with the first.
 */
export function databaseConnection(config: Environment, role: DatabaseRole = 'application') {
  const owner = role === 'owner';
  return {
    type: 'postgres',
    host: config.get('DB_HOST'),
    port: config.get('DB_PORT'),
    username: (owner && config.get('DB_MIGRATION_USERNAME')) || config.get('DB_USERNAME'),
    password: (owner && config.get('DB_MIGRATION_PASSWORD')) || config.get('DB_PASSWORD'),
    database: config.get('DB_NAME'),
    logging: config.get('DB_LOGGING'),
    ssl: tls(config),
  } satisfies PostgresConnectionOptions;
}

function tls(config: Environment): false | { rejectUnauthorized: boolean; ca?: string } {
  if (!config.get('DB_SSL')) return false;
  const authority = config.get('DB_SSL_CA');
  return { rejectUnauthorized: config.get('DB_SSL_REJECT_UNAUTHORIZED'), ...(authority ? { ca: pemOf(authority) } : {}) };
}
