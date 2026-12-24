import { DataSource } from 'typeorm';
import { createTestOrganization, describeWithDb, dropTestOrganization, openTestDataSource } from '../../common/database/testing/integration-db';
import { canonicalPublishedContent, publishedContentIssues } from '../../markets';
import { stampTenantOnTransaction } from '../../shared/tenancy/tenant-job';
import { Tax } from '../../taxes/entities/tax.entity';
import { companyTaxes } from './company-taxes';
import { taxRateDatasets } from './tax-rates.dataset';

jest.setTimeout(60_000);

describeWithDb('National tax rates as published data', () => {
  let ds: DataSource;
  let organizationId: string;
  const company = (given: Parameters<typeof companyTaxes.bringUpToDate>[1]['given']) => ({ organizationId, country: 'DO', content: {}, given });

  beforeAll(async () => {
    ds = await openTestDataSource();
    organizationId = await createTestOrganization(ds, 'QA-company-taxes');
  });
  afterAll(async () => dropTestOrganization(ds, organizationId));

  it('reads the table of every market with a national rate, and finds nothing wrong with it', async () => {
    const datasets = taxRateDatasets();
    expect(datasets.map((owner) => owner.dataset.definition.country)).toEqual(expect.arrayContaining(['AR', 'CL', 'CO', 'DO', 'EC', 'MX', 'PE']));
    for (const owner of datasets) {
      const { definition } = owner.dataset;
      const content = canonicalPublishedContent(definition.tables, await owner.readCurrent?.(ds.manager));
      expect({ key: definition.key, issues: publishedContentIssues(definition, content) }).toEqual({ key: definition.key, issues: [] });
    }
  });

  it('refuses a rate that ends with nothing after it', () => {
    const { definition } = taxRateDatasets()[0].dataset;
    const row = { taxCode: 'QA_GENERAL', name: 'QA 18%', rate: 18, from: '2013-01-01', to: '2027-12-31', legalBasis: 'QA', publishedOn: null };
    expect(publishedContentIssues(definition, { rates: [row] }).map((issue) => issue.key)).toEqual(['published_data.issue.rate_without_successor']);
    expect(publishedContentIssues(definition, { rates: [row, { ...row, rate: 20, from: '2028-01-01', to: null }] })).toEqual([]);
  });

  /** In a transaction that is undone: the law's table is everybody's. */
  it('gives a company its taxes, takes a change of the law to them, and respects what the company did', async () => {
    const runner = ds.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      const { manager } = runner;
      await stampTenantOnTransaction(manager, organizationId);
      const taxes = () => manager.find(Tax, { where: { organizationId }, order: { statutoryCode: 'ASC', effectiveFrom: 'ASC' } });

      const first = await companyTaxes.bringUpToDate(manager, company(null));
      expect(first.changed).toBe(3);
      expect((await taxes()).map((tax) => [tax.statutoryCode, tax.rate, tax.effectiveTo])).toEqual([['ITBIS_EXEMPT', 0, null], ['ITBIS_GENERAL', 18, null], ['ITBIS_REDUCED', 16, null]]);
      expect((await companyTaxes.bringUpToDate(manager, company(first.given))).changed).toBe(0);

      // The company renames one, deletes another and adds its own.
      const [exempt, general] = await taxes();
      await manager.update(Tax, general.id, { name: 'QA-ITBIS de siempre' });
      await manager.delete(Tax, exempt.id);
      await manager.save(manager.create(Tax, { organizationId, name: 'QA-Propio', rate: 18 }));

      await manager.query(`UPDATE statutory_tax_rates SET effective_to = '2099-12-31' WHERE country_code = 'DO' AND tax_code = 'ITBIS_GENERAL'`);
      await manager.query(
        `INSERT INTO statutory_tax_rates (country_code, tax_code, name, rate, effective_from, legal_basis) VALUES ('DO', 'ITBIS_GENERAL', 'ITBIS 20%', 20, '2100-01-01', 'QA')`,
      );
      const second = await companyTaxes.bringUpToDate(manager, company(first.given));
      expect(second.changed).toBe(2);
      expect((await taxes()).map((tax) => [tax.statutoryCode ?? null, tax.name, tax.rate, tax.effectiveFrom ?? null, tax.effectiveTo ?? null])).toEqual([
        ['ITBIS_GENERAL', 'QA-ITBIS de siempre', 18, '2013-01-01', '2099-12-31'],
        ['ITBIS_GENERAL', 'ITBIS 20%', 20, '2100-01-01', null],
        ['ITBIS_REDUCED', 'ITBIS Tasa Reducida 16%', 16, '2013-01-01', null],
        [null, 'QA-Propio', 18, null, null],
      ]);
      expect((await companyTaxes.bringUpToDate(manager, company(second.given))).changed).toBe(0);
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
    }
  });
});
