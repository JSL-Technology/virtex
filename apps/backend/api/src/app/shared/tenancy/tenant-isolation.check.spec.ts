import { DECLARES_PERSON_SQL } from '../../common/database/session-declarations';
import { TenantIsolationCheck } from './tenant-isolation.check';

/**
 * The boot-time proof that tenant isolation applies to the application's connection.
 *
 * Only the branches that decide whether the application serves at all are tested here; the SQL
 * itself runs against Postgres in `verify:rls-runtime`.
 */
describe('TenantIsolationCheck', () => {
  const originalEnv = process.env['NODE_ENV'];
  afterEach(() => {
    process.env['NODE_ENV'] = originalEnv;
  });

  /**
   * `bootstrapping` is the one deployment door, read from the validated configuration. The
   * connection's declaration (`session-declarations.ts`) is answered apart, so that `query` stays the
   * sequence of the isolation checks each test describes.
   */
  const check = (query: jest.Mock, bootstrapping = false, declares = true) =>
    new TenantIsolationCheck(
      {
        options: { type: 'postgres' },
        query: (sql: string, ...rest: unknown[]) => (sql === DECLARES_PERSON_SQL ? Promise.resolve([{ declares }]) : query(sql, ...rest)),
      } as never,
      { get: () => bootstrapping } as never,
    );

  it.each(['production', 'development'])(
    'refuses to start in %s when the connection does not declare its person',
    async (environment) => {
      // The person policies would hold it to the previous version's guarantees: not a warning, anywhere.
      process.env['NODE_ENV'] = environment;
      const query = jest.fn().mockResolvedValueOnce([{ user: 'virtex_app', bypasses: false, policies: 120, exempt: 0 }]).mockResolvedValueOnce([]);
      await expect(check(query, false, false).onApplicationBootstrap()).rejects.toThrow(/does not carry app\.declares_person=on/);
      expect(query).not.toHaveBeenCalled();
    },
  );

  const enforcing = { user: 'virtex_app', bypasses: false, policies: 120, exempt: 0 };

  it('refuses to start in production when the check itself cannot run', async () => {
    // A role that cannot read the catalogues is exactly the misconfiguration being looked for;
    // it used to disable the check with a warning.
    process.env['NODE_ENV'] = 'production';
    const query = jest.fn().mockRejectedValue(new Error('permission denied for table pg_authid'));
    await expect(check(query).onApplicationBootstrap()).rejects.toThrow(/could not verify/);
  });

  it('tolerates a failing check in development', async () => {
    process.env['NODE_ENV'] = 'development';
    const query = jest.fn().mockRejectedValue(new Error('boom'));
    await expect(check(query).onApplicationBootstrap()).resolves.toBeUndefined();
  });

  it('starts when isolation applies and covers the schema', async () => {
    process.env['NODE_ENV'] = 'production';
    const query = jest.fn().mockResolvedValueOnce([enforcing]).mockResolvedValueOnce([]);
    await expect(check(query).onApplicationBootstrap()).resolves.toBeUndefined();
  });

  it('refuses to start in production for a role that bypasses row-level security', async () => {
    process.env['NODE_ENV'] = 'production';
    const query = jest
      .fn()
      .mockResolvedValueOnce([{ ...enforcing, user: 'postgres', bypasses: true }])
      .mockResolvedValueOnce([]);
    await expect(check(query).onApplicationBootstrap()).rejects.toThrow(/does not apply/);
  });

  it('refuses to start in production when a table is neither covered nor classified', async () => {
    process.env['NODE_ENV'] = 'production';
    const query = jest
      .fn()
      .mockResolvedValueOnce([enforcing])
      .mockResolvedValueOnce([{ schema: 'public', table: 'brand_new_table', protected: false }]);
    await expect(check(query).onApplicationBootstrap()).rejects.toThrow(/does not cover.*brand_new_table/);
  });

  it('takes the control plane\'s tables by their qualified names, and covers them', async () => {
    process.env['NODE_ENV'] = 'production';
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
    process.env['NODE_ENV'] = 'production';
    const query = jest
      .fn()
      .mockResolvedValueOnce([enforcing])
      .mockResolvedValueOnce([{ schema: 'finance', table: 'ledgers', protected: true }]);
    await expect(check(query).onApplicationBootstrap()).rejects.toThrow(/does not cover.*finance\.ledgers/);
  });
});
