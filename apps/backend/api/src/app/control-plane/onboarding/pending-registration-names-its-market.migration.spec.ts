import { DataSource, QueryRunner } from 'typeorm';
import { describeWithDb } from '../../common/database/testing/integration-db';
import { MigrationProbe, openMigrationProbe } from '../../common/database/testing/migration-probe';
import { PendingRegistrationNamesItsMarket1790203710000 } from '../../database/migrations/1790203710000-PendingRegistrationNamesItsMarket';

/**
 * A signup names its market by its country alone (PendingRegistrationNamesItsMarket1790203710000, L-9).
 *
 * Runs on a database of its own, migrated to just before this migration: signups are opened there
 * through `pending_registration_open` as the release before took them — a region beside the country,
 * or no country — and the migration runs forward, back and forward again, each step in a
 * transaction of its own as TypeORM runs it.
 */
// AUDIT-005: administrator by design — migrates a database of its own forward and back, as the schema owner does on deploy.
describeWithDb('PendingRegistrationNamesItsMarket migration', () => {
  jest.setTimeout(120_000);

  let probe: MigrationProbe;
  let ds: DataSource;
  let q: QueryRunner;
  const migration = new PendingRegistrationNamesItsMarket1790203710000();
  const ids: Record<string, string> = {};
  let dominicanRegion: string;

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
  const applicant = (label: string, extra: Record<string, unknown> = {}) => ({
    email: `l9-${label.replace(/\W+/g, '-')}@example.test`,
    firstName: 'Alta',
    lastName: label,
    passwordHash: '$argon2id$v=19$m=65536,t=3,p=4$c2FsdA$aGFzaA',
    organizationName: `QA-l9 ${label}`,
    countryCode: 'DO',
    planSlug: 'starter',
    ...extra,
  });
  const opening = (payload: Record<string, unknown>) =>
    ds
      .query(`SELECT * FROM public.pending_registration_open($1::jsonb, 3600)`, [JSON.stringify(payload)])
      .then(([row]: Array<{ id: string }>) => row.id, (error: { code?: string; message: string }) => `${error.code}: ${error.message}`);
  const open = async (label: string, extra: Record<string, unknown> = {}) => {
    ids[label] = await opening(applicant(label, extra));
  };
  const claimed = async (label: string) => {
    await q.startTransaction();
    try {
      return (await q.query(`SELECT * FROM public.pending_registration_claim($1)`, [ids[label]]))[0] as Record<string, unknown>;
    } finally {
      await q.rollbackTransaction();
    }
  };

  beforeAll(async () => {
    probe = await openMigrationProbe('pending_names_market', migration);
    ds = probe.dataSource;
    q = ds.createQueryRunner();
    // The catalogue as `CompanyCountryIsOneFact1790203700000` seeds it.
    [{ id: dominicanRegion }] = await ds.query(`SELECT id FROM fiscal_regions WHERE "countryCode" = 'DO'`);

    await open('region beside the country', { fiscalRegionId: dominicanRegion });
    await open('lower case', { countryCode: 'mx' });
    await open('no country', { countryCode: null });
    await open('unsold', { countryCode: 'ZZ' });
  });

  afterAll(async () => {
    await q?.release();
    await probe?.drop();
  });

  it('stops on a signup that names no market it can register, changing nothing', async () => {
    await expect(committed(() => migration.up(q))).rejects.toThrow(
      'PendingRegistrationNamesItsMarket: signups that name no market: 1 with no country; 1 in «ZZ», which no fiscal region registers.',
    );
    expect(await opening(applicant('still takes a region', { fiscalRegionId: dominicanRegion }))).toMatch(/^[0-9a-f-]{36}$/);
    await ds.query(`DELETE FROM pending_registrations WHERE id = ANY($1)`, [[ids['no country'], ids['unsold']]]);
  });

  it('opens and claims a signup by its country alone', async () => {
    await committed(() => migration.up(q));

    expect(await claimed('lower case')).toMatchObject({ country_code: 'MX' });
    expect(await claimed('region beside the country')).not.toHaveProperty('fiscal_region_id');
    expect(await opening(applicant('a region again', { fiscalRegionId: dominicanRegion }))).toBe(
      '22023: pending_registration_open does not take fiscalRegionId',
    );
    await open('after', { countryCode: 'CO' });
    expect(await claimed('after')).toMatchObject({ country_code: 'CO' });
  });

  it('refuses a signup with no market, or in one the catalogue lacks', async () => {
    expect(await opening(applicant('none after', { countryCode: null }))).toMatch(/^23502: /);
    expect(await opening(applicant('unsold after', { countryCode: 'ZZ' }))).toMatch(
      /^23503: .*FK_pending_registrations_country/,
    );
  });

  it('goes back to the region beside the country, the catalogue’s row for it, and forward again', async () => {
    await committed(() => migration.down(q));
    expect(await claimed('after')).toMatchObject({ country_code: 'CO' });
    const [{ region }] = await ds.query(
      `SELECT r."countryCode" AS region FROM pending_registrations p JOIN fiscal_regions r ON r.id::text = p.fiscal_region_id WHERE p.id = $1`,
      [ids['region beside the country']],
    );
    expect(region).toBe('DO');
    expect((await claimed('region beside the country'))['fiscal_region_id']).toBe(dominicanRegion);
    expect(await opening(applicant('a region back', { fiscalRegionId: dominicanRegion }))).toMatch(/^[0-9a-f-]{36}$/);

    await committed(() => migration.up(q));
    expect(await claimed('region beside the country')).toMatchObject({ country_code: 'DO' });
  });
});
