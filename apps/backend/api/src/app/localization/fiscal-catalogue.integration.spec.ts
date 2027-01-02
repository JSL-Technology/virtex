import { AppRoleHarness, describeWithDb, openAppRoleHarness } from '../common/database/testing/integration-db';
import { allMarkets, fiscalRegionRowFor } from '../markets';

/**
 * The fiscal catalogue a migrated database holds, before any boot.
 *
 * A company's country is a reference to `fiscal_regions` (`FK_organizations_country`), so a market
 * the product sells in must have its row the moment the schema is migrated: CI migrates a database
 * and runs the suites on it with no boot, and production creates a company in a market as soon as
 * it is sold there. The boot keeps the rows in step with their packages; the rows themselves come
 * from the migrations (`CompanyCountryIsOneFact1790203700000` for the markets sold then). A market
 * added later without the migration that inserts its row fails here, by name, instead of in the
 * first suite that creates a company there.
 */
describeWithDb('the fiscal catalogue of a migrated database', () => {
  let db: AppRoleHarness;

  beforeAll(async () => {
    db = await openAppRoleHarness();
  });

  afterAll(async () => {
    await db?.close();
  });

  it('registers every market the product sells in, as its package describes it', async () => {
    const rows: Array<{ countryCode: string; baseCurrency: string; name: string }> = await db.app.query(
      `SELECT "countryCode", "baseCurrency", "name" FROM fiscal_regions`,
    );
    const byCode = new Map(rows.map((row) => [row.countryCode, row]));

    const missing = allMarkets()
      .map((market) => market.code)
      .filter((code) => !byCode.has(code));
    expect(missing).toEqual([]);
    for (const market of allMarkets()) {
      const expected = fiscalRegionRowFor(market);
      expect(byCode.get(market.code)).toMatchObject({ baseCurrency: expected.baseCurrency, name: expected.name });
    }
  });
});
