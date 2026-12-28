import { DataSource } from 'typeorm';
import {
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  openTestDataSource,
} from '../../common/database/testing/integration-db';
import { statutoryTaxRatesOn } from '../../localization/contracts/statutory-tax-rates.contract';
import { assertAllowedTaxRate, documentTaxRatesOn, standardSalesTaxRate } from './document-tax-rates.contract';

/**
 * The rates of a date, read from where they are kept: the default of a taxed product is the country's
 * GENERAL rate and not the highest of the company's list (audit 2026-11-07, FAC-TX-02), and a
 * document is validated against its own date and never against today's (LOC-06, FAC-TX-03).
 */
describeWithDb('the tax rates of a date', () => {
  let ds: DataSource;
  let doOrg: string;
  let usOrg: string;
  let ecOrg: string;

  beforeAll(async () => {
    ds = await openTestDataSource();
    doOrg = await createTestOrganization(ds, 'QA-std-rate-DO');
    usOrg = await createTestOrganization(ds, 'QA-std-rate-US');
    ecOrg = await createTestOrganization(ds, 'QA-std-rate-EC');
    await ds.query(`UPDATE organizations SET country = 'EC' WHERE id = $1`, [ecOrg]);
    await ds.query(`UPDATE organizations SET country = 'DO' WHERE id = $1`, [doOrg]);
    await ds.query(`UPDATE organizations SET country = 'US' WHERE id = $1`, [usOrg]);
    for (const [org, name, rate] of [[doOrg, 'ITBIS 18%', 18], [doOrg, 'QA-Lujo 28%', 28], [usOrg, 'QA-TX 8.25%', 8.25]] as const) {
      await ds.query(`INSERT INTO taxes (name, rate, type, organization_id) VALUES ($1, $2, 'Porcentaje', $3)`, [name, rate, org]);
    }
  });
  afterAll(async () => {
    await ds.query(`DELETE FROM organizations WHERE id = ANY($1)`, [[doOrg, ecOrg]]);
    await dropTestOrganization(ds, usOrg);
  });

  it("takes the country's general rate, whatever higher rate the tenant registers", async () => {
    expect(await standardSalesTaxRate(ds.manager, doOrg)).toBe(0.18);
  });

  it("falls back to the tenant's own list where the market has no national rate", async () => {
    expect(await standardSalesTaxRate(ds.manager, usOrg)).toBeCloseTo(0.0825, 6);
  });

  it('takes the general rate of the document date, not today’s', async () => {
    expect(await standardSalesTaxRate(ds.manager, ecOrg, '2024-03-15')).toBe(0.12);
    expect(await standardSalesTaxRate(ds.manager, ecOrg, '2024-04-01')).toBe(0.15);
  });

  it('charges 12 % on an Ecuadorian invoice of March 2024, and refuses 15 % on it', async () => {
    const march = await documentTaxRatesOn(ds.manager, ecOrg, 'EC', '2024-03-15');
    expect(() => assertAllowedTaxRate(0.12, march)).not.toThrow();
    expect(() => assertAllowedTaxRate(0.15, march)).toThrow();
    const april = await documentTaxRatesOn(ds.manager, ecOrg, 'EC', '2024-04-01');
    expect(() => assertAllowedTaxRate(0.12, april)).toThrow();
  });

  it('refuses a date before every recorded period, unless the company states its own rate for it', async () => {
    const old = { countryCode: 'DO', statutoryTaxRates: await statutoryTaxRatesOn(ds.manager, 'DO', '2012-12-31'), taxDate: '2012-12-31' };
    expect(old.statutoryTaxRates).toEqual([]);
    expect(() => assertAllowedTaxRate(0.18, old)).toThrow(expect.objectContaining({ messageKey: 'invoices.no_tax_rate_in_force_on_date' }));
    expect(() => assertAllowedTaxRate(0.16, { ...old, tenantTaxRates: [0.16] })).not.toThrow();
  });
});
