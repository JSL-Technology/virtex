import { DataSource, QueryRunner } from 'typeorm';
import { createTestOrganization, describeWithDb } from '../common/database/testing/integration-db';
import { MigrationProbe, openMigrationProbe } from '../common/database/testing/migration-probe';
import { AnalyticalLedgerFacts1790140800000 } from './migrations/1790140800000-AnalyticalLedgerFacts';

/**
 * AUDIT-003: the analytical cube becomes a table the database keeps current, and the name the
 * previous version reads — `analytical_report_data`, its dimensions as columns — stays, as a view
 * over the facts with the caller's row security.
 *
 * Runs on a database of its own, migrated to just before this migration: it posts an entry the
 * materialized view holds, runs the migration forward, back and forward again.
 */
// AUDIT-005: administrator by design — migrates a database of its own forward and back, as the schema owner does on deploy.
describeWithDb('AnalyticalLedgerFacts migration', () => {
  jest.setTimeout(120_000);

  let probe: MigrationProbe;
  let ds: DataSource;
  let q: QueryRunner;
  let org: string;
  const migration = new AnalyticalLedgerFacts1790140800000();
  const one = async (sql: string, params: unknown[]) => (await q.query(sql, params))[0].id as string;

  beforeAll(async () => {
    probe = await openMigrationProbe('analytical_ledger_facts', migration);
    ds = probe.dataSource;
    org = await createTestOrganization(ds, 'QA-audit003-migration');
    q = ds.createQueryRunner();
    await q.startTransaction();

    const ledger = await one(`INSERT INTO ledgers (organization_id, name, currency, is_default) VALUES ($1, 'Principal', 'DOP', true) RETURNING id`, [org]);
    const journal = await one(`INSERT INTO journals (organization_id, code, name, type) VALUES ($1, 'GENERAL', 'Diario general', 'GENERAL') RETURNING id`, [org]);
    const account = async (code: string, type: string, category: string, nature: string) => {
      const id = await one(
        `INSERT INTO accounts (organization_id, code, name, type, category, nature, "isPostable", version, effective_from)
         VALUES ($1, $2, '{"es":"Cuenta"}'::jsonb, $3, $4, $5, true, 1, '2000-01-01') RETURNING id`,
        [org, code, type, category, nature],
      );
      await q.query(`INSERT INTO account_segments (account_id, "order", value) VALUES ($1, 1, $2)`, [id, code]);
      return id;
    };
    const cash = await account('1101', 'ASSET', 'CURRENT_ASSET', 'DEBIT');
    const sales = await account('4101', 'REVENUE', 'OPERATING_REVENUE', 'CREDIT');
    // A dimension the installation has, though no rebuild of the materialized view ever added it:
    // the rebuild failed for the application role («must be owner»).
    await q.query(`INSERT INTO dimensions (organization_id, name) VALUES ($1, 'Centro de Costo')`, [org]);

    const entry = await one(
      `INSERT INTO journal_entries (organization_id, ledger_id, journal_id, date, description, status)
       VALUES ($1, $2, $3, DATE '2026-03-15', 'QA analítica', 'Draft') RETURNING id`,
      [org, ledger, journal],
    );
    for (const [accountId, debit, credit] of [
      [cash, 250, 0],
      [sales, 0, 250],
    ] as const) {
      const line = await one(
        `INSERT INTO journal_entry_lines (journal_entry_id, account_id, debit, credit, dimensions) VALUES ($1, $2, $3, $4, $5::jsonb) RETURNING id`,
        [entry, accountId, debit, credit, JSON.stringify({ 'Centro de Costo': 'Norte' })],
      );
      await q.query(`INSERT INTO journal_entry_line_valuations (journal_entry_line_id, ledger_id, debit, credit) VALUES ($1, $2, $3, $4)`, [
        line,
        ledger,
        debit,
        credit,
      ]);
    }
    await q.query(`UPDATE journal_entries SET status = 'Posted' WHERE id = $1`, [entry]);
    await q.query(`REFRESH MATERIALIZED VIEW "analytical_report_data"`);
  });

  afterAll(async () => {
    if (q?.isTransactionActive) await q.rollbackTransaction();
    await q?.release();
    await probe?.drop();
  });

  const asThePreviousVersionReads = () =>
    q.query(
      `SELECT ard.account_code, ard.year, ard.quarter, SUM(ard.debit) AS "debit", SUM(ard.credit) AS "credit"
         FROM analytical_report_data ard
        WHERE ard.organization_id = $1 AND ard.date BETWEEN '2026-01-01' AND '2026-12-31'
        GROUP BY ard.account_code, ard.year, ard.quarter ORDER BY ard.account_code`,
      [org],
    );

  let before: unknown[];

  it('up: the name the previous version reads gives what the materialized view gave, from the facts, under row security', async () => {
    before = await asThePreviousVersionReads();
    expect(before).toEqual([
      { account_code: '1101', year: '2026', quarter: '1', debit: '250.00', credit: '0.00' },
      { account_code: '4101', year: '2026', quarter: '1', debit: '0.00', credit: '250.00' },
    ]);

    await migration.up(q);

    expect(await asThePreviousVersionReads()).toEqual(before);
    const [view] = await q.query(
      `SELECT c.relkind AS "kind", c.reloptions AS "options" FROM pg_class c WHERE c.relname = 'analytical_report_data'`,
    );
    expect(view).toEqual({ kind: 'v', options: ['security_invoker=true'] });
  });

  it('up: every dimension of the installation is a column, read from the key the facts hold it under', async () => {
    const rows = await q.query(
      `SELECT centro_de_costo, SUM(debit) AS "debit" FROM analytical_report_data WHERE organization_id = $1 GROUP BY centro_de_costo`,
      [org],
    );
    expect(rows).toEqual([{ centro_de_costo: 'Norte', debit: '250.00' }]);
  });

  it('down: the materialized view comes back with the same rows, and forward again', async () => {
    // A real run commits between the two; here the backfill's deferred checks run now.
    await q.query('SET CONSTRAINTS ALL IMMEDIATE');
    await q.query('SET CONSTRAINTS ALL DEFERRED');
    await migration.down(q);
    const [kind] = await q.query(`SELECT relkind AS "kind" FROM pg_class WHERE relname = 'analytical_report_data'`);
    expect(kind).toEqual({ kind: 'm' });
    expect(await asThePreviousVersionReads()).toEqual(before);

    await migration.up(q);
    expect(await asThePreviousVersionReads()).toEqual(before);
  });
});
