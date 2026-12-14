import { DataSource } from 'typeorm';
import { describeWithDb } from '../../common/database/testing/integration-db';
import { patchDataAccessForTenancy } from './tenant-repository.patch';
import { runAsTenantJob } from './tenant-job';
import { runInTenantContext } from './tenant-context';

/**
 * A background job runs ALL its data access on the one connection it pins (audit 2026-12-14, P-03).
 *
 * Twenty electronic POS sales at once started twenty seal jobs; each pinned a pool slot, then asked
 * the pool for another through `dataSource.query`, and none ever gave one back: the API stopped
 * answering every tenant. With a pool of ONE connection the same shape is a single job: before the
 * fix it waited forever, and this suite timed out.
 */
describeWithDb('background jobs and the connection pool (P-03)', () => {
  jest.setTimeout(30_000);
  let ds: DataSource;
  const organizationId = '00000000-0000-4000-8000-0000000000a3';
  const within = <T>(work: Promise<T>) =>
    Promise.race([work, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('waited on the pool: a second connection')), 5_000))]);

  beforeAll(async () => {
    // Installed before the DataSource exists, as `TenancyModule` does in the application.
    patchDataAccessForTenancy();
    ds = await new DataSource({
      type: 'postgres',
      host: process.env['DB_HOST'],
      port: Number(process.env['DB_PORT'] ?? 5432),
      username: process.env['DB_USERNAME'],
      password: process.env['DB_PASSWORD'] || undefined,
      database: process.env['DB_NAME'],
      synchronize: false,
      logging: false,
      entities: [],
      extra: { max: 1 },
    }).initialize();
  });
  afterAll(() => ds?.destroy());

  const tenantSeen = (rows: Array<{ org: string | null }>) => rows[0]?.org;

  it('dataSource.query inside a job runs on the job’s connection, with its tenant', async () => {
    const rows = await within(
      runAsTenantJob(ds, organizationId, () => ds.query(`SELECT current_setting('app.current_organization', true) AS org`)),
    );
    expect(tenantSeen(rows)).toBe(organizationId);
  });

  it('dataSource.manager inside a job is the job’s manager', async () => {
    const rows = await within(
      runAsTenantJob(ds, organizationId, () => ds.manager.query(`SELECT current_setting('app.current_organization', true) AS org`)),
    );
    expect(tenantSeen(rows)).toBe(organizationId);
  });

  it('a transaction and a raw query in the same job share the connection', async () => {
    const result = await within(
      runAsTenantJob(ds, organizationId, () =>
        ds.transaction(async (manager) => {
          await manager.query(`SELECT 1`);
          return ds.query(`SELECT pg_backend_pid() = $1::int AS same`, [(await manager.query(`SELECT pg_backend_pid() AS pid`))[0].pid]);
        }),
      ),
    );
    expect(result[0].same).toBe(true);
  });

  it('the connection goes back clean: outside a job nothing is diverted and no tenant lingers', async () => {
    await within(runAsTenantJob(ds, organizationId, () => ds.query(`SELECT 1`)));
    const rows = await within(ds.query(`SELECT current_setting('app.current_organization', true) AS org`));
    expect(tenantSeen(rows) || null).toBeNull();
  });

  it('a request context is left as it was: dataSource.manager is the default one', async () => {
    const runner = ds.createQueryRunner();
    await runner.connect();
    try {
      const store = { organizationId, manager: ds.createEntityManager(runner) };
      const manager = runInTenantContext(store, () => ds.manager);
      expect(manager).not.toBe(store.manager);
    } finally {
      await runner.release();
    }
  });

  it('work that outlives its job falls back to the pool instead of a released connection', async () => {
    let late: Promise<unknown> = Promise.resolve();
    await within(
      runAsTenantJob(ds, organizationId, async () => {
        late = new Promise((resolve) => setTimeout(resolve, 50)).then(() => ds.query(`SELECT 1 AS one`));
      }),
    );
    await expect(within(late)).resolves.toEqual([{ one: 1 }]);
  });
});
