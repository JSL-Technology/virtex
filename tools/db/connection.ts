import { Client } from 'pg';
import { processEnvironment } from '../../apps/backend/api/src/app/config/environment';
import { databaseConnection } from '../../apps/backend/api/src/app/database/connection';

/**
 * The connection of the tools that act on the schema: as its owner, with the settings the
 * migrations use. They run beside each other, in the same container and with the same variables.
 */
export function ownerConnection(): Client {
  const { host, port, username, password, database, ssl } = databaseConnection(processEnvironment(), 'owner');
  return new Client({ host, port, user: username, password, database, ssl });
}
