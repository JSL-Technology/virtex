import { DataSource } from 'typeorm';
import { describeWithDb, openTestDataSource } from '../../common/database/testing/integration-db';
import { fiscalDate } from '../../shared/fiscal-clock';
import { generalTaxRateOn, statutoryTaxRatesOn, statutoryTaxesOn } from '../contracts/statutory-tax-rates.contract';
import { allMarkets } from '../../markets';

/**
 * National tax rates are dated data with their legal source (audit 2026-11-07, LOC-06, FAC-TX-03,
 * SP-03), read on the document's date.
 */
describeWithDb('statutory_tax_rates', () => {
  let ds: DataSource;
  beforeAll(async () => (ds = await openTestDataSource()));
  afterAll(async () => ds?.destroy());

  it('names the legal instrument of every rate', async () => {
    const missing = await ds.query(`SELECT country_code, tax_code FROM statutory_tax_rates WHERE btrim(legal_basis) = ''`);
    expect(missing).toEqual([]);
  });

  it('has rates in force, one of them general, exactly in the markets with a national tax', async () => {
    for (const market of allMarkets()) {
      const today = fiscalDate(market.profile.timeZone);
      const taxes = await statutoryTaxesOn(ds.manager, market.code, today);
      const national = market.taxes.consumption.model === 'NATIONAL_RATES';
      expect({ country: market.code, general: taxes?.filter((tax) => tax.general).length ?? null }).toEqual({
        country: market.code,
        general: national ? 1 : null,
      });
      if (!taxes) continue;
      const general = await generalTaxRateOn(ds.manager, market.code, today);
      expect({ country: market.code, general }).toEqual({ country: market.code, general: taxes.find((tax) => tax.general)?.rate });
      expect(general).toBeGreaterThan(0);
    }
  });

  it('tells the general rate from the highest: Argentina is at 21 %, not at the 27 % of utilities', async () => {
    expect(await generalTaxRateOn(ds.manager, 'AR', '2026-06-10')).toBe(0.21);
    expect((await statutoryTaxRatesOn(ds.manager, 'AR', '2026-06-10'))?.[0]).toBe(0.27);
  });

  it('refuses a second general rate for the same days', async () => {
    await expect(
      ds.query(
        `INSERT INTO statutory_tax_rates (country_code, tax_code, name, rate, effective_from, legal_basis, is_general)
         VALUES ('EC', 'QA_SECOND', 'QA-second general', 13, '2024-06-01', 'QA', true)`,
      ),
    ).rejects.toThrow(/EC QA_SECOND overlaps/);
  });

  it("validates an Ecuadorian document against the rate in force on ITS date (12 % → 15 % on 2024-04-01)", async () => {
    expect(await statutoryTaxRatesOn(ds.manager, 'EC', '2024-03-31')).toEqual([0.12, 0]);
    expect(await statutoryTaxRatesOn(ds.manager, 'EC', '2024-04-01')).toEqual([0.15, 0]);
  });

  it('returns nothing in force for a date before every recorded period', async () => {
    expect(await statutoryTaxRatesOn(ds.manager, 'DO', '2012-12-31')).toEqual([]);
  });

  it('constrains nothing at national level where there is no national table', async () => {
    expect(await statutoryTaxRatesOn(ds.manager, 'US', '2026-01-01')).toBeNull();
    expect(await statutoryTaxRatesOn(ds.manager, 'BR', '2026-01-01')).toBeNull();
  });

  it('refuses two overlapping periods of the same tax', async () => {
    await expect(
      ds.query(
        `INSERT INTO statutory_tax_rates (country_code, tax_code, name, rate, effective_from, legal_basis)
         VALUES ('EC', 'IVA_GENERAL', 'QA-overlap', 13, '2024-06-01', 'QA')`,
      ),
    ).rejects.toThrow(/overlaps/);
  });
});
