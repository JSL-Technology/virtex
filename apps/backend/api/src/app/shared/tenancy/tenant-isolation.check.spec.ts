import { TenantIsolationCheck } from './tenant-isolation.check';
import { environmentWith } from '../../config/testing/environment';

/**
 * The boot-time proof that tenant isolation applies to the application's connection.
 *
 * Only the branches that decide whether the application serves at all are tested here; the SQL
 * itself runs against Postgres in `verify:rls-runtime`.
 */
describe('TenantIsolationCheck', () => {
  const check = (query: jest.Mock, nodeEnv = 'production') =>
    new TenantIsolationCheck({ options: { type: 'postgres' }, query } as never, environmentWith({ NODE_ENV: nodeEnv }));

  const enforcing = { user: 'virtex_app', bypasses: false, policies: 120, exempt: 0 };

  it('refuses to start in production when the check itself cannot run', async () => {
    // A role that cannot read the catalogues is exactly the misconfiguration being looked for;
    // it used to disable the check with a warning.
    const query = jest.fn().mockRejectedValue(new Error('permission denied for table pg_authid'));
    await expect(check(query).onApplicationBootstrap()).rejects.toThrow(/could not verify/);
  });

  it('tolerates a failing check in development', async () => {
    const query = jest.fn().mockRejectedValue(new Error('boom'));
    await expect(check(query, 'development').onApplicationBootstrap()).resolves.toBeUndefined();
  });

  it('starts when isolation applies and covers the schema', async () => {
    const query = jest.fn().mockResolvedValueOnce([enforcing]).mockResolvedValueOnce([]);
    await expect(check(query).onApplicationBootstrap()).resolves.toBeUndefined();
  });

  it('refuses to start in production for a role that bypasses row-level security', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([{ ...enforcing, user: 'postgres', bypasses: true }])
      .mockResolvedValueOnce([]);
    await expect(check(query).onApplicationBootstrap()).rejects.toThrow(/does not apply/);
  });

  it('refuses to start in production when a table is neither covered nor classified', async () => {
    const query = jest
      .fn()
      .mockResolvedValueOnce([enforcing])
      .mockResolvedValueOnce([{ schema: 'public', table: 'brand_new_table', protected: false }]);
    await expect(check(query).onApplicationBootstrap()).rejects.toThrow(/does not cover.*brand_new_table/);
  });

  it('takes the control plane\'s tables by their qualified names, and covers them', async () => {
    const controlPlane = ['cells', 'subscriber_organizations', 'tenants', 'organization_members'].map((table) => ({
      schema: 'control_plane',
      table,
      protected: false,
    }));
    const query = jest
      .fn()
      .mockResolvedValueOnce([enforcing])
      .mockResolvedValueOnce([{ schema: 'public', table: 'customers', protected: true }, ...controlPlane]);
    await expect(check(query).onApplicationBootstrap()).resolves.toBeUndefined();
  });

  it('refuses to start in production for a table in a schema the application does not declare', async () => {
    // Even one carrying a policy: a schema nobody declared is outside the classification entirely.
    const query = jest
      .fn()
      .mockResolvedValueOnce([enforcing])
      .mockResolvedValueOnce([{ schema: 'finance', table: 'ledgers', protected: true }]);
    await expect(check(query).onApplicationBootstrap()).rejects.toThrow(/does not cover.*finance\.ledgers/);
  });
});
