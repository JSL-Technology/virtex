import { DataSource } from 'typeorm';
import {
  createTestOrganization,
  describeWithDb,
} from './common/database/testing/integration-db';
import {
  MigrationProbe,
  openMigrationProbe,
} from './common/database/testing/migration-probe';
import { FiscalSettingsBelongToTheirMarket1790204400000 } from './database/migrations/1790204400000-FiscalSettingsBelongToTheirMarket';

/**
 * Each fiscal setting only in the settings of a market that declares it
 * (FiscalSettingsBelongToTheirMarket1790204400000, F-62). The migration clears the numeric codes
 * Brazil's NF-e no longer reads, stops on any other setting outside its market — naming the row and
 * the column, changing nothing — and its `down` restores the issuer resolution's former constraint.
 *
 * Runs on a database of its own, migrated to just before this migration, each step in a transaction
 * of its own as TypeORM runs it.
 */
// AUDIT-005: administrator by design — migrates a database of its own forward and back, as the schema owner does on deploy.
describeWithDb('FiscalSettingsBelongToTheirMarket migration', () => {
  jest.setTimeout(120_000);

  let probe: MigrationProbe;
  let ds: DataSource;
  let organizationId: string;
  const migration = new FiscalSettingsBelongToTheirMarket1790204400000();

  const run = (step: 'up' | 'down') =>
    ds.transaction(async (manager) => migration[step](manager.queryRunner!));
  const failureOf = (promise: Promise<unknown>) =>
    promise.then(
      () => null,
      (
        error: Error & { driverError?: { code?: string; constraint?: string } },
      ) => ({
        code: error.driverError?.code,
        constraint: error.driverError?.constraint,
        message: error.message,
      }),
    );
  const settings = async (
    countryCode: string,
    columns: Record<string, unknown>,
  ) => {
    const names = Object.keys(columns);
    return (
      await ds.query(
        `INSERT INTO fiscal_regime_settings (organization_id, country_code${names.map((n) => `, "${n}"`).join('')})
         VALUES ($1, $2${names.map((_, i) => `, $${i + 3}`).join('')}) RETURNING id`,
        [organizationId, countryCode, ...Object.values(columns)],
      )
    )[0].id as string;
  };
  const numericCodes = async () =>
    ds.query(
      `SELECT country_code, numeric_code FROM fiscal_regime_settings WHERE organization_id = $1 ORDER BY country_code`,
      [organizationId],
    );
  const constraints = async () =>
    (
      await ds.query(
        `SELECT conname FROM pg_constraint
          WHERE conrelid = 'fiscal_regime_settings'::regclass AND conname IN ('CHK_fiscal_regime_settings_market_fields', 'CHK_fiscal_regime_settings_issuer_resolution')
          ORDER BY 1`,
      )
    ).map((row: { conname: string }) => row.conname);

  beforeAll(async () => {
    probe = await openMigrationProbe(
      'fiscal_settings_belong_to_their_market',
      migration,
    );
    ds = probe.dataSource;
    organizationId = await createTestOrganization(ds, 'QA-f62 migración');
    // As the previous version stored them: Brazil's code kept with its IBGE codes, Ecuador's in use.
    await settings('BR', {
      state_code: '35',
      municipality_code: '3550308',
      numeric_code: '12345678',
    });
    await settings('EC', {
      establishment: '001',
      emission_point: '002',
      numeric_code: '40716359',
    });
  });

  afterAll(async () => {
    await probe?.drop();
  });

  it('stops on a setting its market never asked for, naming the row and the column, and changes nothing', async () => {
    const chilean = await settings('CL', {
      origin_city: 'Santiago',
      state_code: '13',
    });

    const failure = await failureOf(run('up'));

    expect(failure?.message).toContain(`${chilean} (CL: state_code)`);
    expect(failure?.message).toContain('1 settings row(s)');
    // The Brazilian code is cleared in the same transaction, so it is still there.
    expect(await numericCodes()).toEqual([
      { country_code: 'BR', numeric_code: '12345678' },
      { country_code: 'CL', numeric_code: null },
      { country_code: 'EC', numeric_code: '40716359' },
    ]);
    expect(await constraints()).toEqual([
      'CHK_fiscal_regime_settings_issuer_resolution',
    ]);
    await ds.query(`DELETE FROM fiscal_regime_settings WHERE id = $1`, [
      chilean,
    ]);
  });

  it('clears the numeric code Brazil no longer reads, keeps Ecuador’s, and holds each setting to its market from then on', async () => {
    await run('up');

    expect(await numericCodes()).toEqual([
      { country_code: 'BR', numeric_code: null },
      { country_code: 'EC', numeric_code: '40716359' },
    ]);
    expect(await constraints()).toEqual([
      'CHK_fiscal_regime_settings_issuer_resolution',
      'CHK_fiscal_regime_settings_market_fields',
    ]);

    const refused = await failureOf(
      settings('PE', {
        issuer_resolution_number: 80,
        issuer_resolution_date: '2014-08-22',
      }),
    );
    expect(refused).toMatchObject({
      code: '23514',
      constraint: 'CHK_fiscal_regime_settings_market_fields',
    });
    const receptor = await failureOf(
      settings('PE', { inbound_authentication: true }),
    );
    expect(receptor).toMatchObject({
      code: '23514',
      constraint: 'CHK_fiscal_regime_settings_market_fields',
    });
    // The pairing is still the resolution's own constraint, in the market that has one.
    const unpaired = await failureOf(
      settings('CL', { issuer_resolution_number: 80 }),
    );
    expect(unpaired).toMatchObject({
      code: '23514',
      constraint: 'CHK_fiscal_regime_settings_issuer_resolution',
    });

    const chilean = await settings('CL', {
      origin_city: 'Santiago',
      issuer_resolution_number: 80,
      issuer_resolution_date: '2014-08-22',
    });
    const dominican = await settings('DO', { inbound_authentication: true });
    await ds.query(`DELETE FROM fiscal_regime_settings WHERE id IN ($1, $2)`, [
      chilean,
      dominican,
    ]);
  });

  it('goes back to the resolution’s former constraint, which held it to Chile', async () => {
    await run('down');

    expect(await constraints()).toEqual([
      'CHK_fiscal_regime_settings_issuer_resolution',
    ]);
    const refused = await failureOf(
      settings('PE', {
        issuer_resolution_number: 80,
        issuer_resolution_date: '2014-08-22',
      }),
    );
    expect(refused).toMatchObject({
      code: '23514',
      constraint: 'CHK_fiscal_regime_settings_issuer_resolution',
    });
    // What the former schema allowed, it allows again.
    const peruvian = await settings('PE', { numeric_code: '40716359' });
    await ds.query(`DELETE FROM fiscal_regime_settings WHERE id = $1`, [
      peruvian,
    ]);
  });
});
