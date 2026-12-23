import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { createTestOrganization, deleteTestOrganizations, describeWithDb, openTestDataSource } from '../common/database/testing/integration-db';
import { TaxpayerSubjectRegistry } from '../contracts/taxpayer-registry/taxpayer-registry.contract';
import { CustomersTaxpayerSource } from './customers-taxpayer.source';
import { Customer } from './entities/customer.entity';

/** Which customers the taxpayers' registry watches (ADR-0034): those with a number of that country's. */
describeWithDb('CustomersTaxpayerSource', () => {
  const [mine, documented, abroad] = ['199000013', '199000021', '199000031'];
  let dataSource: DataSource;
  let organizationId: string;
  let source: CustomersTaxpayerSource;
  const registry = new TaxpayerSubjectRegistry();
  const names = (found: ReadonlyArray<{ name: string }>) => found.map(({ name }) => name).sort();

  beforeAll(async () => {
    dataSource = await openTestDataSource();
    organizationId = await createTestOrganization(dataSource, 'Clientes vigilados');
    source = new CustomersTaxpayerSource(registry, dataSource.getRepository(Customer));
    source.onModuleInit();
    for (const [name, taxId, type, country] of [
      ['QA-Con guiones', '1-99-00001-3', null, null],
      ['QA-Con documento', documented, 'RNC', 'DO'],
      ['QA-De otro país', abroad, 'NIT', 'CO'],
      ['QA-Sin número', null, null, null],
    ]) {
      await dataSource.query(
        `INSERT INTO customers ("companyName", "taxId", identity_document_type_code, identity_document_country, organization_id) VALUES ($1, $2, $3, $4, $5)`,
        [name, taxId, type, country, organizationId],
      );
    }
  });
  afterAll(async () => {
    await dataSource?.query(`DELETE FROM customers WHERE organization_id = $1`, [organizationId]);
    await deleteTestOrganizations(dataSource, organizationId);
    await dataSource?.destroy();
  });

  it('finds them by number however it was typed, only the company’s own, and leaves another country’s alone', async () => {
    expect(registry.get('CUSTOMER')).toBe(source);
    expect(await source.withTaxIds(organizationId, 'DO', [mine])).toMatchObject([{ name: 'QA-Con guiones', taxId: mine }]);
    expect(names(await source.withTaxIds(organizationId, 'DO', [mine, documented, abroad]))).toEqual(['QA-Con documento', 'QA-Con guiones']);
    expect(await source.withTaxIds(randomUUID(), 'DO', [mine])).toEqual([]);
    expect(await source.withTaxIds(organizationId, 'DO', [])).toEqual([]);
  });

  it('gives them all a page at a time, each once', async () => {
    const pages = [await source.records(organizationId, 'DO', 0, 1), await source.records(organizationId, 'DO', 1, 1), await source.records(organizationId, 'DO', 2, 1)];
    expect(names(pages.flat())).toEqual(['QA-Con documento', 'QA-Con guiones']);
  });
});
