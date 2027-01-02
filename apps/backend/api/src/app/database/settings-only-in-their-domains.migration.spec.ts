import { DataSource, QueryRunner } from 'typeorm';
import { createTestOrganization, describeWithDb } from '../common/database/testing/integration-db';
import { MigrationProbe, openMigrationProbe } from '../common/database/testing/migration-probe';
import { SettingsOnlyInTheirDomains1790202600000 } from './migrations/1790202600000-SettingsOnlyInTheirDomains';
import { DOMAIN_COLUMNS, TABLES } from './migrations/support/previous-version-settings-1790140600000';

/**
 * Each setting lives in its domain's table and only there (SettingsOnlyInTheirDomains1790202600000).
 * Up retires the copy `organization_settings` kept for the previous version, and its triggers,
 * without changing a setting; down puts the copy back, holding each domain's value, kept in step again.
 *
 * Runs on a database of its own, migrated to just before this migration: the settings are written
 * and committed there with the copy in place, on either side, and the migration runs forward, back
 * and forward again, each step in a transaction of its own as TypeORM runs it
 * (migrationsTransactionMode 'each'), so the deferred checks run at each commit, as they do on a deploy.
 */
// AUDIT-005: administrator by design — migrates a database of its own forward and back, as the schema owner does on deploy.
describeWithDb('SettingsOnlyInTheirDomains migration', () => {
  jest.setTimeout(120_000);

  let probe: MigrationProbe;
  let ds: DataSource;
  let q: QueryRunner;
  let org: string;
  let excise: string;
  const migration = new SettingsOnlyInTheirDomains1790202600000();
  const copied = DOMAIN_COLUMNS.flatMap(([, columns]) => columns);

  /** Every domain's row of the company, as its table holds it; `updated_at` aside, which a sync write moves. */
  const domains = async () => {
    const rows: Record<string, unknown> = {};
    for (const table of TABLES) {
      const [row] = await q.query(`SELECT to_jsonb(d) - 'updated_at' AS "row" FROM "${table}" d WHERE d."organization_id" = $1`, [org]);
      rows[table] = row?.row ?? null;
    }
    return rows;
  };
  const left = () =>
    q.query(
      `SELECT (SELECT count(*)::int FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'organization_settings' AND column_name = ANY($1)) AS "columns",
              to_regtype('public.organization_settings_exchange_rate_type_enum') AS "kind",
              (SELECT count(*)::int FROM pg_proc WHERE proname = 'virtex_organization_settings_to_domains'
                  OR proname LIKE 'virtex\\_%\\_to\\_organization\\_settings') AS "functions",
              (SELECT count(*)::int FROM pg_constraint WHERE conrelid = 'organization_settings'::regclass
                  AND conname = 'FK_organization_settings_excise_tax_payable') AS "foreignKey"`,
      [copied],
    );

  /** One transaction, committed: the deferred checks of what it wrote run at its commit. */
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

  beforeAll(async () => {
    probe = await openMigrationProbe('settings_only_in_their_domains', migration);
    ds = probe.dataSource;
    org = await createTestOrganization(ds, 'QA-settings-contraction');
    q = ds.createQueryRunner();
  });

  afterAll(async () => {
    await q?.release();
    await probe?.drop();
  });

  let before: Record<string, unknown>;

  it('up keeps every setting in its domain, and leaves nothing of the copy', async () => {
    // Written with the copy in place, before the deploy: inserting the company's settings creates
    // each domain's row, and a change on either side reaches the other.
    await committed(async () => {
      await q.query(`INSERT INTO "organization_settings" ("organization_id", "base_currency") VALUES ($1, 'ARS')`, [org]);
      [{ id: excise }] = await q.query(
        `INSERT INTO "accounts" ("organization_id", "code", "name", "type", "category", "nature", "isPostable", "isActive", "version", "effective_from")
         VALUES ($1, '2105', '{"es":"Impuestos internos"}', 'LIABILITY', 'CURRENT_LIABILITY', 'CREDIT', true, true, 1, '2000-01-01') RETURNING "id"`,
        [org],
      );
      await q.query(`UPDATE "ledger_settings" SET "inflation_adjustment_policy" = 'YEAR_END', "exchange_rate_type" = 'SELL' WHERE "organization_id" = $1`, [org]);
      await q.query(`UPDATE "account_defaults" SET "default_excise_tax_payable_id" = $2 WHERE "organization_id" = $1`, [org, excise]);
      await q.query(`UPDATE "organization_settings" SET "collections_reminder_days" = '{-5,10}', "budget_tolerance_bps" = 250 WHERE "organization_id" = $1`, [org]);
    });
    before = await domains();
    expect(before).toMatchObject({
      ledger_settings: { inflation_adjustment_policy: 'YEAR_END', exchange_rate_type: 'SELL' },
      account_defaults: { default_excise_tax_payable_id: excise },
      collections_settings: { collections_reminder_days: [-5, 10] },
      budget_settings: { budget_tolerance_bps: 250 },
    });

    await committed(() => migration.up(q));

    expect(await domains()).toEqual(before);
    expect(await left()).toEqual([{ columns: 0, kind: null, functions: 0, foreignKey: 0 }]);
    // A domain's table is written with no trigger left to copy it into a column that is gone, and
    // the company's own settings stay.
    await q.query(`UPDATE "ledger_settings" SET "inflation_adjustment_policy" = 'NONE' WHERE "organization_id" = $1`, [org]);
    await q.query(`UPDATE "ledger_settings" SET "inflation_adjustment_policy" = 'YEAR_END' WHERE "organization_id" = $1`, [org]);
    expect(await q.query(`SELECT "base_currency" FROM "organization_settings" WHERE "organization_id" = $1`, [org])).toEqual([{ base_currency: 'ARS' }]);
  });

  it('down puts the copy back holding each domain\'s value, and keeps both sides in step again', async () => {
    await committed(() => migration.down(q));

    expect(await left()).toEqual([{ columns: copied.length, kind: 'organization_settings_exchange_rate_type_enum', functions: DOMAIN_COLUMNS.length + 1, foreignKey: 1 }]);
    expect(
      await q.query(
        `SELECT "inflation_adjustment_policy", "exchange_rate_type"::text, "default_excise_tax_payable_id", "collections_reminder_days", "budget_tolerance_bps"
           FROM "organization_settings" WHERE "organization_id" = $1`,
        [org],
      ),
    ).toEqual([
      {
        inflation_adjustment_policy: 'YEAR_END',
        exchange_rate_type: 'SELL',
        default_excise_tax_payable_id: excise,
        collections_reminder_days: [-5, 10],
        budget_tolerance_bps: 250,
      },
    ]);
    expect(await domains()).toEqual(before);

    await q.query(`UPDATE "organization_settings" SET "budget_tolerance_bps" = 300 WHERE "organization_id" = $1`, [org]);
    expect(await q.query(`SELECT "budget_tolerance_bps" FROM "budget_settings" WHERE "organization_id" = $1`, [org])).toEqual([{ budget_tolerance_bps: 300 }]);
    await q.query(`UPDATE "budget_settings" SET "budget_tolerance_bps" = 250 WHERE "organization_id" = $1`, [org]);
    expect(await q.query(`SELECT "budget_tolerance_bps" FROM "organization_settings" WHERE "organization_id" = $1`, [org])).toEqual([{ budget_tolerance_bps: 250 }]);
    // The checks came back with the columns.
    await expect(q.query(`UPDATE "organization_settings" SET "budget_tolerance_bps" = 9000 WHERE "organization_id" = $1`, [org])).rejects.toMatchObject({
      message: expect.stringMatching(/"CHK_organization_settings_budget_tolerance"/),
    });
  });

  it('up again: the same settings, and nothing of the copy', async () => {
    await committed(() => migration.up(q));
    expect(await domains()).toEqual(before);
    expect(await left()).toEqual([{ columns: 0, kind: null, functions: 0, foreignKey: 0 }]);
  });
});
