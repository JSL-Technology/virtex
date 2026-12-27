import { MigrationInterface, QueryRunner } from 'typeorm';
import { fiscalRegionRows } from '../../markets';

/**
 * A company's country is one fact, always present, and a reference to the catalogue (L-9).
 *
 * The country was stored twice and required nowhere:
 *
 *   - `organizations.country`, nullable free text, which «registration never used to set» (the
 *     entity's own comment), and
 *   - `organizations.fiscal_region_id`, nullable, a reference to `fiscal_regions`, whose
 *     `countryCode` is unique — so it named a country too.
 *
 * Every reader reconciled the two on its own. `TenantCountryResolver` read the country and fell
 * back to the region's; the profile edit let a company with no country «correct» it — «legacy rows
 * carried null»; a company was locked to its country only when it had a region. And the code kept
 * producing the gap: `provisionTenantDirect` swallowed the error of a country with no region
 * (`catch { fiscalRegionId = null }`) and created the company with no books, the dev seeder's
 * «minimal» fallback created one with no country at all, and `provisionExistingTenant` existed to
 * repair what they left.
 *
 * Now the country is `organizations.country`, NOT NULL, and a foreign key to
 * `fiscal_regions("countryCode")`: a company is in a market the catalogue registers, or it is not
 * stored. The region is that row — reached by the country, never stored beside it — so the two can
 * no longer disagree, and `fiscal_region_id` goes. The fiscal identity stays unique per market, on
 * `(tax_id, country)`.
 *
 * The catalogue rows are written here first, from the market packages, as the boot writes them
 * (`fiscalRegionRows`): the constraint needs them before any boot, and CI runs the suites on a
 * database fresh from its migrations. Existing rows are the boot's to keep in step; they are left
 * as they are.
 *
 * ## The data
 *
 * Normalised (`' do '` → `DO`, blank → none), and a company with no country takes its region's.
 * The migration then STOPS, changing nothing, on a company it cannot place: one with neither, one
 * whose country the catalogue does not register, one whose region names another country, or two
 * that would share a fiscal identity in one market. Each needs a person's decision, not a default.
 *
 * ## Recovery
 *
 * `down` puts `fiscal_region_id` back, filled from the country, with its key and the index on
 * `(tax_id, fiscal_region_id)`, and lets the country be null again. The catalogue rows stay: the
 * boot writes them too, and the catalogue's own tables refer to them.
 */
export class CompanyCountryIsOneFact1790203700000 implements MigrationInterface {
  name = 'CompanyCountryIsOneFact1790203700000';

  public async up(q: QueryRunner): Promise<void> {
    for (const row of fiscalRegionRows()) {
      await q.query(
        `INSERT INTO "fiscal_regions" (
           "countryCode", "name", "baseCurrency", "fiscalAuthorityName", "provinceLabel", "postalCodeRegex",
           "requiresElectronicInvoicing", "electronicInvoicingDriver", "requiredFiscalReports",
           "dateFormat", "thousandSeparator", "decimalSeparator"
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         ON CONFLICT ("countryCode") DO NOTHING`,
        [
          row.countryCode,
          row.name,
          row.baseCurrency,
          row.fiscalAuthorityName,
          row.provinceLabel,
          row.postalCodeRegex,
          row.requiresElectronicInvoicing,
          row.electronicInvoicingDriver,
          row.requiredFiscalReports,
          row.dateFormat,
          row.thousandSeparator,
          row.decimalSeparator,
        ],
      );
    }

    await q.query(`
      UPDATE "organizations"
         SET "country" = nullif(upper(btrim("country")), '')
       WHERE "country" IS DISTINCT FROM nullif(upper(btrim("country")), '')
    `);
    await q.query(`
      UPDATE "organizations" o
         SET "country" = r."countryCode"
        FROM "fiscal_regions" r
       WHERE o."country" IS NULL AND r."id" = o."fiscal_region_id"
    `);

    const refusals: string[] = [];
    const [{ missing }] = await q.query(`SELECT count(*)::int AS "missing" FROM "organizations" WHERE "country" IS NULL`);
    if (missing > 0) refusals.push(`${missing} with neither a country nor a fiscal region`);
    const unknown: Array<{ country: string; n: number }> = await q.query(`
      SELECT o."country", count(*)::int AS "n"
        FROM "organizations" o
       WHERE o."country" IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM "fiscal_regions" r WHERE r."countryCode" = o."country")
       GROUP BY o."country" ORDER BY o."country"
    `);
    for (const { country, n } of unknown) refusals.push(`${n} in «${country}», which no fiscal region registers`);
    const [{ disagreeing }] = await q.query(`
      SELECT count(*)::int AS "disagreeing"
        FROM "organizations" o JOIN "fiscal_regions" r ON r."id" = o."fiscal_region_id"
       WHERE r."countryCode" IS DISTINCT FROM o."country"
    `);
    if (disagreeing > 0) refusals.push(`${disagreeing} whose fiscal region names another country`);
    const [{ shared }] = await q.query(`
      SELECT count(*)::int AS "shared" FROM (
        SELECT 1 FROM "organizations" WHERE "tax_id" IS NOT NULL AND "country" IS NOT NULL
         GROUP BY "tax_id", "country" HAVING count(*) > 1
      ) d
    `);
    if (shared > 0) refusals.push(`${shared} fiscal identit(ies) held by more than one company of a market`);
    if (refusals.length > 0) {
      throw new Error(
        `CompanyCountryIsOneFact: companies that cannot be placed in a market: ${refusals.join('; ')}. ` +
          'Give each its country (or remove the duplicate), then run the migration again.',
      );
    }

    await q.query(`
      ALTER TABLE "organizations"
        ADD CONSTRAINT "FK_organizations_country" FOREIGN KEY ("country")
        REFERENCES "fiscal_regions"("countryCode") ON DELETE RESTRICT NOT VALID
    `);
    await q.query(`ALTER TABLE "organizations" VALIDATE CONSTRAINT "FK_organizations_country"`);
    await q.query(`ALTER TABLE "organizations" ALTER COLUMN "country" SET NOT NULL`);

    await q.query(`
      CREATE UNIQUE INDEX "UQ_organizations_tax_id_country" ON "organizations" ("tax_id", "country")
       WHERE "tax_id" IS NOT NULL
    `);
    await q.query(`DROP INDEX "IDX_60302f0898f68a820446bedd7d"`);
    await q.query(`ALTER TABLE "organizations" DROP CONSTRAINT "FK_organizations_fiscal_region"`);
    await q.query(`ALTER TABLE "organizations" DROP COLUMN "fiscal_region_id"`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "organizations" ADD COLUMN "fiscal_region_id" uuid`);
    await q.query(`
      UPDATE "organizations" o
         SET "fiscal_region_id" = r."id"
        FROM "fiscal_regions" r
       WHERE r."countryCode" = o."country"
    `);
    await q.query(`
      ALTER TABLE "organizations"
        ADD CONSTRAINT "FK_organizations_fiscal_region" FOREIGN KEY ("fiscal_region_id")
        REFERENCES "fiscal_regions"("id") ON DELETE RESTRICT
    `);
    await q.query(`
      CREATE UNIQUE INDEX "IDX_60302f0898f68a820446bedd7d" ON "organizations" ("tax_id", "fiscal_region_id")
       WHERE "tax_id" IS NOT NULL
    `);
    await q.query(`DROP INDEX "UQ_organizations_tax_id_country"`);
    await q.query(`ALTER TABLE "organizations" ALTER COLUMN "country" DROP NOT NULL`);
    await q.query(`ALTER TABLE "organizations" DROP CONSTRAINT "FK_organizations_country"`);
  }
}
