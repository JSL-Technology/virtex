import { DataSource, QueryRunner } from 'typeorm';
import {
  createTestOrganization,
  describeWithDb,
} from '../common/database/testing/integration-db';
import {
  MigrationProbe,
  openMigrationProbe,
} from '../common/database/testing/migration-probe';
import { CompanyCalendarFacts1790203730000 } from '../database/migrations/1790203730000-CompanyCalendarFacts';

/**
 * A company's zone and the day its books opened are facts of the company (CompanyCalendarFacts1790203730000, L-9c).
 *
 * Runs on a database of its own, migrated to just before this migration: companies are written there
 * as the column allowed them — `'UTC'` standing for «not set», any zone unchecked — and the migration
 * runs forward, back and forward again, each step in a transaction of its own as TypeORM runs it.
 */
// AUDIT-005: administrator by design — migrates a database of its own forward and back, as the schema owner does on deploy.
describeWithDb('CompanyCalendarFacts migration', () => {
  jest.setTimeout(120_000);

  let probe: MigrationProbe;
  let ds: DataSource;
  let q: QueryRunner;
  const migration = new CompanyCalendarFacts1790203730000();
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
  /** A company as the column allowed it, created at `createdAt` on the server's wall clock. */
  const company = async (
    label: string,
    placed: { country: string; timezone: string; createdAt?: string; booksLanguage?: 'es' },
  ) => {
    ids[label] = await createTestOrganization(ds, `QA-l9c ${label}`, {
      country: placed.country,
      timezone: placed.timezone,
      booksLanguage: placed.booksLanguage,
    });
    if (placed.createdAt)
      await ds.query(`UPDATE organizations SET created_at = $2 WHERE id = $1`, [
        ids[label],
        placed.createdAt,
      ]);
  };
  const facts = async (label: string) =>
    (
      await ds.query(
        `SELECT timezone, to_char(books_opened_on, 'YYYY-MM-DD') AS opened FROM organizations WHERE id = $1`,
        [ids[label]],
      )
    )[0] as { timezone: string; opened: string };
  const timezoneOf = async (label: string) =>
    (
      (
        await ds.query(`SELECT timezone FROM organizations WHERE id = $1`, [
          ids[label],
        ])
      )[0] as { timezone: string }
    ).timezone;
  const failure = (error: { code?: string; column?: string }) =>
    `${error.code}: ${error.column ?? ''}`;
  const outcome = (sql: string, values: unknown[]) =>
    ds.query(sql, values).then(() => 'accepted', failure);

  beforeAll(async () => {
    probe = await openMigrationProbe('company_calendar_facts', migration);
    ds = probe.dataSource;
    q = ds.createQueryRunner();
    // `created_at` is a wall-clock timestamp in the server's zone; the probe's server runs in UTC.
    const [{ zone }] = await ds.query(
      `SELECT current_setting('TimeZone') AS zone`,
    );
    expect(['UTC', 'Etc/UTC']).toContain(zone);

    // 21:00 in Santo Domingo on 30 September: already 1 October on the server's clock.
    await company('dominican, never chose', {
      country: 'DO',
      timezone: 'UTC',
      createdAt: '2025-10-01 01:00:00',
    });
    await company('colombian, never chose', { country: 'CO', timezone: 'UTC' });
    // 01:00 in Tokyo on 1 October: still 30 September on the server's clock.
    await company('mexican in Tokyo', {
      country: 'MX',
      timezone: 'Asia/Tokyo',
      createdAt: '2025-09-30 16:00:00',
    });
    await company('server clock', { country: 'DO', timezone: 'localtime' });
  });

  afterAll(async () => {
    await q?.release();
    await probe?.drop();
  });

  it('stops on a company whose zone is not one, naming it and changing nothing', async () => {
    await expect(committed(() => migration.up(q))).rejects.toThrow(
      `CompanyCalendarFacts: 1 company(ies) have a zone that is not UTC or an IANA zone PostgreSQL knows; ` +
        `correct it, then run this again: ${ids['server clock']} («localtime»)`,
    );
    expect(await timezoneOf('dominican, never chose')).toBe('UTC');
    await ds.query(
      `UPDATE organizations SET timezone = 'America/Santo_Domingo' WHERE id = $1`,
      [ids['server clock']],
    );
  });

  it('stops on a company stored with UTC in a market it has no zone for', async () => {
    const [{ id }] = await ds.query(
      `INSERT INTO fiscal_regions ("countryCode", "name", "baseCurrency", "dateFormat", "thousandSeparator", "decimalSeparator")
       VALUES ('ZZ', 'Nowhere', 'USD', 'DD/MM/YYYY', ',', '.') RETURNING id`,
    );
    // A market nobody describes has no language to keep books in: the company states one.
    await company('unsold', { country: 'ZZ', timezone: 'UTC', booksLanguage: 'es' });

    await expect(committed(() => migration.up(q))).rejects.toThrow(
      `CompanyCalendarFacts: 1 company(ies) stored with 'UTC' are in a market this migration has no zone for; ` +
        `set their zone, then run it again: ${ids['unsold']} (ZZ)`,
    );
    expect(await timezoneOf('dominican, never chose')).toBe('UTC');

    await ds.query(`DELETE FROM organizations WHERE id = $1`, [ids['unsold']]);
    await ds.query(`DELETE FROM fiscal_regions WHERE id = $1`, [id]);
  });

  it("gives a company stored with 'UTC' its market's zone, and keeps a zone that was chosen", async () => {
    await committed(() => migration.up(q));

    expect(await timezoneOf('dominican, never chose')).toBe(
      'America/Santo_Domingo',
    );
    expect(await timezoneOf('colombian, never chose')).toBe('America/Bogota');
    expect(await timezoneOf('mexican in Tokyo')).toBe('Asia/Tokyo');
  });

  it('opens the books on the day the company was created, on its own calendar', async () => {
    expect((await facts('dominican, never chose')).opened).toBe('2025-09-30');
    expect((await facts('mexican in Tokyo')).opened).toBe('2025-10-01');
  });

  it('keeps UTC as a zone a company may choose, and gives no zone by default', async () => {
    const utc = await createTestOrganization(ds, 'QA-l9c keeps UTC', {
      country: 'DO',
      timezone: 'UTC',
    });
    expect(
      (
        await ds.query(`SELECT timezone FROM organizations WHERE id = $1`, [
          utc,
        ])
      )[0].timezone,
    ).toBe('UTC');

    expect(
      await outcome(
        `INSERT INTO organizations (legal_name, country) VALUES ('QA-l9c no zone', 'DO')`,
        [],
      ),
    ).toBe('23502: timezone');
  });

  it('refuses a zone that is not UTC or an IANA zone, on insert and on update', async () => {
    for (const zone of [
      'localtime',
      'Factory',
      'posixrules',
      'EST5EDT',
      'US/Eastern',
      'Mars/Olympus_Mons',
      '<+03>-3',
    ]) {
      expect(
        await outcome(
          `INSERT INTO organizations (legal_name, country, timezone) VALUES ('QA-l9c bad zone', 'DO', $1)`,
          [zone],
        ),
      ).toBe('23514: timezone');
    }
    expect(
      await outcome(
        `UPDATE organizations SET timezone = 'localtime' WHERE id = $1`,
        [ids['colombian, never chose']],
      ),
    ).toBe('23514: timezone');
    expect(await timezoneOf('colombian, never chose')).toBe('America/Bogota');
  });

  it("opens a new company's books today in its zone, unless it is told the day", async () => {
    const tokyo = await createTestOrganization(ds, 'QA-l9c opens today', {
      country: 'MX',
      timezone: 'Asia/Tokyo',
    });
    const [{ today }] = await ds.query(
      `SELECT books_opened_on = (now() AT TIME ZONE 'Asia/Tokyo')::date AS today FROM organizations WHERE id = $1`,
      [tokyo],
    );
    expect(today).toBe(true);

    const told = await createTestOrganization(ds, 'QA-l9c told', {
      country: 'DO',
      booksOpenedOn: '2024-01-01',
    });
    expect(
      (
        await ds.query(
          `SELECT to_char(books_opened_on, 'YYYY-MM-DD') AS opened FROM organizations WHERE id = $1`,
          [told],
        )
      )[0].opened,
    ).toBe('2024-01-01');
  });

  it('goes back to the column it replaced, keeping the zones it wrote, and forward again', async () => {
    await committed(() => migration.down(q));

    const [{ fallback }] = await ds.query(
      `SELECT column_default AS fallback FROM information_schema.columns WHERE table_name = 'organizations' AND column_name = 'timezone'`,
    );
    expect(fallback).toBe(`'UTC'::character varying`);
    const [{ present }] = await ds.query(
      `SELECT count(*)::int AS present FROM information_schema.columns WHERE table_name = 'organizations' AND column_name = 'books_opened_on'`,
    );
    expect(present).toBe(0);
    expect(await timezoneOf('dominican, never chose')).toBe(
      'America/Santo_Domingo',
    );

    await committed(() => migration.up(q));
    expect(await facts('dominican, never chose')).toEqual({
      timezone: 'America/Santo_Domingo',
      opened: '2025-09-30',
    });
  });
});
