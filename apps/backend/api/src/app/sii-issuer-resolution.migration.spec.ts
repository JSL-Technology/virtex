import { DataSource } from 'typeorm';
import {
  createTestOrganization,
  describeWithDb,
} from './common/database/testing/integration-db';
import {
  MigrationProbe,
  openMigrationProbe,
} from './common/database/testing/migration-probe';
import { SiiIssuerResolution1790204100000 } from './database/migrations/1790204100000-SiiIssuerResolution';

/**
 * The SII's resolution of the company is one fact of the Chilean regime's settings
 * (SiiIssuerResolution1790204100000, F-48): both its number and its date or neither, a number of up
 * to six digits, and on no other market's settings.
 *
 * Runs on a database of its own, migrated to just before this migration, each step in a transaction
 * of its own as TypeORM runs it.
 */
// AUDIT-005: administrator by design — migrates a database of its own forward and back, as the schema owner does on deploy.
describeWithDb('SiiIssuerResolution migration', () => {
  jest.setTimeout(120_000);

  let probe: MigrationProbe;
  let ds: DataSource;
  let organizationId: string;
  const migration = new SiiIssuerResolution1790204100000();

  const run = (step: 'up' | 'down') =>
    ds.transaction(async (manager) => migration[step](manager.queryRunner!));

  /** Whether the database takes settings of `country` with this resolution, leaving nothing behind. */
  const takes = async (
    country: string,
    number: number | null,
    date: string | null,
  ): Promise<boolean> => {
    const runner = ds.createQueryRunner();
    await runner.startTransaction();
    try {
      await runner.query(
        `INSERT INTO fiscal_regime_settings (organization_id, country_code, issuer_resolution_number, issuer_resolution_date)
         VALUES ($1, $2, $3, $4)`,
        [organizationId, country, number, date],
      );
      return true;
    } catch (error) {
      if (
        !/CHK_fiscal_regime_settings_issuer_resolution/.test(
          (error as Error).message,
        )
      )
        throw error;
      return false;
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
    }
  };

  const columns = async () =>
    (
      await ds.query(
        `SELECT column_name FROM information_schema.columns
          WHERE table_name = 'fiscal_regime_settings' AND column_name LIKE 'issuer_resolution_%' ORDER BY 1`,
      )
    ).map((row: { column_name: string }) => row.column_name);

  beforeAll(async () => {
    probe = await openMigrationProbe('sii_issuer_resolution', migration);
    ds = probe.dataSource;
    organizationId = await createTestOrganization(ds, 'QA-f48 resolución', {
      country: 'CL',
    });
    await ds.query(
      `INSERT INTO fiscal_regime_settings (organization_id, country_code) VALUES ($1, 'CO')`,
      [organizationId],
    );
  });

  afterAll(async () => {
    await probe?.drop();
  });

  it('adds the number and the date, and the settings already there keep neither', async () => {
    await run('up');
    expect(await columns()).toEqual([
      'issuer_resolution_date',
      'issuer_resolution_number',
    ]);
    expect(
      await ds.query(
        `SELECT issuer_resolution_number, issuer_resolution_date FROM fiscal_regime_settings WHERE organization_id = $1`,
        [organizationId],
      ),
    ).toEqual([
      { issuer_resolution_number: null, issuer_resolution_date: null },
    ]);
  });

  it('takes a Chilean resolution whole, from number 0 to six digits', async () => {
    expect(await takes('CL', 80, '2014-08-22')).toBe(true);
    expect(await takes('CL', 0, '2026-01-15')).toBe(true);
    expect(await takes('CL', 999_999, '2026-01-15')).toBe(true);
    expect(await takes('CL', null, null)).toBe(true);
  });

  it('refuses half a resolution, a number of more than six digits or below zero, and one on another market', async () => {
    expect(await takes('CL', 80, null)).toBe(false);
    expect(await takes('CL', null, '2014-08-22')).toBe(false);
    expect(await takes('CL', 1_000_000, '2014-08-22')).toBe(false);
    expect(await takes('CL', -1, '2014-08-22')).toBe(false);
    expect(await takes('PE', 80, '2014-08-22')).toBe(false);
  });

  it('goes back, dropping the two columns, and forward again', async () => {
    await run('down');
    expect(await columns()).toEqual([]);
    await run('up');
    expect(await takes('CL', 80, null)).toBe(false);
  });
});
