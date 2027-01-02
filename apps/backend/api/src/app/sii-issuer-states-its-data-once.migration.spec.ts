import { DataSource } from 'typeorm';
import {
  createTestOrganization,
  describeWithDb,
} from './common/database/testing/integration-db';
import {
  MigrationProbe,
  openMigrationProbe,
} from './common/database/testing/migration-probe';
import { SiiIssuerStatesItsDataOnce1790203900000 } from './database/migrations/1790203900000-SiiIssuerStatesItsDataOnce';

/**
 * What a Chilean company tells the SII about itself is stored once, where it declares it
 * (SiiIssuerStatesItsDataOnce1790203900000, L-8b3c): the activity code in its fiscal profile, the
 * comuna of origin as the locality line of its own address, and only the optional city of origin
 * left on the e-invoicing settings.
 *
 * Runs on a database of its own, migrated to just before this migration: companies and settings are
 * written as the tables took them, and the migration runs forward, back and forward again, each step
 * in a transaction of its own as TypeORM runs it.
 */
// AUDIT-005: administrator by design — migrates a database of its own forward and back, as the schema owner does on deploy.
describeWithDb('SiiIssuerStatesItsDataOnce migration', () => {
  jest.setTimeout(120_000);

  let probe: MigrationProbe;
  let ds: DataSource;
  const migration = new SiiIssuerStatesItsDataOnce1790203900000();

  const run = (step: 'up' | 'down') =>
    ds.transaction(async (manager) => migration[step](manager.queryRunner!));

  /** A company of a market, with what its profile and its address say. */
  const company = async (
    label: string,
    country: string,
    profile: Record<string, string>,
    city: string | null,
  ): Promise<string> => {
    const id = await createTestOrganization(ds, label, { country });
    await ds.query(
      `UPDATE organizations SET fiscal_profile = $2, city = $3 WHERE id = $1`,
      [id, JSON.stringify(profile), city],
    );
    return id;
  };
  const settings = (
    organization: string,
    country: string,
    values: {
      activity: string | null;
      comuna: string | null;
      city: string | null;
    },
  ) =>
    ds.query(
      `INSERT INTO fiscal_regime_settings (organization_id, country_code, activity_code, origin_comuna, origin_city) VALUES ($1, $2, $3, $4, $5)`,
      [organization, country, values.activity, values.comuna, values.city],
    );
  const companyRow = async (
    id: string,
  ): Promise<{ fiscal_profile: Record<string, string>; city: string | null }> =>
    (
      await ds.query(
        `SELECT fiscal_profile, city FROM organizations WHERE id = $1`,
        [id],
      )
    )[0];
  const originCity = async (id: string): Promise<string | null> =>
    (
      await ds.query(
        `SELECT origin_city FROM fiscal_regime_settings WHERE organization_id = $1`,
        [id],
      )
    )[0].origin_city;

  let copied: string;
  let profileWins: string;
  let notACode: string;
  let emptyAnswer: string;
  let sameCity: string;
  let dominican: string;

  beforeAll(async () => {
    probe = await openMigrationProbe(
      'sii_issuer_states_its_data_once',
      migration,
    );
    ds = probe.dataSource;

    // The activity code only on the settings; the comuna only on the settings; the city on the company.
    copied = await company(
      'QA-l8b3c copia',
      'CL',
      { giro: 'Servicios de software' },
      'Santiago',
    );
    await settings(copied, 'CL', {
      activity: ' 620100 ',
      comuna: 'Providencia',
      city: null,
    });
    // A profile that answers its own activity code keeps it: that is the one the market's rule checked.
    profileWins = await company(
      'QA-l8b3c perfil',
      'CL',
      { giro: 'Comercio', codigoActividadEconomica: '471000' },
      'Ñuñoa',
    );
    await settings(profileWins, 'CL', {
      activity: '999999',
      comuna: null,
      city: null,
    });
    // A settings value that is no activity code is copied nowhere, and an empty answer is no answer.
    notACode = await company(
      'QA-l8b3c no código',
      'CL',
      { giro: 'Comercio', codigoActividadEconomica: ' ' },
      null,
    );
    await settings(notACode, 'CL', {
      activity: 'ventas',
      comuna: null,
      city: null,
    });
    // A profile whose answer is empty takes the settings' code.
    emptyAnswer = await company(
      'QA-l8b3c vacía',
      'CL',
      { giro: 'Comercio', codigoActividadEconomica: '' },
      null,
    );
    await settings(emptyAnswer, 'CL', {
      activity: '462000',
      comuna: null,
      city: null,
    });
    // The city line already the stated city of origin: nothing to keep apart.
    sameCity = await company(
      'QA-l8b3c misma ciudad',
      'CL',
      { giro: 'Comercio' },
      'Santiago',
    );
    await settings(sameCity, 'CL', {
      activity: null,
      comuna: 'Las Condes',
      city: 'Santiago',
    });
    // Another market's settings and address are not Chile's to move.
    dominican = await company('QA-l8b3c DO', 'DO', {}, 'Santo Domingo');
    await settings(dominican, 'DO', {
      activity: '123456',
      comuna: 'Gazcue',
      city: null,
    });
  });

  afterAll(async () => {
    await probe?.drop();
  });

  it('moves the activity code to the fiscal profile and the comuna to the address, keeping the city it displaces', async () => {
    await run('up');

    expect(await companyRow(copied)).toEqual({
      fiscal_profile: {
        giro: 'Servicios de software',
        codigoActividadEconomica: '620100',
      },
      city: 'Providencia',
    });
    // The city the address held is the DTE's optional city of origin now.
    expect(await originCity(copied)).toBe('Santiago');

    expect((await companyRow(profileWins)).fiscal_profile).toEqual({
      giro: 'Comercio',
      codigoActividadEconomica: '471000',
    });
    expect((await companyRow(profileWins)).city).toBe('Ñuñoa');
    expect((await companyRow(notACode)).fiscal_profile).toEqual({
      giro: 'Comercio',
      codigoActividadEconomica: ' ',
    });

    expect((await companyRow(emptyAnswer)).fiscal_profile).toEqual({
      giro: 'Comercio',
      codigoActividadEconomica: '462000',
    });

    expect(await companyRow(sameCity)).toEqual({
      fiscal_profile: { giro: 'Comercio' },
      city: 'Las Condes',
    });
    expect(await originCity(sameCity)).toBe('Santiago');

    expect(await companyRow(dominican)).toEqual({
      fiscal_profile: {},
      city: 'Santo Domingo',
    });
  });

  it('leaves the city of origin as the only Chilean setting, as long as the SII takes it', async () => {
    const columns = await ds.query(
      `SELECT column_name, character_maximum_length AS length FROM information_schema.columns
        WHERE table_name = 'fiscal_regime_settings' AND column_name IN ('activity_code', 'origin_comuna', 'origin_city')`,
    );
    expect(columns).toEqual([{ column_name: 'origin_city', length: 20 }]);
    await expect(
      ds.query(
        `UPDATE fiscal_regime_settings SET origin_city = $2 WHERE organization_id = $1`,
        [copied, 'C'.repeat(21)],
      ),
    ).rejects.toMatchObject({
      code: '22001',
    });
  });

  it('goes back, restoring both settings from where they are kept now, and forward again', async () => {
    await run('down');
    const restored = await ds.query(
      `SELECT organization_id, activity_code, origin_comuna FROM fiscal_regime_settings WHERE organization_id = ANY($1) ORDER BY activity_code`,
      [[copied, profileWins]],
    );
    expect(restored).toEqual([
      {
        organization_id: profileWins,
        activity_code: '471000',
        origin_comuna: 'Ñuñoa',
      },
      {
        organization_id: copied,
        activity_code: '620100',
        origin_comuna: 'Providencia',
      },
    ]);

    await run('up');
    expect(
      await ds.query(
        `SELECT count(*)::int AS n FROM information_schema.columns
          WHERE table_name = 'fiscal_regime_settings' AND column_name IN ('activity_code', 'origin_comuna')`,
      ),
    ).toEqual([{ n: 0 }]);
  });

  it('stops, naming how many, rather than lose a city or shorten one', async () => {
    await run('down');
    // A city line that is neither the comuna nor the stated city of origin.
    const ambiguous = await company(
      'QA-l8b3c ambigua',
      'CL',
      { giro: 'Comercio' },
      'Viña del Mar',
    );
    await settings(ambiguous, 'CL', {
      activity: null,
      comuna: 'Concón',
      city: 'Valparaíso',
    });
    await expect(run('up')).rejects.toThrow(/1 empresa\(s\) chilena\(s\)/);

    await ds.query(
      `UPDATE fiscal_regime_settings SET origin_city = NULL WHERE organization_id = $1`,
      [ambiguous],
    );
    // A city of origin longer than the SII's schema takes.
    await ds.query(
      `UPDATE fiscal_regime_settings SET origin_city = $2 WHERE organization_id = $1`,
      [sameCity, 'Ciudad de nombre larguísimo'],
    );
    await expect(run('up')).rejects.toThrow(/1 configuración\(es\) del SII/);

    await ds.query(
      `UPDATE fiscal_regime_settings SET origin_city = 'Santiago' WHERE organization_id = $1`,
      [sameCity],
    );
    await run('up');
    expect(await companyRow(ambiguous)).toEqual({
      fiscal_profile: { giro: 'Comercio' },
      city: 'Concón',
    });
    expect(await originCity(ambiguous)).toBe('Viña del Mar');
  });
});
