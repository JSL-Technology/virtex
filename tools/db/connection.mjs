/**
 * The connection of the tools that act on the schema: as its owner, with the same settings as
 * `apps/backend/api/src/app/database/data-source.ts`.
 */
import { readFileSync } from 'node:fs';
import pg from 'pg';

const bool = (value, fallback = false) =>
  value === undefined ? fallback : value.toLowerCase() === 'true';

const ssl = bool(process.env.DB_SSL)
  ? {
      rejectUnauthorized: bool(process.env.DB_SSL_REJECT_UNAUTHORIZED, true),
      // The path of the PEM or the PEM itself, as `pem-source.ts` takes it for the API.
      ...(process.env.DB_SSL_CA
        ? { ca: process.env.DB_SSL_CA.includes('-----BEGIN CERTIFICATE-----') ? process.env.DB_SSL_CA : readFileSync(process.env.DB_SSL_CA, 'utf8') }
        : {}),
    }
  : false;

export const ownerConnection = () =>
  new pg.Client({
    host: process.env.DB_HOST || 'localhost',
    port: Number.parseInt(process.env.DB_PORT || '5432', 10),
    user: process.env.DB_MIGRATION_USERNAME || process.env.DB_USERNAME || 'postgres',
    password: process.env.DB_MIGRATION_PASSWORD || process.env.DB_PASSWORD || 'postgres',
    database: process.env.DB_NAME || 'erp',
    ssl,
  });
