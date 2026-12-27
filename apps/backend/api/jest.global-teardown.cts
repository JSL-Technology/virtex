const { testDatabaseClient, testRunState } =
  require('./jest.test-database.cts') as {
    testDatabaseClient: () => import('pg').Client;
    testRunState: () => { virtexCompaniesBeforeRun?: string[] };
  };

/**
 * Runs once after the whole backend test run, and fails it if a suite left companies behind (F-31).
 *
 * ## Why it exists
 *
 * A suite that creates companies and forgets to delete one does not fail: nothing it checks can
 * tell. The company is still there in the next run, and every run adds more. By 2026-12-27,
 * virtex_test had 2 276 of them. `procurement.spec.ts` created one per test and never deleted any
 * (350 «PU»). Three suites called `dropTestOrganization` twice: the first call closes the data
 * source, so the second deleted nothing (8 «fiscal-other», 10 «analytics-b», 17 «uow-b»).
 *
 * What is left behind is not inert:
 *   - it keeps its identifiers, so the next run cannot create a company with them (F-30);
 *   - every job that walks all companies (reminders, the receptor's lookup by RNC, the closings due)
 *     walks those as well, and a test of such a job sees companies it did not make;
 *   - the database grows with every run, and so does each run's time.
 *
 * `jest.global-setup.cts` notes every company there before the first suite. Here, a company there
 * now and not then was left behind by this run. The error names each one with its label
 * (`createTestOrganization` writes the label first), which says which suite to fix. The ids, not
 * the creation time: a suite may date a company back (`overview.spec.ts` makes one a year old), and
 * it is still the run's.
 *
 * It assumes one run per database at a time, as CI has. Two runs sharing one database at the same
 * moment would each see the other's companies, which are not left behind yet.
 */
module.exports = async function globalTeardown(): Promise<void> {
  // No database, no suite that could create a company (`jest.global-setup.cts`).
  const before = testRunState().virtexCompaniesBeforeRun;
  if (!before) return;

  const client = testDatabaseClient();
  await client.connect();
  try {
    const { rows } = await client.query<{ id: string; legal_name: string }>(
      `SELECT id, legal_name FROM organizations WHERE NOT (id = ANY($1::uuid[])) ORDER BY created_at`,
      [before],
    );
    if (rows.length === 0) return;
    const byLabel = new Map<string, number>();
    for (const row of rows) {
      const label = row.legal_name.replace(/\s*\d{10,}(-[a-z0-9]+)?$/, '');
      byLabel.set(label, (byLabel.get(label) ?? 0) + 1);
    }
    const lines = [...byLabel].map(
      ([label, count]) => `    «${label}» ×${count}`,
    );
    throw new Error(
      [
        `This run left ${rows.length} compan${rows.length === 1 ? 'y' : 'ies'} behind in ${process.env['DB_NAME']} (F-31).`,
        'Each suite deletes every company it creates (deleteTestOrganizations, then close once). By label:',
        ...lines,
      ].join('\n'),
    );
  } finally {
    await client.end();
  }
};
