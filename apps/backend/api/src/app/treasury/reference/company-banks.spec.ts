import { DataSource } from 'typeorm';
import { createTestOrganization, describeWithDb, dropTestOrganization, openTestDataSource } from '../../common/database/testing/integration-db';
import type { PublishedContent } from '../../markets';
import { Bank } from '../entities/bank.entity';
import { companyBanks } from './company-banks';

jest.setTimeout(60_000);

const entry = (code: string, over: object = {}) => ({
  code, name: `QA ${code}`, legalName: `QA ${code}, S. A.`, kind: 'multiple_bank', swiftBic: null, localCode: null, taxId: null, source: 'https://example.com', ...over,
});

describeWithDb('The official list of banks in a company’s catalogue', () => {
  let ds: DataSource;
  let organizationId: string;
  let given: Parameters<typeof companyBanks.bringUpToDate>[1]['given'] = null;
  const bring = async (...banks: object[]) => {
    const update = await ds.transaction((manager) => companyBanks.bringUpToDate(manager, { organizationId, country: 'DO', content: { banks } as unknown as PublishedContent, given }));
    given = update.given;
    return update.changed;
  };
  const bank = (code: string) => ds.manager.findOneBy(Bank, { organizationId, referenceCode: code });

  beforeAll(async () => {
    ds = await openTestDataSource();
    organizationId = await createTestOrganization(ds, 'QA-company-banks');
    await ds.manager.save(ds.manager.create(Bank, { organizationId, name: 'QA uno', localCode: 'MÍO' }));
  });
  afterAll(async () => dropTestOrganization(ds, organizationId));

  it('recognises what the company had, adds the rest and does nothing the second time', async () => {
    const list = [entry('UNO', { swiftBic: 'QAUNDOSD' }), entry('DOS'), entry('TRES')];
    expect(await bring(...list)).toBe(3);
    expect(await ds.manager.countBy(Bank, { organizationId })).toBe(3);
    expect(await bank('UNO')).toMatchObject({ name: 'QA uno', localCode: 'MÍO', swiftBic: null });
    expect(await bring(...list)).toBe(0);
  });

  it('follows a new name and a new BIC onto the accounts, except where the company wrote its own', async () => {
    const dos = await bank('DOS');
    const [account] = await ds.query(`INSERT INTO accounts (organization_id, code, name, type, category, nature, version) VALUES ($1, 'QA-1', '{"es": "QA-Banco"}', 'ASSET', 'CURRENT_ASSET', 'DEBIT', 1) RETURNING id`, [organizationId]);
    await ds.query(`INSERT INTO bank_accounts (organization_id, name, bank_name, bank_id, gl_account_id, currency_code) VALUES ($1, 'QA-Cuenta', 'QA DOS', $2, $3, 'DOP')`, [organizationId, dos?.id, account.id]);
    await ds.manager.update(Bank, { organizationId, referenceCode: 'TRES' }, { name: 'QA el tercero' });
    expect(await bring(entry('UNO', { swiftBic: 'QAUNDOSD' }), entry('DOS', { name: 'QA Dos Unido', swiftBic: 'QADODOSD' }), entry('TRES', { name: 'QA Tres Unido', taxId: '199000001' }))).toBe(2);
    expect(await bank('DOS')).toMatchObject({ name: 'QA Dos Unido', swiftBic: 'QADODOSD' });
    expect(await bank('TRES')).toMatchObject({ name: 'QA el tercero', taxId: '199000001' });
    const [copy] = await ds.query(`SELECT bank_name, swift_bic FROM bank_accounts WHERE organization_id = $1`, [organizationId]);
    expect(copy).toEqual({ bank_name: 'QA Dos Unido', swift_bic: 'QADODOSD' });
  });

  it('does not put back one the company deleted, and retires one that left the list unless it holds an account', async () => {
    await ds.manager.delete(Bank, { organizationId, referenceCode: 'UNO' });
    expect(await bring(entry('UNO'), entry('CUATRO'))).toBe(2);
    expect(await bank('UNO')).toBeNull();
    expect(await bank('TRES')).toMatchObject({ isActive: false });
    expect(await bank('DOS')).toMatchObject({ isActive: true });
    expect(await bank('CUATRO')).toMatchObject({ isActive: true, countryCode: 'DO' });
  });
});
