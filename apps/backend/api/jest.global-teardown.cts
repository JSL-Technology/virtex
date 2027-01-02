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
 * The people and the signups too (F-43b). Deleting a company did not delete its people: a person's
 * home is ON DELETE SET NULL and a membership cascades, so every suite that deleted its companies
 * left their people, and virtex_test held 980 accounts nobody could sign in to a company with.
 * `deleteTestOrganizations` takes them with their companies now, and `deleteTestPeople` the ones a
 * suite made outside any company. A person left is named by the pattern of their mailbox (`inv-…`,
 * `person-…`), which says which suite made them.
 *
 * It assumes one run per database at a time, as CI has. Two runs sharing one database at the same
 * moment would each see the other's companies, which are not left behind yet.
 */
module.exports = async function globalTeardown(): Promise<void> {
  // No database, no suite that could create a company (`jest.global-setup.cts`).
  const state = testRunState();
  const before = state.virtexCompaniesBeforeRun;
  if (!before) return;

  const client = testDatabaseClient();
  await client.connect();
  try {
    const companies = await client.query<{ id: string; legal_name: string }>(
      `SELECT id, legal_name FROM organizations WHERE NOT (id = ANY($1::uuid[])) ORDER BY created_at`,
      [before],
    );
    const people = await client.query<{ email: string }>(
      `SELECT email FROM users WHERE NOT (id = ANY($1::uuid[])) ORDER BY created_at`,
      [state.virtexPeopleBeforeRun ?? []],
    );
    const signups = await client.query<{ email: string }>(
      `SELECT email FROM pending_registrations WHERE NOT (id = ANY($1::uuid[])) ORDER BY created_at`,
      [state.virtexSignupsBeforeRun ?? []],
    );
    const found =
      companies.rows.length + people.rows.length + signups.rows.length;
    if (found === 0) return;

    const lines: string[] = [
      `This run left ${companies.rows.length} compan${companies.rows.length === 1 ? 'y' : 'ies'}, ` +
        `${people.rows.length} person(s) and ${signups.rows.length} signup(s) behind in ${process.env['DB_NAME']} (F-31, F-43b).`,
    ];
    if (companies.rows.length) {
      lines.push(
        'Each suite deletes every company it creates (deleteTestOrganizations, then close once). By label:',
        ...byPattern(
          companies.rows.map((row) =>
            row.legal_name.replace(/\s*\d{10,}(-[a-z0-9]+)?$/, ''),
          ),
        ),
      );
    }
    if (people.rows.length) {
      lines.push(
        'Their people go with them; a person made outside them goes with deleteTestPeople. By mailbox:',
        ...byPattern(people.rows.map((row) => mailboxPattern(row.email))),
      );
    }
    if (signups.rows.length) {
      lines.push(
        'Every signup a suite opens is completed or deleted. By mailbox:',
        ...byPattern(signups.rows.map((row) => mailboxPattern(row.email))),
      );
    }
    throw new Error(lines.join('\n'));
  } finally {
    await client.end();
  }
};

/** `inv-1767348000000-x7k2qp@example.test` → `inv-…@example.test`: the suite, not the run. */
function mailboxPattern(email: string): string {
  return email.replace(/^([a-z]+)[^@]*@/i, '$1-…@');
}

function byPattern(labels: string[]): string[] {
  const counts = new Map<string, number>();
  for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1);
  return [...counts].map(([label, count]) => `    «${label}» ×${count}`);
}
