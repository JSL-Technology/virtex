import { DataSource, QueryRunner } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { describeWithDb, openTestDataSource } from '../common/database/testing/integration-db';
import { TenantIsolationCheck } from '../shared/tenancy/tenant-isolation.check';

/**
 * R-14: no managed PostgreSQL grants a superuser, so the schema's owner has to be able to maintain it
 * as a plain role. Each case runs as one, on a table of its own, and leaves nothing behind.
 */
// AUDIT-005: administrator by design — the subject is what the schema's owner can maintain as a plain role (R-14); each case creates its own plain role and switches to it, and to virtex_app, explicitly.
describeWithDb('the owner of the schema, when it is no superuser', () => {
  let ds: DataSource;
  let q: QueryRunner;
  const one = '11111111-1111-4111-8111-111111111111';
  const other = '22222222-2222-4222-8222-222222222222';
  const rows = async () => (await q.query(`SELECT count(*)::int AS n FROM owned_by_plain_role`))[0].n;
  const maintain = async () => (await q.query(`SELECT virtex_let_owner_maintain() AS n`))[0].n;

  beforeAll(async () => {
    ds = await openTestDataSource();
  });
  afterAll(async () => ds?.destroy());

  beforeEach(async () => {
    q = ds.createQueryRunner();
    await q.startTransaction();
    await q.query(`CREATE ROLE plain_owner NOLOGIN NOSUPERUSER NOBYPASSRLS`);
    await q.query(`GRANT USAGE, CREATE ON SCHEMA public TO plain_owner`);
    await q.query(`GRANT EXECUTE ON FUNCTION virtex_let_owner_maintain() TO plain_owner`);
    await q.query(`SET LOCAL ROLE plain_owner`);
    await q.query(`CREATE TABLE owned_by_plain_role (organization_id uuid NOT NULL)`);
    await q.query(`INSERT INTO owned_by_plain_role VALUES ($1), ($2)`, [one, other]);
    await q.query(`GRANT SELECT ON owned_by_plain_role TO virtex_app`);
    await q.query(`ALTER TABLE owned_by_plain_role ENABLE ROW LEVEL SECURITY`);
    await q.query(`ALTER TABLE owned_by_plain_role FORCE ROW LEVEL SECURITY`);
    await q.query(`CREATE POLICY tenant_isolation ON owned_by_plain_role
      USING (organization_id = nullif(current_setting('app.current_organization', true), '')::uuid)`);
  });
  afterEach(async () => {
    await q.rollbackTransaction();
    await q.release();
  });

  it('sees and corrects every row once it has its policy, and no row before', async () => {
    expect(await rows()).toBe(0);
    expect(await maintain()).toBe(1);
    expect(await rows()).toBe(2);
    expect((await q.query(`UPDATE owned_by_plain_role SET organization_id = organization_id`))[1]).toBe(2);
    expect(await maintain()).toBe(0);
  });

  it('leaves the application where it was: its own company and no other', async () => {
    await maintain();
    await q.query(`RESET ROLE`);
    await q.query(`SET LOCAL ROLE virtex_app`);
    expect(await rows()).toBe(0);
    await q.query(`SELECT set_config('app.current_organization', $1, true)`, [one]);
    expect(await rows()).toBe(1);
  });

  it('gives the policy to the new owner of a table that changed hands', async () => {
    await maintain();
    await q.query(`RESET ROLE`);
    await q.query(`CREATE ROLE plain_owner_too NOLOGIN NOSUPERUSER NOBYPASSRLS`);
    await q.query(`GRANT USAGE, CREATE ON SCHEMA public TO plain_owner_too`);
    await q.query(`GRANT EXECUTE ON FUNCTION virtex_let_owner_maintain() TO plain_owner_too`);
    await q.query(`ALTER TABLE owned_by_plain_role OWNER TO plain_owner_too`);
    await q.query(`SET LOCAL ROLE plain_owner_too`);
    expect(await rows()).toBe(0);
    expect(await maintain()).toBe(1);
    expect(await rows()).toBe(2);
  });

  it('is refused by the API as the role to serve with', async () => {
    const environment = jest.replaceProperty(process, 'env', { ...process.env, NODE_ENV: 'production' });
    const check = new TenantIsolationCheck({ options: { type: 'postgres' }, query: q.query.bind(q) } as never, new ConfigService());
    // The coverage of the schema has its own tests; here the table is one that nobody declared.
    jest.spyOn(check as never, 'assertCoverage').mockResolvedValue(undefined as never);
    await expect(check.onApplicationBootstrap()).resolves.toBeUndefined();
    await maintain();
    await expect(check.onApplicationBootstrap()).rejects.toThrow(/does not apply to this connection .*plain_owner.* 1 tabla/);
    environment.restore();
  });
});
