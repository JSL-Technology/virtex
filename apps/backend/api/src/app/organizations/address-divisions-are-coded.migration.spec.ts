import { DataSource, QueryRunner } from 'typeorm';
import { createTestOrganization, describeWithDb } from '../common/database/testing/integration-db';
import { MigrationProbe, openMigrationProbe } from '../common/database/testing/migration-probe';
import { AddressDivisionsAreCoded1790203600000 } from '../database/migrations/1790203600000-AddressDivisionsAreCoded';

/**
 * A company's division is stored in one form, and a Dominican company's municipality is a code it
 * chose (AddressDivisionsAreCoded1790203600000, L-7).
 *
 * Runs on a database of its own, migrated to just before this migration: companies are written there
 * in each shape the old reader translated, and the migration runs forward, back and forward again,
 * each step in a transaction of its own as TypeORM runs it.
 */
// AUDIT-005: administrator by design — migrates a database of its own forward and back, as the schema owner does on deploy.
describeWithDb('AddressDivisionsAreCoded migration', () => {
  jest.setTimeout(120_000);

  let probe: MigrationProbe;
  let ds: DataSource;
  let q: QueryRunner;
  const migration = new AddressDivisionsAreCoded1790203600000();
  const ids: Record<string, string> = {};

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
  const company = async (
    label: string,
    address: { country: string; state: string | null; city?: string | null; profile?: Record<string, string> },
  ) => {
    ids[label] = await createTestOrganization(ds, `QA-l7 ${label}`);
    await ds.query(`UPDATE organizations SET country = $2, state = $3, city = $4, fiscal_profile = $5 WHERE id = $1`, [
      ids[label],
      address.country,
      address.state,
      address.city ?? null,
      address.profile ? JSON.stringify(address.profile) : null,
    ]);
  };
  const stored = async (label: string) =>
    (
      await ds.query(`SELECT state, fiscal_profile->>'municipio' AS "municipio" FROM organizations WHERE id = $1`, [ids[label]])
    )[0] as { state: string | null; municipio: string | null };

  beforeAll(async () => {
    probe = await openMigrationProbe('address_divisions_coded', migration);
    ds = probe.dataSource;
    q = ds.createQueryRunner();

    // Each shape the old e-CF reader translated, and the ones it did not have to.
    await company('name', { country: 'DO', state: 'Santo Domingo', city: 'Santo Domingo Este' });
    await company('six digits', { country: 'DO', state: '250000', city: 'Villa González' });
    await company('unknown city', { country: 'DO', state: '32', city: 'Ciudad Inventada' });
    await company('seat typed as city', { country: 'DO', state: '32', city: '320101' });
    await company('neiba', { country: 'DO', state: '03', city: 'Neiba' });
    await company('answered', { country: 'DO', state: '32', city: 'Santo Domingo Este', profile: { tipoIngreso: '01', municipio: '320200' } });
    await company('lower case', { country: 'MX', state: 'cmx' });
    await company('us lower case', { country: 'US', state: ' tx ' });
    // What no door accepts for Brazil: the probe that wrote it used `'32'` for every market.
    await company('not a division', { country: 'BR', state: '32' });
  });

  afterAll(async () => {
    await q?.release();
    await probe?.drop();
  });

  it('stops on a division that is none of its market, changing nothing', async () => {
    await expect(committed(() => migration.up(q))).rejects.toThrow(/1 company division\(s\) are no division of their market: BR «32» × 1/);
    expect(await stored('name')).toEqual({ state: 'Santo Domingo', municipio: null });
    await ds.query(`UPDATE organizations SET state = 'SP' WHERE id = $1`, [ids['not a division']]);
  });

  it('stores each division as its code, and the municipality the old reader derived', async () => {
    await committed(() => migration.up(q));

    expect(await stored('name')).toEqual({ state: '32', municipio: '320100' });
    expect(await stored('six digits')).toEqual({ state: '25', municipio: '250700' });
    // A city the catalogue does not name: nothing was declared, and nothing is invented.
    expect(await stored('unknown city')).toEqual({ state: '32', municipio: null });
    // A seat the market leaves out is declared as its municipality.
    expect(await stored('seat typed as city')).toEqual({ state: '32', municipio: '320100' });
    expect(await stored('neiba')).toEqual({ state: '03', municipio: '030001' });
    // The company's own answer stands.
    expect(await stored('answered')).toEqual({ state: '32', municipio: '320200' });
    expect(await stored('lower case')).toEqual({ state: 'CMX', municipio: null });
    expect(await stored('us lower case')).toEqual({ state: 'TX', municipio: null });
    expect(await stored('not a division')).toEqual({ state: 'SP', municipio: null });
  });

  it('down removes the municipality the previous version does not ask, keeping the codes', async () => {
    await committed(() => migration.down(q));
    expect(await stored('name')).toEqual({ state: '32', municipio: null });
    expect(await stored('answered')).toEqual({ state: '32', municipio: null });
    const [{ tipoIngreso }] = await ds.query(`SELECT fiscal_profile->>'tipoIngreso' AS "tipoIngreso" FROM organizations WHERE id = $1`, [
      ids['answered'],
    ]);
    expect(tipoIngreso).toBe('01');
  });

  it('up again derives the same answers', async () => {
    await committed(() => migration.up(q));
    expect(await stored('name')).toEqual({ state: '32', municipio: '320100' });
    expect(await stored('seat typed as city')).toEqual({ state: '32', municipio: '320100' });
    expect(await stored('neiba')).toEqual({ state: '03', municipio: '030001' });
  });
});
