import { FiscalRegimeSettingsService } from './fiscal-regime-settings.service';
import { FiscalRegimeSettings } from '../entities/fiscal-regime-settings.entity';
import { FiscalDocumentRange } from '../entities/fiscal-document-range.entity';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';
import { fiscalDate } from '../../shared/fiscal-clock';
import {
  allMarkets,
  FISCAL_SETTINGS_FIELDS,
  type FiscalSettingsField,
} from '../../markets';
import { SETTINGS_FIELD_COLUMNS } from '../entities/fiscal-settings-by-market';

/**
 * The SII's resolution of the company (F-48) as the settings service keeps it, against PostgreSQL
 * and as the application role: one fact of the Chilean regime, number and date together, dated on a
 * day that has come in the company's calendar — and refused by name before the database's own
 * `CHK_fiscal_regime_settings_issuer_resolution` would refuse it.
 */
describeWithDb(
  'FiscalRegimeSettingsService — the SII issuer resolution',
  () => {
    let db: AppRoleHarness;
    let chilean: string;
    let peruvian: string;
    let service: FiscalRegimeSettingsService;
    // The far east of the calendar: its today is the latest anywhere, so a date after it is after
    // every server's.
    const ZONE = 'Pacific/Kiritimati';

    const upsert = (organizationId: string, dto: Record<string, unknown>) =>
      db.uow.within(organizationId, () =>
        service.upsert(organizationId, dto as never),
      );
    const stored = (organizationId: string) =>
      db.admin.query(
        `SELECT issuer_resolution_number AS number, to_char(issuer_resolution_date, 'YYYY-MM-DD') AS date
         FROM fiscal_regime_settings WHERE organization_id = $1`,
        [organizationId],
      );

    beforeAll(async () => {
      db = await openAppRoleHarness();
      chilean = await createTestOrganization(db.admin, 'QA-f48 resolución CL', {
        country: 'CL',
        timezone: ZONE,
      });
      peruvian = await createTestOrganization(
        db.admin,
        'QA-f48 resolución PE',
        { country: 'PE', timezone: ZONE },
      );
      service = new FiscalRegimeSettingsService(
        db.uow.getRepository(FiscalRegimeSettings),
        db.uow.getRepository(FiscalDocumentRange),
        db.uow.getRepository('Organization') as never,
        {} as never,
        db.uow,
      );
    });

    afterAll(async () => {
      await deleteTestOrganizations(db?.admin, chilean, peruvian);
      await db?.close();
    });

    it('keeps a Chilean company’s resolution, number 0 included, and gives it back as the SII writes its date', async () => {
      const saved = await upsert(chilean, {
        issuerResolutionNumber: 0,
        issuerResolutionDate: '2014-08-22',
      });
      expect(saved).toMatchObject({
        issuerResolutionNumber: 0,
        issuerResolutionDate: '2014-08-22',
      });
      expect(await stored(chilean)).toEqual([
        { number: 0, date: '2014-08-22' },
      ]);
      // Read back through the entity: a `date` column is the calendar date, not an instant.
      const found = await db.uow.within(chilean, () => service.find(chilean));
      expect(found).toMatchObject({
        issuerResolutionNumber: 0,
        issuerResolutionDate: '2014-08-22',
      });

      // Another field leaves it in place; both at once clear it.
      await upsert(chilean, { originCity: 'Santiago' });
      expect(await stored(chilean)).toEqual([
        { number: 0, date: '2014-08-22' },
      ]);
      await upsert(chilean, {
        issuerResolutionNumber: null,
        issuerResolutionDate: null,
      });
      expect(await stored(chilean)).toEqual([{ number: null, date: null }]);
    });

    it('refuses half a resolution, by name, and keeps what was stored', async () => {
      await upsert(chilean, {
        issuerResolutionNumber: 80,
        issuerResolutionDate: '2014-08-22',
      });
      await expect(
        upsert(chilean, { issuerResolutionDate: null }),
      ).rejects.toMatchObject({
        messageKey: 'einvoicing.issuer_resolution_incomplete',
      });
      await expect(
        upsert(chilean, { issuerResolutionNumber: null }),
      ).rejects.toMatchObject({
        messageKey: 'einvoicing.issuer_resolution_incomplete',
      });
      expect(await stored(chilean)).toEqual([
        { number: 80, date: '2014-08-22' },
      ]);
    });

    it('refuses a resolution dated after today in the company’s calendar, and takes today’s', async () => {
      const today = fiscalDate(ZONE);
      const tomorrow = new Date(`${today}T00:00:00Z`);
      tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
      await expect(
        upsert(chilean, {
          issuerResolutionNumber: 81,
          issuerResolutionDate: tomorrow.toISOString().slice(0, 10),
        }),
      ).rejects.toMatchObject({
        messageKey: 'einvoicing.issuer_resolution_in_future',
      });
      await expect(
        upsert(chilean, {
          issuerResolutionNumber: 81,
          issuerResolutionDate: today,
        }),
      ).resolves.toMatchObject({
        issuerResolutionNumber: 81,
      });
    });

    it('refuses a resolution on another market’s settings, where no authority issues one', async () => {
      await expect(
        upsert(peruvian, {
          issuerResolutionNumber: 80,
          issuerResolutionDate: '2014-08-22',
        }),
      ).rejects.toMatchObject({
        messageKey: 'einvoicing.setting_not_in_market',
        params: { field: 'issuerResolutionNumber', country: 'PE' },
      });
      expect(await stored(peruvian)).toEqual([]);
    });
  },
);

/**
 * Each setting holds a value only in the settings of a market that declares it (F-62): the service
 * refuses the others by name, and `CHK_fiscal_regime_settings_market_fields`, as the migrations
 * installed it, refuses the same in PostgreSQL — for every market the product knows and every
 * setting, compared with the markets' own declarations rather than with the expression the entity
 * builds from them.
 */
describeWithDb(
  'FiscalRegimeSettingsService — each setting in the market that declares it (F-62)',
  () => {
    let db: AppRoleHarness;
    let brazilian: string;
    let ecuadorean: string;
    let dominican: string;
    let peruvian: string;
    /** Holds no settings of its own: the rows the constraint is asked about are inserted for it. */
    let probing: string;
    let service: FiscalRegimeSettingsService;

    const upsert = (organizationId: string, dto: Record<string, unknown>) =>
      db.uow.within(organizationId, () =>
        service.upsert(organizationId, dto as never),
      );
    const rows = (organizationId: string) =>
      db.admin.query(
        `SELECT country_code, establishment, numeric_code, state_code, municipality_code, inbound_authentication
           FROM fiscal_regime_settings WHERE organization_id = $1`,
        [organizationId],
      );

    beforeAll(async () => {
      db = await openAppRoleHarness();
      brazilian = await createTestOrganization(db.admin, 'QA-f62 ajustes BR', {
        country: 'BR',
        timezone: 'America/Sao_Paulo',
      });
      ecuadorean = await createTestOrganization(db.admin, 'QA-f62 ajustes EC', {
        country: 'EC',
        timezone: 'America/Guayaquil',
      });
      dominican = await createTestOrganization(db.admin, 'QA-f62 ajustes DO', {
        country: 'DO',
        timezone: 'America/Santo_Domingo',
      });
      peruvian = await createTestOrganization(db.admin, 'QA-f62 ajustes PE', {
        country: 'PE',
        timezone: 'America/Lima',
      });
      probing = await createTestOrganization(db.admin, 'QA-f62 restricción', {
        country: 'PE',
        timezone: 'America/Lima',
      });
      service = new FiscalRegimeSettingsService(
        db.uow.getRepository(FiscalRegimeSettings),
        db.uow.getRepository(FiscalDocumentRange),
        db.uow.getRepository('Organization') as never,
        {} as never,
        db.uow,
      );
    });

    afterAll(async () => {
      await deleteTestOrganizations(
        db?.admin,
        brazilian,
        ecuadorean,
        dominican,
        peruvian,
        probing,
      );
      await db?.close();
    });

    it('refuses a numeric code for a Brazilian company, whose NF-e draws its own for each document', async () => {
      await expect(
        upsert(brazilian, {
          stateCode: '35',
          municipalityCode: '3550308',
          numericCode: '40716359',
        }),
      ).rejects.toMatchObject({
        messageKey: 'einvoicing.setting_not_in_market',
        params: { field: 'numericCode', country: 'BR' },
      });
      expect(await rows(brazilian)).toEqual([]);
    });

    it('keeps what each market declares, and clears a setting sent as null', async () => {
      await upsert(brazilian, { stateCode: '35', municipalityCode: '3550308' });
      await upsert(ecuadorean, {
        establishment: '001',
        emissionPoint: '002',
        numericCode: '40716359',
      });
      expect(await rows(brazilian)).toEqual([
        expect.objectContaining({
          country_code: 'BR',
          state_code: '35',
          municipality_code: '3550308',
          numeric_code: null,
        }),
      ]);
      expect(await rows(ecuadorean)).toEqual([
        expect.objectContaining({
          country_code: 'EC',
          establishment: '001',
          numeric_code: '40716359',
        }),
      ]);

      await upsert(ecuadorean, { numericCode: null });
      expect(await rows(ecuadorean)).toEqual([
        expect.objectContaining({ establishment: '001', numeric_code: null }),
      ]);
    });

    it('lets a company require authentication of its counterparties only where its authority defines the service', async () => {
      await expect(
        upsert(dominican, { inboundAuthentication: true }),
      ).resolves.toMatchObject({ inboundAuthentication: true });
      await expect(
        upsert(peruvian, { inboundAuthentication: true }),
      ).rejects.toMatchObject({
        messageKey: 'einvoicing.setting_not_in_market',
        params: { field: 'inboundAuthentication', country: 'PE' },
      });
      // Not requiring it is what every company does by default, in any market.
      await expect(
        upsert(peruvian, { inboundAuthentication: false }),
      ).resolves.toMatchObject({ inboundAuthentication: false });
    });

    it('holds in PostgreSQL exactly what every market declares, for every setting', async () => {
      // A value each column takes in the market that declares it; the issuer resolution goes as the
      // pair it is, so the pairing constraint is not what answers.
      const VALUES: Record<
        Exclude<FiscalSettingsField, 'issuerResolutionDate'>,
        Record<string, unknown>
      > = {
        establishment: { establishment: '001' },
        emissionPoint: { emission_point: '002' },
        numericCode: { numeric_code: '40716359' },
        stateCode: { state_code: '35' },
        municipalityCode: { municipality_code: '3550308' },
        resolutionNumber: { resolution_number: '18760000001' },
        originCity: { origin_city: 'Santiago' },
        issuerResolutionNumber: {
          issuer_resolution_number: 80,
          issuer_resolution_date: '2014-08-22',
        },
      };
      expect(Object.values(VALUES).flatMap(Object.keys).sort()).toEqual(
        Object.values(SETTINGS_FIELD_COLUMNS).sort(),
      );

      const probes = [
        ...Object.entries(VALUES).map(([field, columns]) => ({
          field,
          columns,
          declared: (settings: readonly string[], _receptor: boolean) =>
            settings.includes(field) &&
            (field !== 'issuerResolutionNumber' ||
              settings.includes('issuerResolutionDate')),
        })),
        {
          field: 'inboundAuthentication',
          columns: { inbound_authentication: true } as Record<string, unknown>,
          declared: (_settings: readonly string[], receptor: boolean) =>
            receptor,
        },
      ];
      expect(
        FISCAL_SETTINGS_FIELDS.filter(
          (field) => field !== 'issuerResolutionDate',
        ).length + 1,
      ).toBe(probes.length);

      const runner = db.admin.createQueryRunner();
      const disagreements: string[] = [];
      await runner.startTransaction();
      try {
        for (const market of allMarkets()) {
          for (const probe of probes) {
            const expected = probe.declared(
              market.einvoicing.settingsFields,
              market.einvoicing.inboundAuthentication === true,
            );
            const names = Object.keys(probe.columns);
            await runner.query('SAVEPOINT probe');
            const refusal = await runner
              .query(
                `INSERT INTO fiscal_regime_settings (organization_id, country_code, ${names.map((n) => `"${n}"`).join(', ')})
                 VALUES ($1, $2, ${names.map((_, i) => `$${i + 3}`).join(', ')})`,
                [probing, market.code, ...Object.values(probe.columns)],
              )
              .then(
                () => null,
                (error: {
                  driverError?: { code?: string; constraint?: string };
                }) => error.driverError ?? {},
              );
            await runner.query('ROLLBACK TO SAVEPOINT probe');
            if (
              refusal &&
              (refusal.code !== '23514' ||
                refusal.constraint !==
                  'CHK_fiscal_regime_settings_market_fields')
            ) {
              throw new Error(
                `${market.code} ${probe.field}: refused by something else: ${JSON.stringify(refusal)}`,
              );
            }
            if (expected !== (refusal === null)) {
              disagreements.push(
                `${market.code} ${probe.field}: declared ${expected}, stored ${refusal === null}`,
              );
            }
          }
        }
      } finally {
        await runner.rollbackTransaction();
        await runner.release();
      }
      expect(disagreements).toEqual([]);
    });
  },
);
