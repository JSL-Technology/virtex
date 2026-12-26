import { DataSource } from 'typeorm';
import { sessionStartupOptions } from '../../../apps/backend/api/src/app/common/database/session-declarations';

/**
 * A connection as the platform's operator, for what only the operator does: change a tenant's
 * state in the control plane, grant a platform role. The application role may do neither.
 *
 * Named in the environment (`CONTROL_PLANE_OPERATOR_USERNAME` / `CONTROL_PLANE_OPERATOR_PASSWORD`),
 * on the application's database. Without it the verifier runs as the owner and is its own
 * operator: `db` is the application's data source and `own` is false.
 */
export async function operatorConnection(app: DataSource): Promise<{ db: DataSource; own: boolean }> {
  const username = process.env['CONTROL_PLANE_OPERATOR_USERNAME'];
  if (!username) return { db: app, own: false };
  const options = app.options as { host?: string; port?: number; database?: string };
  const db = new DataSource({
    type: 'postgres',
    host: options.host,
    port: options.port,
    database: options.database,
    username,
    password: process.env['CONTROL_PLANE_OPERATOR_PASSWORD'] || undefined,
    extra: { options: sessionStartupOptions() },
  });
  return { db: await db.initialize(), own: true };
}
