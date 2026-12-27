import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A company's zone and the day its books opened are facts of the company (L-9c).
 *
 * ## What was wrong
 *
 * - `organizations.timezone` defaulted to `'UTC'`, and every reader read `'UTC'` as «not set»:
 *   `organizationTimeZone` returned the country's zone instead, and `OrganizationsService.create`
 *   replaced an explicit `'UTC'` with it. One value meant two things, so a company that did keep its
 *   books in UTC could not say so. Nothing checked the zone either: one the clock did not know was
 *   dated in UTC without a word (`zonedDateTime` fell back to it).
 * - «The day the company started keeping its books here» — which periods it owes a close, from when
 *   its returns are due — was `created_at::date`, the day on the server's clock. A company created
 *   at 21:00 in Santo Domingo on 30 September started on 1 October, and September was not its to
 *   close. Two queries read it from the company row, each its own way (`period-close-due.ts`,
 *   `fiscal-report-filings.service.ts`).
 *
 * ## What changes
 *
 * - A company stored with `'UTC'` gets its market's zone: the one every reader already used for it,
 *   so no company's dates move. The zones are written here as they were when this migration was
 *   written (F-27), not read from the application's market profiles. A company in a market not on
 *   the list stops the migration and is named.
 * - The column loses its default. `OrganizationsService.create` gives the market's zone, and an
 *   explicit one is kept as given — `'UTC'` included.
 * - `books_opened_on` (date, NOT NULL) is the day the company started, in its zone. Existing
 *   companies get the day of `created_at` on their own calendar; `created_at` is a wall-clock
 *   timestamp written in the server's zone, which is read from `TimeZone`.
 * - `virtex_organizations_calendar_facts` (BEFORE INSERT OR UPDATE OF timezone):
 *   - refuses, with SQLSTATE 23514, a zone that is not `UTC` or an IANA zone named by its area
 *     (`America/Santo_Domingo`, `Etc/GMT+4`) that PostgreSQL knows (`pg_timezone_names`) — the rule
 *     the application checks it with (`isIanaTimeZone`). `pg_timezone_names` alone admits
 *     `localtime`, the server's own clock, and `Factory` and `posixrules`, which are no place; the
 *     POSIX strings `AT TIME ZONE` accepts (`'<+03>-3'`) are not listed at all;
 *   - on INSERT, sets `books_opened_on` to today in the company's zone when it is not given.
 *
 * ## Deployment and recovery
 *
 * One transaction. The backfill touches only companies stored with `'UTC'`. The new column is
 * added, filled and then made NOT NULL. `down` drops the trigger, its function and the column, and
 * puts back the default. The zones it wrote stay: they are the ones every reader used before.
 */
const MARKET_ZONES: ReadonlyArray<readonly [country: string, zone: string]> = [
  ['AR', 'America/Argentina/Buenos_Aires'],
  ['BO', 'America/La_Paz'],
  ['BR', 'America/Sao_Paulo'],
  ['CL', 'America/Santiago'],
  ['CO', 'America/Bogota'],
  ['CR', 'America/Costa_Rica'],
  ['DO', 'America/Santo_Domingo'],
  ['EC', 'America/Guayaquil'],
  ['GT', 'America/Guatemala'],
  ['HN', 'America/Tegucigalpa'],
  ['MX', 'America/Mexico_City'],
  ['NI', 'America/Managua'],
  ['PA', 'America/Panama'],
  ['PE', 'America/Lima'],
  ['PY', 'America/Asuncion'],
  ['SV', 'America/El_Salvador'],
  ['US', 'America/New_York'],
  ['UY', 'America/Montevideo'],
  ['VE', 'America/Caracas'],
];

/** The IANA areas a zone is named under, as `isIanaTimeZone` read them when this was written. */
const IANA_AREAS = `'^(Africa|America|Antarctica|Arctic|Asia|Atlantic|Australia|Europe|Indian|Pacific|Etc)/[A-Za-z0-9_+/-]+$'`;

export class CompanyCalendarFacts1790203730000 implements MigrationInterface {
  name = 'CompanyCalendarFacts1790203730000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `UPDATE "organizations" o SET "timezone" = z.zone
         FROM unnest($1::text[], $2::text[]) AS z(country, zone)
        WHERE o."timezone" = 'UTC' AND o."country" = z.country`,
      [
        MARKET_ZONES.map(([country]) => country),
        MARKET_ZONES.map(([, zone]) => zone),
      ],
    );
    const unplaced: Array<{ id: string; country: string }> =
      await queryRunner.query(
        `SELECT id, country FROM "organizations" WHERE "timezone" = 'UTC' ORDER BY country, id`,
      );
    if (unplaced.length > 0) {
      throw new Error(
        `CompanyCalendarFacts: ${unplaced.length} company(ies) stored with 'UTC' are in a market this ` +
          `migration has no zone for; set their zone, then run it again: ` +
          unplaced.map((row) => `${row.id} (${row.country})`).join(', '),
      );
    }
    const unknown: Array<{ id: string; timezone: string }> =
      await queryRunner.query(
        `SELECT o.id, o."timezone" FROM "organizations" o
        WHERE NOT (o."timezone" = 'UTC' OR o."timezone" ~ ${IANA_AREAS})
           OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names n WHERE n.name = o."timezone")
        ORDER BY o.id`,
      );
    if (unknown.length > 0) {
      throw new Error(
        `CompanyCalendarFacts: ${unknown.length} company(ies) have a zone that is not UTC or an IANA zone PostgreSQL knows; ` +
          `correct it, then run this again: ` +
          unknown.map((row) => `${row.id} («${row.timezone}»)`).join(', '),
      );
    }
    await queryRunner.query(
      `ALTER TABLE "organizations" ALTER COLUMN "timezone" DROP DEFAULT`,
    );

    await queryRunner.query(
      `ALTER TABLE "organizations" ADD COLUMN "books_opened_on" date`,
    );
    await queryRunner.query(
      `UPDATE "organizations"
          SET "books_opened_on" = (("created_at" AT TIME ZONE current_setting('TimeZone')) AT TIME ZONE "timezone")::date`,
    );
    await queryRunner.query(
      `ALTER TABLE "organizations" ALTER COLUMN "books_opened_on" SET NOT NULL`,
    );

    await queryRunner.query(`
      CREATE FUNCTION public.virtex_organizations_calendar_facts() RETURNS trigger
        LANGUAGE plpgsql
        SET search_path = pg_catalog, public
      AS $$
      BEGIN
        -- No zone is the NOT NULL constraint's to report, after this trigger, as for any column.
        IF NEW."timezone" IS NULL THEN
          RETURN NEW;
        END IF;
        IF NOT (NEW."timezone" = 'UTC' OR NEW."timezone" ~ ${IANA_AREAS})
           OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name = NEW."timezone") THEN
          RAISE EXCEPTION 'organizations.timezone: «%» is not UTC or an IANA time zone', NEW."timezone"
            USING ERRCODE = 'check_violation', TABLE = 'organizations', COLUMN = 'timezone';
        END IF;
        IF TG_OP = 'INSERT' AND NEW."books_opened_on" IS NULL THEN
          NEW."books_opened_on" := (pg_catalog.now() AT TIME ZONE NEW."timezone")::date;
        END IF;
        RETURN NEW;
      END
      $$`);
    await queryRunner.query(
      `CREATE TRIGGER "trg_organizations_calendar_facts" BEFORE INSERT OR UPDATE OF "timezone" ON "organizations"
         FOR EACH ROW EXECUTE FUNCTION public.virtex_organizations_calendar_facts()`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP TRIGGER "trg_organizations_calendar_facts" ON "organizations"`,
    );
    await queryRunner.query(
      `DROP FUNCTION public.virtex_organizations_calendar_facts()`,
    );
    await queryRunner.query(
      `ALTER TABLE "organizations" DROP COLUMN "books_opened_on"`,
    );
    await queryRunner.query(
      `ALTER TABLE "organizations" ALTER COLUMN "timezone" SET DEFAULT 'UTC'`,
    );
  }
}
