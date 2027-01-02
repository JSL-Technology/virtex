import type { Client as PgClient } from 'pg';

// Loaded by Node itself, which strips the types of a `.cts` file but not its module syntax: hence
// `require` and `module.exports` (as `jest.global-setup.cts` and `jest.global-teardown.cts`).
const { Client } = require('pg') as typeof import('pg');

/**
 * A connection to the database the integration suites use, as the administrator they connect as
 * (`common/database/testing/integration-db.ts`), for what runs once around the whole run.
 */
function testDatabaseClient(): PgClient {
  return new Client({
    host: process.env['DB_HOST'],
    port: Number(process.env['DB_PORT'] ?? 5432),
    user: process.env['DB_USERNAME'],
    password: process.env['DB_PASSWORD'] || undefined,
    database: process.env['DB_NAME'],
  });
}

/**
 * What the run found before its first suite, kept on `globalThis`: Jest runs `globalSetup` and
 * `globalTeardown` in the same process, and documents a global set by the first as readable by the
 * second (and by no test suite).
 */
interface TestRunState {
  virtexCompaniesBeforeRun?: string[];
  /** The people and the open signups there before the first suite (F-43b). */
  virtexPeopleBeforeRun?: string[];
  virtexSignupsBeforeRun?: string[];
}

function testRunState(): TestRunState {
  return globalThis as TestRunState;
}

module.exports = { testDatabaseClient, testRunState };
