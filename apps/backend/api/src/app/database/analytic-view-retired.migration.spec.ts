import { DataSource, QueryRunner } from 'typeorm';
import { createTestOrganization, describeWithDb } from '../common/database/testing/integration-db';
import { MigrationProbe, openMigrationProbe } from '../common/database/testing/migration-probe';
import { AnalyticViewRetired1790202900000 } from './migrations/1790202900000-AnalyticViewRetired';

/**
 * The analytical cube is `analytical_ledger_facts` and nothing else (AnalyticViewRetired1790202900000).
 * Up drops `analytical_report_data`, the view kept for the previous version; down puts it back over the
 * facts, with the caller's row security and a column for every dimension the installation has.
 *
 * Runs on a database of its own, migrated to just before this migration: an entry is posted and
 * committed there, so the database writes its facts, and the migration runs forward, back and forward
 * again, each step in a transaction of its own as TypeORM runs it.
 */
// AUDIT-005: administrator by design — migrates a database of its own forward and back, as the schema owner does on deploy.
describeWithDb('AnalyticViewRetired migration', () => {
  jest.setTimeout(120_000);

  let probe: MigrationProbe;
  let ds: DataSource;
  let q: QueryRunner;
  let org: string;
  const migration = new AnalyticViewRetired1790202900000();
  const one = async (sql: string, params: unknown[]) => (await q.query(sql, params))[0].id as string;

  const committed = async (work: () => Promise<unknown>) => {
    await q.startTransaction();
    try {
      await work();
      await q.commitTransaction();
    } catch (error) {
      await q.rollbackTransaction();
      throw error;
    }
  };
  const facts = () =>
    q.query(
      `SELECT "account_code", "debit", "credit", "dimensions" FROM "analytical_ledger_facts" WHERE "organization_id" = $1 ORDER BY "account_code"`,
      [org],
    );
  /** Every view that reads the facts: a way into the cube besides the table and its policy. */
  const viewsOverTheFacts = async () =>
    (
      await q.query(
        `SELECT coalesce(array_agg(DISTINCT v."relname"::text), '{}') AS "views"
           FROM pg_depend d
           JOIN pg_rewrite r ON r."oid" = d."objid"
           JOIN pg_class v ON v."oid" = r."ev_class"
          WHERE d."classid" = 'pg_rewrite'::regclass AND d."refobjid" = 'analytical_ledger_facts'::regclass
            AND v."oid" <> 'analytical_ledger_facts'::regclass`,
      )
    )[0].views as string[];

  beforeAll(async () => {
    probe = await openMigrationProbe('analytic_view_retired', migration);
    ds = probe.dataSource;
    org = await createTestOrganization(ds, 'QA-analytic-view-retired');
    q = ds.createQueryRunner();
  });

  afterAll(async () => {
    await q?.release();
    await probe?.drop();
  });

  let before: unknown[];

  it('up leaves the facts as they were, and no view reads them', async () => {
    await committed(async () => {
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
          [entry, accountId, debit, credit, JSON.stringify({ centro_de_costo: 'Norte' })],
        );
        await q.query(`INSERT INTO journal_entry_line_valuations (journal_entry_line_id, ledger_id, debit, credit) VALUES ($1, $2, $3, $4)`, [
          line,
          ledger,
          debit,
          credit,
        ]);
      }
      await q.query(`UPDATE journal_entries SET status = 'Posted' WHERE id = $1`, [entry]);
    });
    before = await facts();
    expect(before).toEqual([
      { account_code: '1101', debit: '250.00', credit: '0.00', dimensions: { centro_de_costo: 'Norte' } },
      { account_code: '4101', debit: '0.00', credit: '250.00', dimensions: { centro_de_costo: 'Norte' } },
    ]);
    expect(await viewsOverTheFacts()).toEqual(['analytical_report_data']);

    await committed(() => migration.up(q));

    expect(await facts()).toEqual(before);
    expect(await viewsOverTheFacts()).toEqual([]);
    expect(await q.query(`SELECT to_regclass('public.analytical_report_data') AS "view"`)).toEqual([{ view: null }]);
  });

  it("down puts the view back over the facts: the caller's row security, every dimension a column", async () => {
    await committed(() => migration.down(q));

    const [view] = await q.query(`SELECT c.relkind AS "kind", c.reloptions AS "options" FROM pg_class c WHERE c.relname = 'analytical_report_data'`);
    expect(view).toEqual({ kind: 'v', options: ['security_invoker=true'] });
    expect(
      await q.query(
        `SELECT "account_code", "centro_de_costo", "year", "debit" FROM analytical_report_data WHERE organization_id = $1 ORDER BY "account_code"`,
        [org],
      ),
    ).toEqual([
      { account_code: '1101', centro_de_costo: 'Norte', year: '2026', debit: '250.00' },
      { account_code: '4101', centro_de_costo: 'Norte', year: '2026', debit: '0.00' },
    ]);
    const [{ app }] = await q.query(`SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'virtex_app') AS "app"`);
    if (app) {
      expect(await q.query(`SELECT has_table_privilege('virtex_app', 'analytical_report_data', 'SELECT') AS "reads"`)).toEqual([{ reads: true }]);
    }
  });

  it('up again: the same facts, and no view over them', async () => {
    await committed(() => migration.up(q));
    expect(await facts()).toEqual(before);
    expect(await viewsOverTheFacts()).toEqual([]);
  });
});
