import { DataSource } from 'typeorm';
import { AccountRole } from '../../contracts/accounting/account-role.contract';
import { AccountDeterminationRegistry } from '../../contracts/accounting/account-determination.contract';
import { createTestOrganization, describeWithDb, dropTestOrganization, openTestDataSource } from '../../common/database/testing/integration-db';
import { AccountDeterminationService } from './account-determination.service';

/**
 * Which account a subledger posts a concept to (ARQ-02): one rule, against the migrated schema.
 *
 * The case that mattered is the second: a person re-points the receivable on the settings screen.
 * Sales read the column and collections read the chart's role, so the invoice debited the new
 * account and its collection credited the old one — the subledger stopped reconciling with the
 * ledger and nothing said so. Every subledger now asks here, and here the column wins.
 */
describeWithDb('account determination: the settings column, else the chart role', () => {
  let ds: DataSource;
  let organizationId: string;
  let otherOrganizationId: string;
  let tagged: string;
  let repointed: string;
  let advances: string;
  const accounts = new AccountDeterminationRegistry();

  /** A person re-pointing a default account on the settings screen, as the screen writes it. */
  const repoint = (manager: DataSource['manager'], column: string, accountId: string) =>
    // The default accounts live in chart-of-accounts' own table since ARQ-03.
    manager.query(
      `INSERT INTO account_defaults (organization_id, "${column}") VALUES ($1, $2)
       ON CONFLICT (organization_id) DO UPDATE SET "${column}" = EXCLUDED."${column}"`,
      [organizationId, accountId],
    );

  const account = async (orgId: string, code: string, role: AccountRole | null) =>
    (
      await ds.query(
        `INSERT INTO accounts (organization_id, code, name, type, category, nature, "isPostable", system_role, version)
         VALUES ($1, $2, $3::jsonb, 'ASSET', 'CURRENT_ASSET', 'DEBIT', true, $4, 1) RETURNING id`,
        [orgId, code, JSON.stringify({ es: `Cuenta ${code}` }), role],
      )
    )[0].id as string;

  beforeAll(async () => {
    ds = await openTestDataSource();
    organizationId = await createTestOrganization(ds, 'account-determination');
    otherOrganizationId = await createTestOrganization(ds, 'account-determination-other');
    new AccountDeterminationService(accounts).onModuleInit();

    tagged = await account(organizationId, '1201', AccountRole.ACCOUNTS_RECEIVABLE);
    repointed = await account(organizationId, '1202', null);
    advances = await account(organizationId, '2105', AccountRole.CUSTOMER_ADVANCES);
    await ds.query(`INSERT INTO organization_settings (organization_id, base_currency) VALUES ($1, 'DOP')`, [organizationId]);
  });

  afterAll(async () => {
    if (ds?.isInitialized && otherOrganizationId) {
      await ds.query(`DELETE FROM organizations WHERE id = $1`, [otherOrganizationId]);
    }
    await dropTestOrganization(ds, organizationId);
  });

  it('answers with the account the chart tags with the role when the column is empty', async () => {
    await expect(accounts.accountFor(ds.manager, organizationId, AccountRole.ACCOUNTS_RECEIVABLE)).resolves.toBe(tagged);
  });

  it('a column a person re-pointed wins over the role, for every caller', async () => {
    await repoint(ds.manager, 'default_accounts_receivable_id', repointed);

    await expect(accounts.accountFor(ds.manager, organizationId, AccountRole.ACCOUNTS_RECEIVABLE)).resolves.toBe(repointed);
    // The batch form agrees with the single one: sales and collections ask in different shapes.
    const many = await accounts.accountsFor(ds.manager, organizationId, [
      AccountRole.ACCOUNTS_RECEIVABLE,
      AccountRole.CUSTOMER_ADVANCES,
      AccountRole.FOREX_GAIN_LOSS,
    ]);
    expect(many).toEqual({
      [AccountRole.ACCOUNTS_RECEIVABLE]: repointed,
      [AccountRole.CUSTOMER_ADVANCES]: advances,
      [AccountRole.FOREX_GAIN_LOSS]: null,
    });
  });

  it('reads on the caller transaction, and never another company', async () => {
    await ds.transaction(async (manager) => {
      await repoint(manager, 'default_customer_advances_account_id', repointed);
      await expect(accounts.accountFor(manager, organizationId, AccountRole.CUSTOMER_ADVANCES)).resolves.toBe(repointed);
    });
    await expect(accounts.accountFor(ds.manager, otherOrganizationId, AccountRole.ACCOUNTS_RECEIVABLE)).resolves.toBeNull();
    await expect(accounts.account(ds.manager, otherOrganizationId, tagged)).resolves.toBeNull();
  });

  it('describes an account of the company, enough for a subledger to refuse it', async () => {
    await expect(accounts.account(ds.manager, organizationId, tagged)).resolves.toMatchObject({
      id: tagged,
      code: '1201',
      isActive: true,
      isPostable: true,
      systemRole: AccountRole.ACCOUNTS_RECEIVABLE,
    });
  });
});
