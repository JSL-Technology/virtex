import { DataSource, QueryRunner } from 'typeorm';
import { createTestOrganization, describeWithDb } from '../common/database/testing/integration-db';
import { MigrationProbe, openMigrationProbe } from '../common/database/testing/migration-probe';
import { CompanyCountryIsOneFact1790203700000 } from '../database/migrations/1790203700000-CompanyCountryIsOneFact';
import { fiscalRegionRows } from '../markets';

/**
 * A company's country is one fact, and a required one (CompanyCountryIsOneFact1790203700000, L-9).
 *
 * Runs on a database of its own, migrated to just before this migration, where the catalogue holds
 * only what an older boot seeded: companies are written there in each shape the two columns allowed,
 * and the migration runs forward, back and forward again, each step in a transaction of its own as
 * TypeORM runs it.
 */
// AUDIT-005: administrator by design — migrates a database of its own forward and back, as the schema owner does on deploy.
describeWithDb('CompanyCountryIsOneFact migration', () => {
  jest.setTimeout(120_000);

  let probe: MigrationProbe;
  let ds: DataSource;
  let q: QueryRunner;
  const migration = new CompanyCountryIsOneFact1790203700000();
  const ids: Record<string, string> = {};
  const region: Record<string, string> = {};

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
  /** A company as the two columns allowed it: a country, a region, both, or neither. */
  const company = async (label: string, placed: { country: string | null; region?: string; taxId?: string }) => {
    ids[label] = await createTestOrganization(ds, `QA-l9 ${label}`);
    await ds.query(`UPDATE organizations SET country = $2, fiscal_region_id = $3, tax_id = $4 WHERE id = $1`, [
      ids[label],
      placed.country,
      placed.region ? region[placed.region] : null,
      placed.taxId ?? null,
    ]);
  };
  const countryOf = async (label: string) =>
    ((await ds.query(`SELECT country FROM organizations WHERE id = $1`, [ids[label]]))[0] as { country: string | null }).country;
  const failure = (error: { code?: string; constraint?: string }) => `${error.code}: ${error.constraint ?? ''}`;

  beforeAll(async () => {
    probe = await openMigrationProbe('company_country_one_fact', migration);
    ds = probe.dataSource;
    q = ds.createQueryRunner();

    // What a boot of an older release seeded: two markets, under ids the companies reference.
    for (const code of ['DO', 'MX']) {
      const row = fiscalRegionRows().find((candidate) => candidate.countryCode === code);
      const [{ id }] = await ds.query(
        `INSERT INTO fiscal_regions ("countryCode", "name", "baseCurrency", "dateFormat", "thousandSeparator", "decimalSeparator")
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [code, row?.name, row?.baseCurrency, row?.dateFormat, row?.thousandSeparator, row?.decimalSeparator],
      );
      region[code] = id;
    }

    await company('both', { country: 'DO', region: 'DO' });
    await company('country only', { country: 'MX' });
    await company('region only', { country: null, region: 'MX' });
    await company('lower case', { country: ' do ' });
    await company('neither', { country: null });
    await company('unsold', { country: 'ZZ' });
    await company('disagreeing', { country: 'MX', region: 'DO' });
    // Allowed by (tax_id, fiscal_region_id): one has no region. One market, one fiscal identity.
    await company('identity with region', { country: 'DO', region: 'DO', taxId: '131000017' });
    await company('identity without region', { country: 'DO', taxId: '131000017' });
  });

  afterAll(async () => {
    await q?.release();
    await probe?.drop();
  });

  it('stops on a company it cannot place in a market, changing nothing', async () => {
    await expect(committed(() => migration.up(q))).rejects.toThrow(
      'CompanyCountryIsOneFact: companies that cannot be placed in a market: 1 with neither a country nor a fiscal region; ' +
        '1 in «ZZ», which no fiscal region registers; 1 whose fiscal region names another country; ' +
        '1 fiscal identit(ies) held by more than one company of a market.',
    );
    expect(await countryOf('region only')).toBeNull();
    expect(await countryOf('lower case')).toBe(' do ');
    expect(Number((await ds.query(`SELECT count(*) AS n FROM fiscal_regions`))[0].n)).toBe(2);

    await ds.query(`UPDATE organizations SET country = 'DO' WHERE id = ANY($1)`, [[ids['neither'], ids['unsold']]]);
    await ds.query(`UPDATE organizations SET fiscal_region_id = $2 WHERE id = $1`, [ids['disagreeing'], region['MX']]);
    await ds.query(`UPDATE organizations SET tax_id = '131000025' WHERE id = $1`, [ids['identity without region']]);
  });

  it('seeds every market into the catalogue, keeping the rows companies reference', async () => {
    await committed(() => migration.up(q));

    const seeded: Array<{ countryCode: string; id: string }> = await ds.query(`SELECT "countryCode", id FROM fiscal_regions`);
    expect(seeded.map((row) => row.countryCode).sort()).toEqual(fiscalRegionRows().map((row) => row.countryCode).sort());
    expect(seeded.find((row) => row.countryCode === 'DO')?.id).toBe(region['DO']);
  });

  it('states each company’s market once, in capitals, from whichever column held it', async () => {
    expect(await countryOf('both')).toBe('DO');
    expect(await countryOf('country only')).toBe('MX');
    expect(await countryOf('region only')).toBe('MX');
    expect(await countryOf('lower case')).toBe('DO');
    const [{ present }] = await ds.query(
      `SELECT count(*)::int AS present FROM information_schema.columns WHERE table_name = 'organizations' AND column_name = 'fiscal_region_id'`,
    );
    expect(present).toBe(0);
  });

  it('refuses a company with no market, in a market the catalogue lacks, or a second of one identity', async () => {
    const refusal = (sql: string, values: unknown[]) => ds.query(sql, values).then(() => 'accepted', failure);

    expect(await refusal(`INSERT INTO organizations (legal_name) VALUES ('QA-l9 no market')`, [])).toBe('23502: ');
    expect(await refusal(`UPDATE organizations SET country = 'ZZ' WHERE id = $1`, [ids['both']])).toBe('23503: FK_organizations_country');
    expect(await refusal(`UPDATE organizations SET country = 'do' WHERE id = $1`, [ids['both']])).toBe('23503: FK_organizations_country');
    expect(await refusal(`UPDATE organizations SET tax_id = '131000017' WHERE id = $1`, [ids['both']])).toBe(
      '23505: UQ_organizations_tax_id_country',
    );
    // The same identity in another market is another company.
    expect(await refusal(`UPDATE organizations SET tax_id = '131000017' WHERE id = $1`, [ids['country only']])).toBe('accepted');
    expect(await refusal(`DELETE FROM fiscal_regions WHERE "countryCode" = 'MX'`, [])).toBe('23503: FK_organizations_country');
  });

  it('goes back to the two columns, each company’s region its country’s, and forward again', async () => {
    await committed(() => migration.down(q));
    const back: Array<{ country: string | null; regionCountry: string | null }> = await ds.query(
      `SELECT o.country, r."countryCode" AS "regionCountry"
         FROM organizations o LEFT JOIN fiscal_regions r ON r.id = o.fiscal_region_id
        WHERE o.id = ANY($1)`,
      [Object.values(ids)],
    );
    expect(back).toHaveLength(Object.keys(ids).length);
    for (const row of back) expect(row.regionCountry).toBe(row.country);
    await expect(ds.query(`INSERT INTO organizations (legal_name) VALUES ('QA-l9 back')`)).resolves.toBeDefined();
    await ds.query(`DELETE FROM organizations WHERE legal_name = 'QA-l9 back'`);

    await committed(() => migration.up(q));
    expect(await countryOf('region only')).toBe('MX');
  });
});
