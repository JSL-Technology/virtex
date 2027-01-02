import { randomUUID } from 'node:crypto';
import { DataSource, QueryRunner } from 'typeorm';
import { createTestOrganization, describeWithDb } from '../../common/database/testing/integration-db';
import { MigrationProbe, openMigrationProbe } from '../../common/database/testing/migration-probe';
import { NumberingOnlyOnTheSeries1790202500000 } from '../../database/migrations/1790202500000-NumberingOnlyOnTheSeries';

/**
 * Documents are numbered by their series and nothing else (NumberingOnlyOnTheSeries1790202500000).
 * Up retires the previous version's views, triggers and second key without renumbering anything;
 * down puts them back, each counter keyed as the trigger had keyed it.
 *
 * Runs on a database of its own, migrated to just before this migration: the counters are written
 * there with the layer in place, as they were, and the migration runs forward, back and forward again.
 */
// AUDIT-005: administrator by design — migrates a database of its own forward and back, as the schema owner does on deploy.
describeWithDb('NumberingOnlyOnTheSeries migration', () => {
  jest.setTimeout(120_000);

  const UNSCOPED = '00000000-0000-0000-0000-000000000000';
  const PURCHASE_ORDERS = '00000000-0000-4000-8000-000000000003';
  let probe: MigrationProbe;
  let ds: DataSource;
  let q: QueryRunner;
  let org: string;
  const journal = randomUUID();
  const migration = new NumberingOnlyOnTheSeries1790202500000();

  const series = async (type: string, scope: string, prefix: string, pattern: string, reset: 'NEVER' | 'YEARLY') =>
    (
      await q.query(
        `INSERT INTO number_series (organization_id, document_type, scope_id, prefix, pattern, reset_policy)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [org, type, scope, prefix, pattern, reset],
      )
    )[0].id as string;
  const counters = () =>
    q.query(
      `SELECT s.document_type AS "type", c.period, c.last_number::int AS "last"
         FROM number_series_counters c JOIN number_series s ON s.id = c.series_id
        WHERE c.organization_id = $1 ORDER BY 1, 2`,
      [org],
    );
  const keys = () =>
    q.query(
      `SELECT s.document_type AS "type", c.period, c.legacy_scope_id AS "key"
         FROM number_series_counters c JOIN number_series s ON s.id = c.series_id
        WHERE c.organization_id = $1 ORDER BY 1, 2`,
      [org],
    );

  beforeAll(async () => {
    probe = await openMigrationProbe('numbering_only_on_the_series', migration);
    ds = probe.dataSource;
    org = await createTestOrganization(ds, 'QA-numbering-contraction');
    q = ds.createQueryRunner();
    await q.startTransaction();
  });

  afterAll(async () => {
    if (q?.isTransactionActive) await q.rollbackTransaction();
    await q?.release();
    await probe?.drop();
  });

  let before: unknown[];
  let keyedBefore: unknown[];

  it('up keeps every counter where it was, and leaves the series as the only way to a number', async () => {
    // Written with the layer in place: its triggers open the sales counter and key every counter.
    await series('CUSTOMER_INVOICE', UNSCOPED, 'FAC', '{prefix}{number:8}', 'NEVER');
    const orders = await series('PURCHASE_ORDER', UNSCOPED, 'PO', '{prefix}-{year}-{number:6}', 'YEARLY');
    const entries = await series('JOURNAL_ENTRY', journal, 'DG', '{prefix}-{year}-{number:6}', 'YEARLY');
    await q.query(`INSERT INTO number_series_counters (series_id, period, organization_id, last_number) VALUES ($1, 2026, $3, 7), ($2, 2026, $3, 12)`, [
      orders,
      entries,
      org,
    ]);
    await q.query(`UPDATE number_series_counters SET last_number = 41 WHERE organization_id = $1 AND period = 0`, [org]);
    // Written before the deploy, these rows were committed, and their same-tenant checks ran then:
    // they run here. A migration runs in a transaction of its own (migrationsTransactionMode 'each').
    await q.query(`SET CONSTRAINTS ALL IMMEDIATE`);
    before = await counters();
    keyedBefore = await keys();
    expect(keyedBefore).toEqual([
      { type: 'CUSTOMER_INVOICE', period: 0, key: null },
      { type: 'JOURNAL_ENTRY', period: 2026, key: journal },
      { type: 'PURCHASE_ORDER', period: 2026, key: PURCHASE_ORDERS },
    ]);

    await migration.up(q);

    expect(await counters()).toEqual(before);
    expect(
      await q.query(
        `SELECT to_regclass('public.document_sequences') AS "sales", to_regclass('public.journal_entry_sequences') AS "others",
                to_regtype('public.document_sequences_type_enum') AS "kind",
                (SELECT count(*)::int FROM pg_proc WHERE proname IN ('virtex_number_series_counter_keys', 'virtex_number_series_opens_counter',
                  'virtex_document_sequences_insert', 'virtex_document_sequences_update')) AS "functions",
                (SELECT count(*)::int FROM information_schema.columns WHERE table_name = 'number_series_counters' AND column_name = 'legacy_scope_id') AS "key"`,
      ),
    ).toEqual([{ sales: null, others: null, kind: null, functions: 0, key: 0 }]);
  });

  it('down keys every counter again as the trigger had, and the views read the same numbers', async () => {
    await migration.down(q);

    expect(await counters()).toEqual(before);
    expect(await keys()).toEqual(keyedBefore);
    expect(await q.query(`SELECT type::text, "nextNumber"::int AS "next" FROM document_sequences WHERE organization_id = $1`, [org])).toEqual([
      { type: 'CUSTOMER_INVOICE', next: 42 },
    ]);
    expect(
      await q.query(`SELECT journal_id AS "scope", year, last_number::int AS "last" FROM journal_entry_sequences WHERE organization_id = $1 ORDER BY 1`, [
        org,
      ]),
    ).toEqual(
      [
        { scope: PURCHASE_ORDERS, year: 2026, last: 7 },
        { scope: journal, year: 2026, last: 12 },
      ].sort((a, b) => (a.scope < b.scope ? -1 : 1)),
    );
  });

  it('up again: the same counters, and nothing of the layer', async () => {
    await migration.up(q);
    expect(await counters()).toEqual(before);
    expect(await q.query(`SELECT to_regclass('public.document_sequences') AS "sales"`)).toEqual([{ sales: null }]);
  });
});
