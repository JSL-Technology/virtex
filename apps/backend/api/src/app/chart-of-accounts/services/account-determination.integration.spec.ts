import { EntityManager } from 'typeorm';
import { AccountRole } from '../../contracts/accounting/account-role.contract';
import { AccountDeterminationRegistry } from '../../contracts/accounting/account-determination.contract';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  dropTestOrganization,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';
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
  let db: AppRoleHarness;
  let organizationId: string;
  let otherOrganizationId: string;
  let tagged: string;
  let repointed: string;
  let advances: string;
  const accounts = new AccountDeterminationRegistry();

  /** A person re-pointing a default account on the settings screen, as the screen writes it. */
  const repoint = (manager: EntityManager, column: string, accountId: string) =>
    // The default accounts live in chart-of-accounts' own table since ARQ-03.
    manager.query(
      `INSERT INTO account_defaults (organization_id, "${column}") VALUES ($1, $2)
       ON CONFLICT (organization_id) DO UPDATE SET "${column}" = EXCLUDED."${column}"`,
      [organizationId, accountId],
    );

  const account = async (orgId: string, code: string, role: AccountRole | null) =>
    (
      await db.admin.query(
        `INSERT INTO accounts (organization_id, code, name, type, category, nature, "isPostable", system_role, version, effective_from)
         VALUES ($1, $2, $3::jsonb, 'ASSET', 'CURRENT_ASSET', 'DEBIT', true, $4, 1, '2000-01-01') RETURNING id`,
        [orgId, code, JSON.stringify({ es: `Cuenta ${code}` }), role],
      )
    )[0].id as string;

  beforeAll(async () => {
    db = await openAppRoleHarness();
    organizationId = await createTestOrganization(db.admin, 'account-determination');
    otherOrganizationId = await createTestOrganization(db.admin, 'account-determination-other');
    new AccountDeterminationService(accounts).onModuleInit();

    tagged = await account(organizationId, '1201', AccountRole.ACCOUNTS_RECEIVABLE);
    repointed = await account(organizationId, '1202', null);
    advances = await account(organizationId, '2105', AccountRole.CUSTOMER_ADVANCES);
    await db.admin.query(`INSERT INTO organization_settings (organization_id, base_currency) VALUES ($1, 'DOP')`, [organizationId]);
  });

  afterAll(async () => {
    if (db?.admin.isInitialized && otherOrganizationId) {
      await deleteTestOrganizations(db?.admin, otherOrganizationId);
    }
    await dropTestOrganization(db.admin, organizationId);
  });

  afterAll(() => db?.close());

  it('answers with the account the chart tags with the role when the column is empty', () =>
    db.asTenant(organizationId, async () => {
      await expect(accounts.accountFor(db.manager(), organizationId, AccountRole.ACCOUNTS_RECEIVABLE)).resolves.toBe(tagged);
    }));

  it('a column a person re-pointed wins over the role, for every caller', () =>
    db.asTenant(organizationId, async () => {
      await repoint(db.manager(), 'default_accounts_receivable_id', repointed);

      await expect(accounts.accountFor(db.manager(), organizationId, AccountRole.ACCOUNTS_RECEIVABLE)).resolves.toBe(repointed);
      // The batch form agrees with the single one: sales and collections ask in different shapes.
      const many = await accounts.accountsFor(db.manager(), organizationId, [
        AccountRole.ACCOUNTS_RECEIVABLE,
        AccountRole.CUSTOMER_ADVANCES,
        AccountRole.FOREX_GAIN_LOSS,
      ]);
      expect(many).toEqual({
        [AccountRole.ACCOUNTS_RECEIVABLE]: repointed,
        [AccountRole.CUSTOMER_ADVANCES]: advances,
        [AccountRole.FOREX_GAIN_LOSS]: null,
      });
    }));

  // A delivery free of charge (F-07) asks for the giveaway expense the same way: the chart's role
  // until a person points the settings column elsewhere, and nothing when the company has neither.
  it('resolves the giveaway expense of a free delivery: the column, else the role, else none', () =>
    db.asTenant(organizationId, async () => {
      const ask = () => accounts.accountFor(db.manager(), organizationId, AccountRole.GIVEAWAY_EXPENSE);
      await expect(ask()).resolves.toBeNull();

      const chart = await account(organizationId, '6150', AccountRole.GIVEAWAY_EXPENSE);
      await expect(ask()).resolves.toBe(chart);

      const chosen = await account(organizationId, '6151', null);
      await repoint(db.manager(), 'default_giveaway_expense_account_id', chosen);
      await expect(ask()).resolves.toBe(chosen);
    }));

  it('reads on the caller transaction, and never another company', () =>
    db.asTenant(organizationId, async () => {
      await db.uow.transaction(async (manager) => {
        await repoint(manager, 'default_customer_advances_account_id', repointed);
        await expect(accounts.accountFor(manager, organizationId, AccountRole.CUSTOMER_ADVANCES)).resolves.toBe(repointed);
      });
      await expect(accounts.accountFor(db.manager(), otherOrganizationId, AccountRole.ACCOUNTS_RECEIVABLE)).resolves.toBeNull();
      await expect(accounts.account(db.manager(), otherOrganizationId, tagged)).resolves.toBeNull();
    }));

  it('describes an account of the company, enough for a subledger to refuse it', () =>
    db.asTenant(organizationId, async () => {
      await expect(accounts.account(db.manager(), organizationId, tagged)).resolves.toMatchObject({
        id: tagged,
        code: '1201',
        isActive: true,
        isPostable: true,
        systemRole: AccountRole.ACCOUNTS_RECEIVABLE,
      });
    }));
});
