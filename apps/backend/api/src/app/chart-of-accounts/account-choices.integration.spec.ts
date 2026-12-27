import { ACCOUNT_PURPOSES, type AccountPurpose } from '@virtex/shared/types';
import type { DataSource } from 'typeorm';

import { createTestOrganization, deleteTestOrganizations, describeWithDb, openTestDataSource } from '../common/database/testing/integration-db';
import { assertAccountServes, assertAccountsServe } from '../contracts/accounting/account-purposes';
import { AccountChoicesService } from './account-choices.service';
import type { AccountChoicesQueryDto } from './dto/account-choices.dto';
import { Account } from './entities/account.entity';
import { AccountRole } from './enums/account-enums';

/**
 * What a field offers is what a save accepts (audit 2026-12-27, FU-47).
 *
 * Against the migrated schema: the rule is a condition of the query, so only a real chart says
 * whether an account that serves is left out, or one that does not gets in.
 */
describeWithDb('which account serves what', () => {
  let ds: DataSource;
  let organizationId: string;
  let otherId: string;
  let choices: AccountChoicesService;
  const ids = new Map<string, string>();

  const account = async (
    org: string,
    code: string,
    name: Record<string, string>,
    [type, category, nature]: readonly [string, string, string],
    more: { role?: AccountRole; heading?: boolean; blocked?: boolean; inactive?: boolean; currency?: string } = {},
  ) => {
    const [row] = await ds.query(
      `INSERT INTO accounts (organization_id, code, name, type, category, nature, "isPostable", "isActive", is_blocked_for_posting, system_role, currency, version)
       VALUES ($1, $2, $3::jsonb, $4, $5, $6, $7, $8, $9, $10, $11, 1) RETURNING id`,
      [org, code, JSON.stringify(name), type, category, nature, !more.heading, !more.inactive, !!more.blocked, more.role ?? null, more.currency ?? null],
    );
    if (org === organizationId) ids.set(code, row.id);
    return row.id as string;
  };

  const CURRENT = ['ASSET', 'CURRENT_ASSET', 'DEBIT'] as const;
  const FIXED = ['ASSET', 'NON_CURRENT_ASSET', 'DEBIT'] as const;
  const EXPENSE = ['EXPENSE', 'OPERATING_EXPENSE', 'DEBIT'] as const;
  const DEBT = ['LIABILITY', 'CURRENT_LIABILITY', 'CREDIT'] as const;

  const asked = (over: Partial<AccountChoicesQueryDto>): AccountChoicesQueryDto => ({ purpose: 'any', limit: 50, ...over });
  const codes = async (over: Partial<AccountChoicesQueryDto>) => (await choices.page(organizationId, asked(over))).rows.map((row) => row.code);

  beforeAll(async () => {
    ds = await openTestDataSource();
    organizationId = await createTestOrganization(ds, 'account-choices');
    otherId = await createTestOrganization(ds, 'account-choices-other');
    choices = new AccountChoicesService(ds.getRepository(Account));

    const O = organizationId;
    await account(O, '1100', { es: 'Activo corriente', en: 'Current assets' }, CURRENT, { heading: true });
    await account(O, '1110', { es: 'Caja', en: 'Cash' }, CURRENT, { role: AccountRole.CASH });
    await account(O, '1120', { es: 'Bancos', en: 'Banks' }, CURRENT, { role: AccountRole.BANK });
    await account(O, '1121', { es: 'Segundo banco', en: 'Second bank' }, CURRENT);
    await account(O, '1130', { es: 'Clientes', en: 'Customers' }, CURRENT, { role: AccountRole.ACCOUNTS_RECEIVABLE });
    await account(O, '1140', { es: 'Inventario', en: 'Inventory' }, CURRENT, { role: AccountRole.INVENTORY });
    await account(O, '1160', { es: 'Gastos pagados por anticipado', en: 'Prepaid expenses' }, CURRENT);
    await account(O, '1500', { es: 'Equipos', en: 'Equipment' }, FIXED);
    await account(O, '1590', { es: 'Depreciación acumulada', en: 'Accumulated depreciation' }, ['ASSET', 'NON_CURRENT_ASSET', 'CREDIT'], { role: AccountRole.ACCUMULATED_DEPRECIATION });
    await account(O, '2110', { es: 'Proveedores', en: 'Payables' }, DEBT, { role: AccountRole.ACCOUNTS_PAYABLE });
    await account(O, '2190', { es: 'Fletes por pagar', en: 'Freight accrued' }, DEBT);
    await account(O, '3100', { es: 'Superávit por revaluación', en: 'Revaluation surplus' }, ['EQUITY', 'OWNERS_EQUITY', 'CREDIT']);
    await account(O, '3150', { es: 'Saldos iniciales', en: 'Opening balances' }, ['EQUITY', 'OWNERS_EQUITY', 'CREDIT'], { role: AccountRole.OPENING_BALANCE_EQUITY });
    await account(O, '3300', { es: 'Resultados acumulados', en: 'Retained earnings' }, ['EQUITY', 'RETAINED_EARNINGS', 'CREDIT']);
    await account(O, '4100', { es: 'Ventas', en: 'Sales' }, ['REVENUE', 'OPERATING_REVENUE', 'CREDIT'], { role: AccountRole.SALES_REVENUE });
    await account(O, '5150', { es: 'Ajustes de inventario', en: 'Inventory adjustments' }, EXPENSE, { role: AccountRole.INVENTORY_ADJUSTMENT });
    await account(O, '5700', { es: 'Depreciación', en: 'Depreciation' }, EXPENSE, { role: AccountRole.DEPRECIATION_EXPENSE });
    await account(O, '5755', { es: 'Diferencia cambiaria no realizada', en: 'Unrealized exchange difference' }, EXPENSE, { role: AccountRole.UNREALIZED_FOREX_GAIN_LOSS });
    await account(O, '5900', { es: 'Alquiler', en: 'Rent' }, EXPENSE);
    await account(O, '5910', { es: 'Gasto retirado', en: 'Withdrawn' }, EXPENSE, { inactive: true });
    await account(O, '5920', { es: 'Gasto bloqueado', en: 'Blocked' }, EXPENSE, { blocked: true });
    await account(otherId, '5900', { es: 'Alquiler ajeno', en: 'Another rent' }, EXPENSE);
  });

  afterAll(async () => {
    await ds?.query('DELETE FROM accounts WHERE organization_id = ANY($1::uuid[])', [[organizationId, otherId]]);
    await deleteTestOrganizations(ds, organizationId, otherId);
    await ds?.destroy();
  });

  const EXPECTED: Record<AccountPurpose, string[]> = {
    any: ['1100', '1110', '1120', '1121', '1130', '1140', '1160', '1500', '1590', '2110', '2190', '3100', '3150', '3300', '4100', '5150', '5700', '5755', '5900', '5910', '5920'],
    posting: ['1110', '1120', '1121', '1130', '1140', '1160', '1500', '1590', '2110', '2190', '3100', '3150', '3300', '4100', '5150', '5700', '5755', '5900'],
    // Neither money, customers, the exchange difference nor the depreciation.
    purchase: ['1121', '1140', '1160', '1500', '5900'],
    supplier_credit: ['1121', '1160', '1500', '5150', '5900'],
    supplier_opening: ['1110', '1120', '1121', '1130', '1140', '1160', '1500', '1590', '2190', '3100', '3150', '3300', '4100', '5150', '5700', '5755', '5900'],
    landed_cost: ['1121', '1160', '1500', '2190', '5900'],
    // The second bank, beside the first one; not what was paid ahead (QA A-06).
    money: ['1110', '1120', '1121'],
    investment: ['1121', '1160', '1500'],
    asset_cost: ['1500'],
    asset_accumulated_depreciation: ['1590'],
    asset_depreciation_expense: ['5700', '5900'],
    asset_revaluation_surplus: ['3100'],
    asset_acquisition: ['1110', '1120', '1121', '1130', '1140', '1160', '2110', '2190', '3100', '3150', '3300', '4100', '5150', '5700', '5755', '5900'],
    asset_disposal_proceeds: ['1110', '1120', '1121', '1130'],
    asset_gain: ['4100'],
    asset_loss: ['5900'],
  };

  it.each(ACCOUNT_PURPOSES)('offers for «%s» the accounts that serve, and accepts exactly those', async (purpose) => {
    expect(await codes({ purpose })).toEqual(EXPECTED[purpose]);
    for (const [code, id] of ids) {
      const saved = assertAccountServes(ds, organizationId, id, purpose);
      if (EXPECTED[purpose].includes(code)) await expect(saved).resolves.toBeUndefined();
      else await expect(saved).rejects.toMatchObject({ params: { code } });
    }
  });

  it('counts after choosing: a full page is all of accounts that serve, and says there are more', async () => {
    const page = await choices.page(organizationId, asked({ purpose: 'purchase', limit: 3 }));
    expect(page.rows.map((row) => row.code)).toEqual(['1121', '1140', '1160']);
    expect(page.more).toBe(true);
    expect((await choices.page(organizationId, asked({ purpose: 'purchase', limit: 5 }))).more).toBe(false);
  });

  it('finds by code and by the name in any language, and not by the letters that name the language', async () => {
    expect(await codes({ search: '159' })).toEqual(['1590']);
    expect(await codes({ search: 'freight' })).toEqual(['2190']);
    expect(await codes({ search: 'fletes' })).toEqual(['2190']);
    expect(await codes({ search: '%' })).toEqual([]);
    // «en» is a key of every name; what is searched is what the name says.
    expect(await codes({ search: 'en' })).not.toContain('1120');
  });

  it('names one that is already chosen, whatever happened to it since, and never another company’s', async () => {
    expect(await codes({ purpose: 'purchase', ids: [ids.get('5910') as string] })).toEqual(['5910']);
    const [theirs] = await ds.query('SELECT id FROM accounts WHERE organization_id = $1', [otherId]);
    expect(await codes({ ids: [theirs.id] })).toEqual([]);
    await expect(assertAccountServes(ds, organizationId, theirs.id, 'any')).rejects.toMatchObject({ messageKey: 'chart_of_accounts.choice.not_found' });
  });

  it('keeps to the types a field asks for', async () => {
    expect(await codes({ purpose: 'posting', types: ['EQUITY', 'REVENUE'] })).toEqual(['3100', '3150', '3300', '4100']);
  });

  it('keeps to the ones that take entries in the currency asked for, and to the part the chart marks', async () => {
    const dollars = await account(organizationId, '1122', { es: 'Banco en dólares' }, CURRENT, { currency: 'USD' });
    try {
      expect(await codes({ purpose: 'money', currency: 'DOP' })).toEqual(['1110', '1120', '1121']);
      expect(await codes({ purpose: 'money', currency: 'USD' })).toEqual(['1110', '1120', '1121', '1122']);
      const [shown] = (await choices.page(organizationId, asked({ ids: [dollars] }))).rows;
      expect(shown).toEqual({ id: dollars, code: '1122', name: { es: 'Banco en dólares' }, type: 'ASSET', currency: 'USD' });
    } finally {
      ids.delete('1122');
      await ds.query('DELETE FROM accounts WHERE id = $1', [dollars]);
    }
    expect(await codes({ purpose: 'posting', role: AccountRole.OPENING_BALANCE_EQUITY })).toEqual(['3150']);
  });

  it('says whether the account takes no entries or serves something else', async () => {
    const refusal = (code: string) => assertAccountsServe(ds, organizationId, [ids.get('5900'), null, undefined, ids.get(code)], 'purchase');
    await expect(refusal('5920')).rejects.toMatchObject({ messageKey: 'chart_of_accounts.choice.takes_no_entries', params: { code: '5920' } });
    await expect(refusal('1130')).rejects.toMatchObject({ messageKey: 'chart_of_accounts.choice.not_for.purchase', params: { code: '1130' } });
    await expect(assertAccountsServe(ds, organizationId, [null, undefined], 'purchase')).resolves.toBeUndefined();
  });

  it('knows the stock and the payables by the settings too, in a chart without roles', async () => {
    await ds.query('INSERT INTO organization_settings (organization_id, base_currency, default_inventory_id, default_accounts_payable_id) VALUES ($1, \'DOP\', $2, $3)', [organizationId, ids.get('1160'), ids.get('2190')]);
    try {
      await expect(assertAccountServes(ds, organizationId, ids.get('1160'), 'supplier_credit')).rejects.toMatchObject({ messageKey: 'chart_of_accounts.choice.not_for.supplier_credit' });
      await expect(assertAccountServes(ds, organizationId, ids.get('2190'), 'supplier_opening')).rejects.toMatchObject({ messageKey: 'chart_of_accounts.choice.not_for.supplier_opening' });
    } finally {
      await ds.query('DELETE FROM organization_settings WHERE organization_id = $1', [organizationId]);
    }
  });

  it('takes any asset nobody claims as money in a chart that names none', async () => {
    const bare = await createTestOrganization(ds, 'account-choices-bare');
    try {
      await account(bare, '10', { es: 'Banco' }, CURRENT);
      await account(bare, '20', { es: 'Deudas' }, DEBT);
      expect((await choices.page(bare, asked({ purpose: 'money' }))).rows.map((row) => row.code)).toEqual(['10']);
    } finally {
      await ds.query('DELETE FROM accounts WHERE organization_id = $1', [bare]);
      await deleteTestOrganizations(ds, bare);
    }
  });
});
