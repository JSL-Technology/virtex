import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { defer, firstValueFrom } from 'rxjs';
import { DataSource } from 'typeorm';
import { describeWithDb } from '../../common/database/testing/integration-db';
import { patchDataAccessForTenancy } from './tenant-repository.patch';
import { runAsTenantJob } from './tenant-job';
import { TenantConnectionInterceptor } from './tenant-connection.interceptor';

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

/**
 * The same for requests (2026-12-22). They were left with the second connection, «one extra for a
 * moment», and twenty-five requests of one integrator at once stopped the API for every company:
 * each of the pool's twenty connections was held by a request waiting for another.
 */
describeWithDb('requests and the connection pool', () => {
  jest.setTimeout(60_000);
  const organizationId = '00000000-0000-4000-8000-0000000000a4';
  const pools: DataSource[] = [];

  beforeAll(() => patchDataAccessForTenancy());
  afterAll(() => Promise.all(pools.map((pool) => pool.destroy())));

  async function poolOf(max: number, connectionTimeoutMillis = 10_000): Promise<{ ds: DataSource; request: <T>(work: (ds: DataSource) => Promise<T>) => Promise<T> }> {
    const ds = await new DataSource({
      type: 'postgres',
      host: process.env['DB_HOST'],
      port: Number(process.env['DB_PORT'] ?? 5432),
      username: process.env['DB_USERNAME'],
      password: process.env['DB_PASSWORD'] || undefined,
      database: process.env['DB_NAME'],
      entities: [],
      extra: { max, connectionTimeoutMillis },
    }).initialize();
    pools.push(ds);
    const interceptor = new TenantConnectionInterceptor(ds, new Reflector());
    const context = {
      getType: () => 'http',
      switchToHttp: () => ({ getRequest: () => ({ user: { id: null, organizationId } }), getResponse: () => ({}) }),
      getHandler: () => () => undefined,
      getClass: () => class {},
    } as unknown as ExecutionContext;
    return { ds, request: (work) => firstValueFrom(interceptor.intercept(context, { handle: () => defer(() => work(ds)) })) as never };
  }

  const pid = async (db: Pick<DataSource, 'query'>) => (await db.query(`SELECT pg_backend_pid() AS pid`))[0].pid as number;
  const org = async (db: Pick<DataSource, 'query'>) => (await db.query(`SELECT current_setting('app.current_organization', true) AS org`))[0].org as string;

  it('answers a burst many times the pool, whatever way each request reaches the database', async () => {
    const { request } = await poolOf(4);
    const seen = await Promise.all(
      Array.from({ length: 60 }, (_, n) =>
        request(async (ds) => {
          if (n % 3 === 0) return org(ds);
          if (n % 3 === 1) return org(ds.manager);
          // The one that does need two at once: what is committed, seen from inside a transaction.
          return ds.transaction(async (manager) => {
            await manager.query(`SELECT pg_sleep(0.01)`);
            return org(ds);
          });
        }),
      ),
    );
    expect(seen).toEqual(Array(60).fill(organizationId));
  });

  it('uses the connection the request holds, with a pool of one', async () => {
    const { request } = await poolOf(1);
    await expect(request(async (ds) => [await org(ds), await org(ds.manager), (await pid(ds)) === (await pid(ds.manager))])).resolves.toEqual([organizationId, organizationId, true]);
  });

  it('and another while the request has a transaction open: it reads what is committed, and its writes survive a rollback', async () => {
    const { ds: outside, request } = await poolOf(4);
    await outside.query(`DROP TABLE IF EXISTS "connection_turns_probe"`);
    await outside.query(`CREATE UNLOGGED TABLE "connection_turns_probe" ("what" text)`);
    try {
      const counts = await request(async (ds) => {
        const count = async (db: Pick<DataSource, 'query'>) => (await db.query(`SELECT count(*)::int AS n FROM "connection_turns_probe"`))[0].n as number;
        const inside: number[] = [];
        await ds
          .transaction(async (manager) => {
            await manager.query(`INSERT INTO "connection_turns_probe" VALUES ('dentro')`);
            inside.push(await count(manager), await count(ds), await count(ds.manager));
            await ds.query(`INSERT INTO "connection_turns_probe" VALUES ('fuera')`);
            throw new Error('se deshace');
          })
          .catch(() => undefined);
        return [...inside, await count(ds)];
      });
      expect(counts).toEqual([1, 0, 0, 1]);
      await expect(outside.query(`SELECT "what" FROM "connection_turns_probe"`)).resolves.toEqual([{ what: 'fuera' }]);
    } finally {
      await outside.query(`DROP TABLE "connection_turns_probe"`);
    }
  });

  it('gives every connection back clean, however the request ended', async () => {
    const { ds, request } = await poolOf(2);
    await Promise.allSettled(Array.from({ length: 10 }, (_, n) => request(async () => (n % 2 ? org(ds) : Promise.reject(new Error('falla'))))));
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expect(Promise.all([org(ds), org(ds)])).resolves.toEqual([expect.not.stringContaining('-'), expect.not.stringContaining('-')]);
  });

  it('refuses with a 503, instead of waiting for ever, what finds no connection in time; the next one is served', async () => {
    const { request } = await poolOf(1, 200);
    const slow = request((ds) => ds.query(`SELECT pg_sleep(0.6)`));
    await expect(request(org)).rejects.toMatchObject({ status: 503, code: 'SERVER_BUSY' });
    await slow;
    await expect(request(org)).resolves.toBe(organizationId);
  });
});
