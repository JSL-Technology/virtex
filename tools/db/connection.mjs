/**
 * The database a repository tool works on, from the same settings as
 * `apps/backend/api/src/app/database/data-source.ts`: the DB_* variables of the environment or of `.env`.
 */
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import pg from 'pg';

const bool = (value, fallback = false) => (value === undefined ? fallback : value.toLowerCase() === 'true');

/** A client that is not connected yet: whoever asks for it opens and closes it. */
export function databaseClient(env = process.env) {
  const ssl = bool(env.DB_SSL)
    ? {
        rejectUnauthorized: bool(env.DB_SSL_REJECT_UNAUTHORIZED, true),
        ...(env.DB_SSL_CA ? { ca: readFileSync(env.DB_SSL_CA).toString() } : {}),
      }
    : false;
  return new pg.Client({
    host: env.DB_HOST || 'localhost',
    port: Number.parseInt(env.DB_PORT || '5432', 10),
    user: env.DB_MIGRATION_USERNAME || env.DB_USERNAME || 'postgres',
    password: env.DB_MIGRATION_PASSWORD || env.DB_PASSWORD || 'postgres',
    database: env.DB_NAME || 'erp',
    ssl,
  });
}
