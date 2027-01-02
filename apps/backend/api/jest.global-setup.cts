const { testDatabaseClient, testRunState } =
  require('./jest.test-database.cts') as {
    testDatabaseClient: () => import('pg').Client;
    testRunState: () => {
      virtexCompaniesBeforeRun?: string[];
      virtexPeopleBeforeRun?: string[];
      virtexSignupsBeforeRun?: string[];
    };
  };

/**
 * Runs once before the whole backend test run.
 *
 * ## Why it exists
 *
 * The integration suites — the ones that prove the ledger's invariants, the period close, the
 * audit adjustment — guard themselves with `DB_AVAILABLE ? describe : describe.skip`, so a machine
 * with no Postgres skips them and still reports a green run. That is correct for a contributor who
 * only touched a stylesheet, but dangerous when it hides that the very tests protecting
 * double-entry integrity did not run. The suite was silent about it.
 *
 * This makes it loud: a single, unmissable banner naming what was skipped and how to run it. CI
 * sets `DB_HOST`/`DB_NAME`, so there the banner never appears and every suite runs for real.
 */
module.exports = async function globalSetup(): Promise<void> {
  const dbAvailable = Boolean(process.env['DB_HOST'] && process.env['DB_NAME']);
  if (dbAvailable) {
    // Every company, person and signup there before the first suite, for
    // `jest.global-teardown.cts`: one there at the end and not before was left behind by the run
    // (F-31 for the companies, F-43b for the people and signups).
    const state = testRunState();
    const before = await idsNow();
    state.virtexCompaniesBeforeRun = before.companies;
    state.virtexPeopleBeforeRun = before.people;
    state.virtexSignupsBeforeRun = before.signups;
    return;
  }

  const banner = [
    '',
    '  ┌───────────────────────────────────────────────────────────────────────────┐',
    '  │  ⚠  No database configured (DB_HOST / DB_NAME unset).                       │',
    '  │     Integration suites — ledger integrity, period close, reconciliation,   │',
    '  │     invoicing — will be SKIPPED, not run. A green result does not cover     │',
    '  │     them.                                                                   │',
    '  │                                                                             │',
    '  │     Run them locally with a throwaway database:                             │',
    '  │       docker compose -f docker-compose.test.yml up -d                       │',
    '  │       DB_HOST=localhost DB_NAME=virtex_test DB_USERNAME=postgres \\         │',
    '  │         DB_PASSWORD=postgres npx nx test api                                │',
    '  └───────────────────────────────────────────────────────────────────────────┘',
    '',
  ].join('\n');

  // eslint-disable-next-line no-console
  console.warn(banner);
};

async function idsNow(): Promise<{
  companies: string[];
  people: string[];
  signups: string[];
}> {
  const client = testDatabaseClient();
  await client.connect();
  try {
    const ids = async (table: string) =>
      (await client.query<{ id: string }>(`SELECT id FROM ${table}`)).rows.map(
        (row) => row.id,
      );
    return {
      companies: await ids('organizations'),
      people: await ids('users'),
      signups: await ids('pending_registrations'),
    };
  } finally {
    await client.end();
  }
}
