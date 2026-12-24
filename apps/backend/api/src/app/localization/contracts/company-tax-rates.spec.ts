import { DataSource } from 'typeorm';
import { createTestOrganization, describeWithDb, dropTestOrganization, openTestDataSource } from '../../common/database/testing/integration-db';
import { companyTaxRates, companyTaxRatesOn } from './company-tax-rates.contract';

jest.setTimeout(60_000);

describe('the rate a stored rate stands for on a date', () => {
  // A country that raises its general rate and folds the reduced one into it.
  const NATIONAL = [
    { code: 'QA_GENERAL', rate: 18, from: '2013-01-01', to: '2027-12-31' },
    { code: 'QA_GENERAL', rate: 20, from: '2028-01-01', to: null },
    { code: 'QA_REDUCED', rate: 16, from: '2013-01-01', to: '2027-12-31' },
    { code: 'QA_REDUCED', rate: 10, from: '2028-01-01', to: null },
    { code: 'QA_EXEMPT', rate: 0, from: '2013-01-01', to: null },
  ];
  const own = [{ rate: 5, from: null, to: null }];

  it('is itself while the law keeps it', () => {
    const rates = companyTaxRates('2027-12-31', NATIONAL, own);
    expect([rates.standard, rates.onThatDay(0.18), rates.onThatDay(0.16)]).toEqual([0.18, 0.18, 0.16]);
  });

  it('is the one that took its place from the day the law says, each under its own code', () => {
    const rates = companyTaxRates('2028-01-01', NATIONAL, own);
    expect([rates.standard, rates.onThatDay(0.18), rates.onThatDay(0.16)]).toEqual([0.2, 0.2, 0.1]);
  });

  it('is the old one on a document of before, for a product saved after', () => {
    expect(companyTaxRates('2027-06-30', NATIONAL, own).onThatDay(0.2)).toBe(0.18);
  });

  it('leaves alone a rate of the company, and one no law ever set', () => {
    const rates = companyTaxRates('2028-01-01', NATIONAL, own);
    expect([rates.onThatDay(0.05), rates.onThatDay(0.33)]).toEqual([0.05, 0.33]);
  });

  it('keeps 18 % for a company that has it as its own tax after the law dropped it', () => {
    expect(companyTaxRates('2028-01-01', NATIONAL, [{ rate: 18, from: null, to: null }]).onThatDay(0.18)).toBe(0.18);
  });
});

/**
 * The company's standard rate is the country's, not the highest in its list (audit 2026-11-07,
 * FAC-TX-02): `MAX(rate)` made any luxury or excise rate the default of every taxed product.
 */
describeWithDb('companyTaxRatesOn', () => {
  let ds: DataSource;
  let doOrg: string;
  let usOrg: string;

  beforeAll(async () => {
    ds = await openTestDataSource();
    doOrg = await createTestOrganization(ds, 'QA-std-rate-DO');
    usOrg = await createTestOrganization(ds, 'QA-std-rate-US');
    await ds.query(`UPDATE organizations SET country = 'DO' WHERE id = $1`, [doOrg]);
    await ds.query(`UPDATE organizations SET country = 'US' WHERE id = $1`, [usOrg]);
    for (const [org, name, rate] of [[doOrg, 'ITBIS 18%', 18], [doOrg, 'QA-Lujo 28%', 28], [usOrg, 'QA-TX 8.25%', 8.25]] as const) {
      await ds.query(`INSERT INTO taxes (name, rate, type, organization_id) VALUES ($1, $2, 'Porcentaje', $3)`, [name, rate, org]);
    }
  });
  afterAll(async () => {
    await ds.query(`DELETE FROM organizations WHERE id = $1`, [doOrg]);
    await dropTestOrganization(ds, usOrg);
  });

  it("takes the country's general rate, whatever higher rate the company registers", async () => {
    expect((await companyTaxRatesOn(ds.manager, doOrg)).standard).toBe(0.18);
  });

  it("falls back to the company's own list where the market has no national rate", async () => {
    expect((await companyTaxRatesOn(ds.manager, usOrg)).standard).toBeCloseTo(0.0825, 6);
  });

  it('reads the change Ecuador made on 1 April 2024 on both sides of the day', async () => {
    await ds.query(`UPDATE organizations SET country = 'EC' WHERE id = $1`, [usOrg]);
    const [march, april] = await Promise.all(['2024-03-31', '2024-04-01'].map((day) => companyTaxRatesOn(ds.manager, usOrg, day)));
    expect([march.standard, march.onThatDay(0.15), april.standard, april.onThatDay(0.12)]).toEqual([0.12, 0.12, 0.15, 0.15]);
  });
});
