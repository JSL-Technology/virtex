import { DataSource, QueryRunner } from 'typeorm';
import { createTestOrganization, describeWithDb } from '../common/database/testing/integration-db';
import { MigrationProbe, openMigrationProbe } from '../common/database/testing/migration-probe';
import { DomainOwnedSettings1790140600000 } from './migrations/1790140600000-DomainOwnedSettings';
import { ReceiptToleranceFromProcurementSettings1790140700000 } from './migrations/1790140700000-ReceiptToleranceFromProcurementSettings';

/**
 * ARQ-03: each domain's settings move to a table of its own, and `organization_settings` keeps the
 * columns for the previous version, equal to the domains' tables by trigger.
 *
 * Runs on a database of its own, migrated to just before this migration: it writes the settings as
 * the old schema held them — a default account that is another company's among them — and runs the
 * migration forward, back and forward again.
 */
// AUDIT-005: administrator by design — migrates a database of its own forward and back, as the schema owner does on deploy.
describeWithDb('DomainOwnedSettings migration', () => {
  jest.setTimeout(120_000);

  let probe: MigrationProbe;
  let ds: DataSource;
  let q: QueryRunner;
  let org: string;
  let other: string;
  let cash: string;
  let foreign: string;

  const migration = new DomainOwnedSettings1790140600000();
  // Its function reads procurement_settings: it goes first and comes back last.
  const tolerance = new ReceiptToleranceFromProcurementSettings1790140700000();

  const account = async (organizationId: string) =>
    (
      await q.query(
        `INSERT INTO "accounts" ("organization_id", "code", "name", "type", "category", "nature", "isPostable", "isActive", "version", "effective_from")
         VALUES ($1, $2, '{"es":"Caja"}', 'ASSET', 'CURRENT_ASSET', 'DEBIT', true, true, 1, '2000-01-01') RETURNING "id"`,
        [organizationId, `11${Math.floor(Math.random() * 1e6)}`],
      )
    )[0].id as string;
  const settingsColumns = async (...columns: string[]) =>
    (
      await q.query(`SELECT ${columns.map((c) => `"${c}"`).join(', ')} FROM "organization_settings" WHERE "organization_id" = $1`, [org])
    )[0] as Record<string, unknown>;

  beforeAll(async () => {
    probe = await openMigrationProbe('domain_owned_settings', migration);
    ds = probe.dataSource;
    org = await createTestOrganization(ds, 'QA-arq03-migration');
    other = await createTestOrganization(ds, 'QA-arq03-other');
    q = ds.createQueryRunner();
    await q.startTransaction();
    cash = await account(org);
    foreign = await account(other);
    await q.query(
      `INSERT INTO "organization_settings" ("organization_id", "base_currency", "default_cash_id", "default_bank_id",
                                            "fx_rate_tolerance", "exchange_rate_type", "require_mfa", "budget_control_mode")
       VALUES ($1, 'DOP', $2, $3, 0.04, 'BUY', true, 'warn')
       ON CONFLICT ("organization_id") DO UPDATE SET "default_cash_id" = $2, "default_bank_id" = $3, "fx_rate_tolerance" = 0.04,
         "exchange_rate_type" = 'BUY', "require_mfa" = true, "budget_control_mode" = 'warn'`,
      [org, cash, foreign],
    );
  });

  afterAll(async () => {
    if (q?.isTransactionActive) await q.rollbackTransaction();
    await q?.release();
    await probe?.drop();
  });

  it("up: every value reaches its domain's table, and the columns stay, equal to it", async () => {
    await migration.up(q);
    await tolerance.up(q);

    const [ledger] = await q.query(`SELECT "fx_rate_tolerance", "exchange_rate_type"::text AS "type" FROM "ledger_settings" WHERE "organization_id" = $1`, [org]);
    const [defaults] = await q.query(`SELECT "default_cash_id", "default_bank_id" FROM "account_defaults" WHERE "organization_id" = $1`, [org]);
    const [policy] = await q.query(`SELECT "require_mfa" FROM "security_policies" WHERE "organization_id" = $1`, [org]);
    expect({ ledger, defaults, policy }).toEqual({
      ledger: { fx_rate_tolerance: '0.040000', type: 'BUY' },
      // Another company's account is not a default: cleared — on both sides.
      defaults: { default_cash_id: cash, default_bank_id: null },
      policy: { require_mfa: true },
    });
    expect(await settingsColumns('default_cash_id', 'default_bank_id', 'fx_rate_tolerance', 'budget_control_mode')).toEqual({
      default_cash_id: cash,
      default_bank_id: null,
      fx_rate_tolerance: '0.040000',
      budget_control_mode: 'warn',
    });
  });

  it('up: from then on a change on either side is the change on both', async () => {
    await q.query(`UPDATE "organization_settings" SET "budget_tolerance_bps" = 300 WHERE "organization_id" = $1`, [org]);
    await q.query(`UPDATE "ledger_settings" SET "exchange_rate_type" = 'MARKET' WHERE "organization_id" = $1`, [org]);

    const [budget] = await q.query(`SELECT "budget_tolerance_bps" FROM "budget_settings" WHERE "organization_id" = $1`, [org]);
    expect(budget).toEqual({ budget_tolerance_bps: 300 });
    expect(await settingsColumns('exchange_rate_type')).toEqual({ exchange_rate_type: 'MARKET' });
  });

  it('down: the columns hold the last values, and the domains\' tables go', async () => {
    await q.query(`UPDATE "procurement_settings" SET "ap_match_price_tolerance_bps" = 450 WHERE "organization_id" = $1`, [org]);
    await tolerance.down(q);
    await migration.down(q);

    expect(await settingsColumns('ap_match_price_tolerance_bps', 'exchange_rate_type', 'budget_tolerance_bps')).toEqual({
      ap_match_price_tolerance_bps: 450,
      exchange_rate_type: 'MARKET',
      budget_tolerance_bps: 300,
    });
    const [left] = await q.query(`SELECT count(*)::int AS "n" FROM pg_tables WHERE "tablename" IN ('ledger_settings', 'account_defaults')`);
    expect(left).toEqual({ n: 0 });
    // And it can go forward again.
    await migration.up(q);
    await tolerance.up(q);
    const [again] = await q.query(`SELECT "ap_match_price_tolerance_bps" FROM "procurement_settings" WHERE "organization_id" = $1`, [org]);
    expect(again).toEqual({ ap_match_price_tolerance_bps: 450 });
  });
});
