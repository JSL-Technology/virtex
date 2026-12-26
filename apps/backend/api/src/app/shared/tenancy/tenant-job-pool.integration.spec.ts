import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { defer, firstValueFrom } from 'rxjs';
import { DataSource } from 'typeorm';
import { APPLICATION_ROLE, describeWithDb, openTestDataSource } from '../../common/database/testing/integration-db';
import { runAsTenantJob } from './tenant-job';
import { TenantConnectionInterceptor } from './tenant-connection.interceptor';
import { TenantUnitOfWork, UnitOfWorkEndedError } from './tenant-unit-of-work';

/**
 * A pool of the application's role (`virtex_app`, no BYPASSRLS), of the size the case needs: what a
 * unit of work holds is the application's connection, with the policies it has in production.
 */
const applicationPool = (poolSize: number, acquireTimeoutMs?: number) =>
  openTestDataSource({ asRole: APPLICATION_ROLE, poolSize, acquireTimeoutMs });

/**
 * A background job runs ALL its data access on the one connection it pins (audit 2026-12-14, P-03).
 *
 * Twenty electronic POS sales at once started twenty seal jobs; each pinned a pool slot, then asked
 * the pool for another through `dataSource.query`, and none ever gave one back: the API stopped
 * answering every tenant. With a pool of ONE connection the same shape is a single job: a unit of
 * work that asked the pool for a second connection would wait for ever, and this suite times out.
 *
 * The application reaches the database through `TenantUnitOfWork` (ADR-0041), never `DataSource`
 * directly (`verify:data-access`), so that is what is driven here.
 */
describeWithDb('background jobs and the connection pool (P-03)', () => {
  jest.setTimeout(30_000);
  let ds: DataSource;
  let db: TenantUnitOfWork;
  const organizationId = '00000000-0000-4000-8000-0000000000a3';
  const within = <T>(work: Promise<T>) =>
    Promise.race([work, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('waited on the pool: a second connection')), 5_000))]);

  beforeAll(async () => {
    ds = await applicationPool(1);
    db = new TenantUnitOfWork(ds);
  });
  afterAll(() => ds?.destroy());

  const tenantSeen = (rows: Array<{ org: string | null }>) => rows[0]?.org;

  it('db.query inside a job runs on the job’s connection, with its tenant', async () => {
    const rows = await within(
      runAsTenantJob(ds, organizationId, () => db.query(`SELECT current_setting('app.current_organization', true) AS org`)),
    );
    expect(tenantSeen(rows)).toBe(organizationId);
  });

  it('db.manager inside a job is the job’s manager', async () => {
    const rows = await within(
      runAsTenantJob(ds, organizationId, () => db.manager.query(`SELECT current_setting('app.current_organization', true) AS org`)),
    );
    expect(tenantSeen(rows)).toBe(organizationId);
  });

  it('a transaction and a raw query in the same job share the connection', async () => {
    const result = await within(
      runAsTenantJob(ds, organizationId, () =>
        db.transaction(async (manager) => {
          await manager.query(`SELECT 1`);
          return db.query(`SELECT pg_backend_pid() = $1::int AS same`, [(await manager.query(`SELECT pg_backend_pid() AS pid`))[0].pid]);
        }),
      ),
    );
    expect(result[0].same).toBe(true);
  });

  it('the connection goes back clean: outside a job nothing is diverted and no tenant lingers', async () => {
    await within(runAsTenantJob(ds, organizationId, () => db.query(`SELECT 1`)));
    const rows = await within(db.query(`SELECT current_setting('app.current_organization', true) AS org`));
    expect(tenantSeen(rows) || null).toBeNull();
  });

  it('work that outlives its job is refused, never run on a reset or released connection, and the pool goes on serving', async () => {
    let late: Promise<unknown> = Promise.resolve();
    await within(
      runAsTenantJob(ds, organizationId, async () => {
        late = new Promise((resolve) => setTimeout(resolve, 50)).then(() => db.query(`SELECT 1 AS one`));
      }),
    );
    await expect(within(late)).rejects.toBeInstanceOf(UnitOfWorkEndedError);
    // What it should have been: a unit of work of its own, which the pool of one still serves.
    await expect(within(db.run(organizationId, () => db.query(`SELECT 1 AS one`)))).resolves.toEqual([{ one: 1 }]);
  });
});

/**
 * The same for requests (2026-12-22). They were left with the second connection, «one extra for a
 * moment», and twenty-five requests of one integrator at once stopped the API for every company:
 * each of the pool's twenty connections was held by a request waiting for another. Requests now
 * take turns for three quarters of the pool (`ConnectionTurns`); the rest is for a unit of work a
 * request opens of its own (`db.run`), which is the only way one comes to need a second connection.
 */
describeWithDb('requests and the connection pool', () => {
  jest.setTimeout(60_000);
  const organizationId = '00000000-0000-4000-8000-0000000000a4';
  const pools: DataSource[] = [];

  afterAll(() => Promise.all(pools.map((pool) => pool.destroy())));

  /**
   * A scratch table the application may write, made by the schema owner: the application's role
   * creates nothing in the schema (it holds no CREATE), as in production.
   */
  async function probeTable(name: string): Promise<{ owner: DataSource; drop: () => Promise<void> }> {
    const owner = await openTestDataSource();
    pools.push(owner);
    await owner.query(`DROP TABLE IF EXISTS "${name}"`);
    await owner.query(`CREATE UNLOGGED TABLE "${name}" ("what" text)`);
    await owner.query(`GRANT SELECT, INSERT ON "${name}" TO "${APPLICATION_ROLE}"`);
    return { owner, drop: () => owner.query(`DROP TABLE "${name}"`).then(() => undefined) };
  }

  async function poolOf(max: number, connectionTimeoutMillis = 10_000): Promise<{ ds: DataSource; db: TenantUnitOfWork; request: <T>(work: (db: TenantUnitOfWork) => Promise<T>) => Promise<T> }> {
    const ds = await applicationPool(max, connectionTimeoutMillis);
    pools.push(ds);
    const db = new TenantUnitOfWork(ds);
    const interceptor = new TenantConnectionInterceptor(ds, new Reflector());
    const context = {
      getType: () => 'http',
      switchToHttp: () => ({ getRequest: () => ({ user: { id: null, organizationId } }), getResponse: () => ({}) }),
      getHandler: () => () => undefined,
      getClass: () => class {},
    } as unknown as ExecutionContext;
    return { ds, db, request: (work) => firstValueFrom(interceptor.intercept(context, { handle: () => defer(() => work(db)) })) as never };
  }

  const pid = async (db: Pick<DataSource, 'query'>) => (await db.query(`SELECT pg_backend_pid() AS pid`))[0].pid as number;
  const org = async (db: Pick<DataSource, 'query'>) => (await db.query(`SELECT current_setting('app.current_organization', true) AS org`))[0].org as string;

  it('answers a burst many times the pool, whatever way each request reaches the database', async () => {
    const { request } = await poolOf(4);
    const seen = await Promise.all(
      Array.from({ length: 60 }, (_, n) =>
        request(async (db) => {
          if (n % 3 === 0) return org(db);
          if (n % 3 === 1) return org(db.manager);
          return db.transaction(async (manager) => {
            await manager.query(`SELECT pg_sleep(0.01)`);
            return org(db);
          });
        }),
      ),
    );
    expect(seen).toEqual(Array(60).fill(organizationId));
  });

  it('uses the connection the request holds, with a pool of one', async () => {
    const { request } = await poolOf(1);
    await expect(request(async (db) => [await org(db), await org(db.manager), (await pid(db)) === (await pid(db.manager))])).resolves.toEqual([organizationId, organizationId, true]);
  });

  it('with a transaction open, the request’s queries are that transaction; what must survive a rollback goes in a unit of work of its own', async () => {
    const { request } = await poolOf(4);
    const probe = await probeTable('connection_turns_probe');
    try {
      const counts = await request(async (db) => {
        const count = async (on: Pick<DataSource, 'query'>) => (await on.query(`SELECT count(*)::int AS n FROM "connection_turns_probe"`))[0].n as number;
        const inside: number[] = [];
        await db
          .transaction(async (manager) => {
            await manager.query(`INSERT INTO "connection_turns_probe" VALUES ('dentro')`);
            inside.push(await count(manager), await count(db), await count(db.manager));
            // A connection of its own, from the quarter of the pool requests leave free.
            await db.run(organizationId, () => db.query(`INSERT INTO "connection_turns_probe" VALUES ('fuera')`));
            throw new Error('se deshace');
          })
          .then(
            () => Promise.reject(new Error('the transaction should have been rolled back')),
            (error: Error) => expect(error.message).toBe('se deshace'),
          );
        return [...inside, await count(db)];
      });
      expect(counts).toEqual([1, 1, 1, 1]);
      await expect(probe.owner.query(`SELECT "what" FROM "connection_turns_probe"`)).resolves.toEqual([{ what: 'fuera' }]);
    } finally {
      await probe.drop();
    }
  });

  it('work set off without awaiting cannot use the request’s connection once the request is over; a transaction it opened finishes', async () => {
    const { request } = await poolOf(2);
    const probe = await probeTable('connection_late_probe');
    try {
      let late: Promise<unknown> = Promise.resolve();
      let lateTransaction: Promise<unknown> = Promise.resolve();
      await request(async (db) => {
        // After the late transaction below is over: while one is open on the connection, work on it
        // is part of it, as it would be during the request.
        late = new Promise((resolve) => setTimeout(resolve, 400)).then(() => db.query(`SELECT 1`));
        lateTransaction = db.transaction(async (manager) => {
          await manager.query(`SELECT pg_sleep(0.2)`);
          // Still part of the transaction open on the connection: allowed within the grace period.
          await db.query(`INSERT INTO "connection_late_probe" VALUES ('tarde')`);
        });
        return null;
      });
      await expect(late).rejects.toBeInstanceOf(UnitOfWorkEndedError);
      await expect(lateTransaction).resolves.toBeUndefined();
      await expect(probe.owner.query(`SELECT "what" FROM "connection_late_probe"`)).resolves.toEqual([{ what: 'tarde' }]);
    } finally {
      await probe.drop();
    }
  });

  it('gives every connection back clean, however the request ended', async () => {
    const { ds, request } = await poolOf(2);
    await Promise.allSettled(Array.from({ length: 10 }, (_, n) => request(async (db) => (n % 2 ? org(db) : Promise.reject(new Error('falla'))))));
    await new Promise((resolve) => setTimeout(resolve, 100));
    await expect(Promise.all([org(ds), org(ds)])).resolves.toEqual([expect.not.stringContaining('-'), expect.not.stringContaining('-')]);
  });

  it('refuses with a 503, instead of waiting for ever, what finds no connection in time; the next one is served', async () => {
    const { request } = await poolOf(1, 200);
    const slow = request((db) => db.query(`SELECT pg_sleep(0.6)`));
    await expect(request(org)).rejects.toMatchObject({ status: 503, code: 'SERVER_BUSY' });
    await slow;
    await expect(request(org)).resolves.toBe(organizationId);
  });
});
