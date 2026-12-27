import { Repository } from 'typeorm';
import { FiscalYear } from './entities/fiscal-year.entity';
import { FiscalCalendarService } from './fiscal-calendar.service';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../common/database/testing/integration-db';

/**
 * What "today" and "this year" mean for a tenant.
 *
 * ## The defect under test
 *
 * The four financial-statement routes built their own defaults:
 *
 * ```ts
 * const startDate = startDateStr ? new Date(startDateStr) : new Date(new Date().getFullYear(), 0, 1);
 * const endDate = endDateStr ? new Date(endDateStr) : new Date();
 * ```
 *
 * `new Date()` is the server's instant and the service renders it with `toISOString()`. The
 * containers run in UTC and every market this product sells into is behind it, so a report asked
 * for at 21:00 in Santo Domingo carried tomorrow's cut-off — and asked for at 21:00 on 31 January,
 * a period that spilled into February. `new Date(year, 0, 1)` is worse in the other direction: it
 * is *local* 1 January, which rendered in UTC is 31 December of the previous year for every
 * deployment east of Greenwich.
 *
 * The year boundary was wrong for a second reason that no time zone fixes. Many United States
 * filers close on 30 June or 30 September, and Latin American subsidiaries follow their parent's
 * year; `1 January` is simply not their year start, and the tenant's own `fiscal_years` rows say
 * what is.
 *
 * Asked as the application's role, in the unit of work of the company asked about: every call
 * names its tenant first, and goes to that tenant's connection. The tenants are fixtures.
 */

describeWithDb('fiscal calendar', () => {
  jest.setTimeout(120_000);

  let db: AppRoleHarness;
  let calendar: Pick<FiscalCalendarService, 'today' | 'fiscalYearContaining' | 'defaultPeriod' | 'resolvePeriod'>;
  let fiscalYears: Repository<FiscalYear>;

  const created: string[] = [];

  beforeAll(async () => {
    db = await openAppRoleHarness();

    fiscalYears = db.admin.getRepository(FiscalYear);
    // Firma actual: el servicio dejó de recibir el repositorio de empresas cuando la separación
    // modular de septiembre lo movió aquí desde `shared/` — lee el inquilino por el DataSource.
    // El spec se quedó llamándolo con la firma vieja y dejó de COMPILAR, así que estas cinco
    // pruebas sobre el día contable del inquilino no se han ejecutado desde entonces.
    const service = new FiscalCalendarService(db.uow.getRepository(FiscalYear), db.uow);
    calendar = {
      today: (organizationId, ...rest) => db.asTenant(organizationId, () => service.today(organizationId, ...rest)),
      fiscalYearContaining: (organizationId, ...rest) =>
        db.asTenant(organizationId, () => service.fiscalYearContaining(organizationId, ...rest)),
      defaultPeriod: (organizationId, ...rest) => db.asTenant(organizationId, () => service.defaultPeriod(organizationId, ...rest)),
      resolvePeriod: (organizationId, ...rest) => db.asTenant(organizationId, () => service.resolvePeriod(organizationId, ...rest)),
    };
  });

  afterAll(async () => {
    await deleteTestOrganizations(db?.admin, ...created);
    await db?.close();
  });

  /**
   * A tenant in a named zone, with an optional fiscal year: a Dominican company unless the test
   * names another market, from the suites' one factory. Written here by hand with no country, it
   * stopped every test once the country became required (L-9).
   */
  async function tenant(options: {
    timezone?: string;
    country?: string;
    year?: { startDate: string; endDate: string };
  }): Promise<string> {
    const organization = {
      id: await createTestOrganization(db.admin, 'Calendario', { country: options.country ?? 'DO', timezone: options.timezone }),
    };
    created.push(organization.id);

    if (options.year) {
      await fiscalYears.save(
        fiscalYears.create({
          organizationId: organization.id,
          startDate: options.year.startDate as unknown as Date,
          endDate: options.year.endDate as unknown as Date,
        }),
      );
    }
    return organization.id;
  }

  /**
   * The hour that used to break it: 21:00 in Santo Domingo is already the next day in UTC.
   *
   * Passed explicitly rather than pinned with `jest.useFakeTimers()`. These calls query
   * PostgreSQL, and freezing the timers freezes the driver's connection pool with them — the suite
   * hangs until the runner kills it.
   */
  const AT_2100_IN_SANTO_DOMINGO = new Date('2026-02-01T01:00:00.000Z');
  const MID_MARCH = new Date('2026-03-15T12:00:00.000Z');
  const NEW_YEARS_EVE_IN_UTC = new Date('2025-12-31T22:00:00.000Z');

  describe('today', () => {
    it('is the tenant’s calendar day, not the server’s', async () => {
      const dominican = await tenant({ timezone: 'America/Santo_Domingo' });
      const japanese = await tenant({ timezone: 'Asia/Tokyo' });

      // At this instant the server's own date is already 1 February.
      expect(AT_2100_IN_SANTO_DOMINGO.toISOString().slice(0, 10)).toBe('2026-02-01');
      // The Dominican tenant is still in January; the Japanese one is well into February.
      expect(await calendar.today(dominican, { at: AT_2100_IN_SANTO_DOMINGO })).toBe('2026-01-31');
      expect(await calendar.today(japanese, { at: AT_2100_IN_SANTO_DOMINGO })).toBe('2026-02-01');
    });

    it('is its market’s day for a company created without a zone of its own', async () => {
      // The zone is given at creation (L-9c): Bogotá's for a Colombian company.
      const bogota = await tenant({ country: 'CO' });
      expect(await calendar.today(bogota, { at: AT_2100_IN_SANTO_DOMINGO })).toBe('2026-01-31');
    });

    it('is the UTC day for a company that keeps its books in UTC', async () => {
      // `'UTC'` used to mean «not set» and read as the country's zone, so this company could not
      // exist. It is a zone like any other now.
      const utc = await tenant({ timezone: 'UTC', country: 'CO' });
      expect(await calendar.today(utc, { at: AT_2100_IN_SANTO_DOMINGO })).toBe('2026-02-01');
    });
  });

  describe('defaultPeriod', () => {
    it('runs from the tenant’s fiscal year start to today, not from 1 January', async () => {
      const juneFiler = await tenant({
        timezone: 'America/New_York',
        year: { startDate: '2025-07-01', endDate: '2026-06-30' },
      });

      expect(await calendar.defaultPeriod(juneFiler, { at: MID_MARCH })).toEqual({
        startDate: '2025-07-01',
        endDate: '2026-03-15',
      });
    });

    it('stops at today rather than running to the fiscal year end', async () => {
      const calendarFiler = await tenant({
        timezone: 'America/Santo_Domingo',
        year: { startDate: '2026-01-01', endDate: '2026-12-31' },
      });

      const period = await calendar.defaultPeriod(calendarFiler, { at: MID_MARCH });
      expect(period.endDate).toBe('2026-03-15');
      expect(period.endDate).not.toBe('2026-12-31');
    });

    it('falls back to 1 January of the tenant’s year when it has declared none', async () => {
      const noYears = await tenant({ timezone: 'America/Santo_Domingo' });
      expect(await calendar.defaultPeriod(noYears, { at: MID_MARCH })).toEqual({
        startDate: '2026-01-01',
        endDate: '2026-03-15',
      });
    });

    /** The year boundary in the direction the old code got wrong. */
    it('does not slip into the previous year for a tenant ahead of UTC', async () => {
      const tokyo = await tenant({ timezone: 'Asia/Tokyo' });
      // 07:00 on 1 January in Tokyo. `new Date(new Date().getFullYear(), 0, 1)` on a UTC server
      // would have produced 2025-01-01 here.
      expect(await calendar.defaultPeriod(tokyo, { at: NEW_YEARS_EVE_IN_UTC })).toEqual({
        startDate: '2026-01-01',
        endDate: '2026-01-01',
      });
    });
  });

  describe('resolvePeriod', () => {
    it('leaves the ends the caller named exactly where they were', async () => {
      const organizationId = await tenant({ timezone: 'America/Santo_Domingo' });
      expect(
        await calendar.resolvePeriod(organizationId, {
          startDate: '2024-03-01',
          endDate: '2024-03-31',
        }),
      ).toEqual({ startDate: '2024-03-01', endDate: '2024-03-31' });
    });

    it('fills in only the end the caller left out', async () => {
      const organizationId = await tenant({
        timezone: 'America/Santo_Domingo',
        year: { startDate: '2026-01-01', endDate: '2026-12-31' },
      });

      expect(
        await calendar.resolvePeriod(organizationId, { endDate: '2026-02-28' }, { at: MID_MARCH }),
      ).toEqual({ startDate: '2026-01-01', endDate: '2026-02-28' });
      expect(
        await calendar.resolvePeriod(organizationId, { startDate: '2026-02-01' }, { at: MID_MARCH }),
      ).toEqual({ startDate: '2026-02-01', endDate: '2026-03-15' });
    });
  });

  describe('fiscalYearContaining', () => {
    it('picks the year the date falls in, not merely the latest', async () => {
      const organizationId = await tenant({ timezone: 'America/Santo_Domingo' });
      for (const year of [
        { startDate: '2024-01-01', endDate: '2024-12-31' },
        { startDate: '2025-01-01', endDate: '2025-12-31' },
        { startDate: '2026-01-01', endDate: '2026-12-31' },
      ]) {
        await fiscalYears.save(
          fiscalYears.create({
            organizationId,
            startDate: year.startDate as unknown as Date,
            endDate: year.endDate as unknown as Date,
          }),
        );
      }

      expect(await calendar.fiscalYearContaining(organizationId, '2025-06-30')).toEqual({
        startDate: '2025-01-01',
        endDate: '2025-12-31',
      });
    });

    it('is null when no declared year covers the date', async () => {
      const organizationId = await tenant({
        timezone: 'America/Santo_Domingo',
        year: { startDate: '2026-01-01', endDate: '2026-12-31' },
      });
      expect(await calendar.fiscalYearContaining(organizationId, '2020-05-05')).toBeNull();
    });
  });
});
