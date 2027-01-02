import { FiscalRegimeSettingsService } from './fiscal-regime-settings.service';
import { FiscalRegimeSettings } from '../entities/fiscal-regime-settings.entity';
import { FiscalDocumentRange } from '../entities/fiscal-document-range.entity';
import { Organization } from '../../organizations/entities/organization.entity';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';
import { fiscalDate } from '../../shared/fiscal-clock';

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
        db.uow.getRepository(Organization),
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
        messageKey: 'einvoicing.cl.issuer_resolution_incomplete',
      });
      await expect(
        upsert(chilean, { issuerResolutionNumber: null }),
      ).rejects.toMatchObject({
        messageKey: 'einvoicing.cl.issuer_resolution_incomplete',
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
        messageKey: 'einvoicing.cl.issuer_resolution_in_future',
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
        messageKey: 'einvoicing.issuer_resolution_not_in_market',
      });
      expect(await stored(peruvian)).toEqual([]);
    });
  },
);
