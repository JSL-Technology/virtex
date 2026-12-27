import { AccountDefaults } from '../entities/account-defaults.entity';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';

/**
 * A default account is a reference to an account of the same company, held by its foreign key: an
 * account that goes takes the defaults that named it with it, and a company that goes takes its
 * defaults. Written through the entity, as the account defaults store writes it, on PostgreSQL.
 */
describeWithDb('account defaults reference accounts that exist', () => {
  jest.setTimeout(120_000);

  let db: AppRoleHarness;
  const organizations: string[] = [];

  const company = async (): Promise<string> => {
    const id = await createTestOrganization(db.admin, 'QA-account-defaults-references');
    organizations.push(id);
    return id;
  };

  const account = async (organizationId: string): Promise<string> => {
    const [row] = await db.admin.query<{ id: string }[]>(
      `INSERT INTO "accounts" ("organization_id", "code", "name", "type", "category", "nature", "isPostable", "isActive", "version", "effective_from")
       VALUES ($1, $2, '{"es":"Caja"}', 'ASSET', 'CURRENT_ASSET', 'DEBIT', true, true, 1, '2000-01-01') RETURNING "id"`,
      [organizationId, `11${Math.floor(Math.random() * 1e6)}`],
    );
    return row.id;
  };

  const defaultsOf = (organizationId: string) =>
    db.asTenant(organizationId, (m) => m.getRepository(AccountDefaults).findOneByOrFail({ organizationId }));

  beforeAll(async () => {
    db = await openAppRoleHarness();
  });

  afterAll(async () => {
    if (db) await deleteTestOrganizations(db.admin, ...organizations);
    await db?.close();
  });

  it('clears every default that named an account when the account is deleted', async () => {
    const org = await company();
    const named = await account(org);
    await db.asTenant(org, (m) =>
      m.getRepository(AccountDefaults).save({ organizationId: org, defaultExciseTaxPayableId: named, defaultCashId: named }),
    );
    expect(await defaultsOf(org)).toMatchObject({ defaultExciseTaxPayableId: named, defaultCashId: named });

    await db.admin.query(`DELETE FROM "accounts" WHERE "id" = $1`, [named]);

    expect(await defaultsOf(org)).toMatchObject({ defaultExciseTaxPayableId: null, defaultCashId: null });
  });

  it('goes with its company', async () => {
    const org = await company();
    const named = await account(org);
    await db.asTenant(org, (m) => m.getRepository(AccountDefaults).save({ organizationId: org, defaultExciseTaxPayableId: named }));

    await deleteTestOrganizations(db.admin, org);

    const [left] = await db.admin.query<{ n: number }[]>(`SELECT count(*)::int AS "n" FROM "account_defaults" WHERE "organization_id" = $1`, [org]);
    expect(left.n).toBe(0);
  });
});
