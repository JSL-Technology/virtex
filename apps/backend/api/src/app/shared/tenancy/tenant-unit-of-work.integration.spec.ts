import { ObjectLiteral, Repository } from 'typeorm';
import { TenantRepository, TenantUnitOfWork } from './tenant-unit-of-work';
import { nestedConnections, observePool } from '../observability/data-access-metrics';
import {
  APPLICATION_ROLE,
  AppRoleHarness,
  createTestOrganization,
  describeWithDb,
  deleteTestOrganizations,
  openAppRoleHarness,
  openTestDataSource,
} from '../../common/database/testing/integration-db';
import { READ_BACK_UNIT_OF_WORK_SQL, openTenantConnection, returnTenantConnection } from './tenant-connection';

/**
 * The tenant table the suite reads and writes, named by table: the unit of work is the subject, and
 * the platform's spec imports no domain's entity (`verify:boundaries`).
 */
const LEDGERS = 'ledgers';

/**
 * `TenantUnitOfWork` routes data access to the tenant's connection by itself (ADR-0041).
 *
 * Run against PostgreSQL as `virtex_app` on TypeORM as published: no prototype is patched. Each
 * property is one the retired tenancy patch used to provide.
 */
describeWithDb('TenantUnitOfWork on an unmodified TypeORM', () => {
  let db: AppRoleHarness;
  let orgA: string;
  let orgB: string;
  let uow: TenantUnitOfWork;
  let ledgers: Repository<ObjectLiteral>;

  const pid = async (run: { query: (sql: string) => Promise<Array<{ pid: number }>> }) => (await run.query(`SELECT pg_backend_pid() AS pid`))[0].pid;

  beforeAll(async () => {
    db = await openAppRoleHarness();
    orgA = await createTestOrganization(db.admin, 'uow-a');
    orgB = await createTestOrganization(db.admin, 'uow-b');
    for (const [org, name] of [[orgA, 'Libro A'], [orgB, 'Libro B']]) {
      await db.admin.query(`INSERT INTO ledgers (organization_id, name, currency, is_default) VALUES ($1, $2, 'DOP', true)`, [org, name]);
    }
    uow = new TenantUnitOfWork(db.app);
    ledgers = uow.getRepository(LEDGERS);
  });

  // Both in one call, then the data source once: the first of two `dropTestOrganization` calls
  // closed it, so the second deleted nothing and that company stayed, run after run (F-31).
  afterAll(async () => {
    await deleteTestOrganizations(db?.admin, orgA, orgB);
    await db?.close();
  });

  it('runs with TypeORM untouched', () => {
    expect(Object.getOwnPropertyDescriptor(Repository.prototype, 'manager')).toBeUndefined();
  });

  it('a repository held in a field reads the company of whichever unit of work is open', async () => {
    expect(ledgers).toBeInstanceOf(TenantRepository);
    const inA = await db.asTenant(orgA, () => ledgers.find());
    const inB = await db.asTenant(orgB, () => ledgers.find());
    expect(inA.map((l) => l.name)).toEqual(['Libro A']);
    expect(inB.map((l) => l.name)).toEqual(['Libro B']);
  });

  it('outside a unit of work it reads no tenant row: the database refuses, not the code', async () => {
    await expect(ledgers.find()).resolves.toEqual([]);
    await expect(uow.query(`SELECT count(*)::int AS n FROM ledgers`)).resolves.toEqual([{ n: 0 }]);
  });

  it('query, manager, transaction and the repository all answer on the unit of work’s one connection', async () => {
    await db.asTenant(orgA, async (manager) => {
      const own = await pid(manager);
      expect(await pid(uow)).toBe(own);
      expect(await pid(uow.manager)).toBe(own);
      expect(await uow.transaction((m) => pid(m))).toBe(own);
      expect(await ledgers.query(`SELECT pg_backend_pid() AS pid`).then((r) => r[0].pid)).toBe(own);
    });
  });

  it('a repository bound to a transaction stays in it, and rolls back with it', async () => {
    await expect(
      db.asTenant(orgA, () =>
        uow.transaction(async (m) => {
          const inTx = m.withRepository(ledgers);
          await inTx.save(inTx.create({ organizationId: orgA, name: 'Efímero', currency: 'DOP', isDefault: false }));
          // Visible inside, through the repository bound to the transaction.
          expect(await inTx.count({ where: { name: 'Efímero' } })).toBe(1);
          throw new Error('rollback');
        }),
      ),
    ).rejects.toThrow('rollback');
    expect(await db.admin.query(`SELECT count(*)::int AS n FROM ledgers WHERE name = 'Efímero'`)).toEqual([{ n: 0 }]);
  });

  it('never hands one pool’s connection to another data source', async () => {
    const administrator = new TenantUnitOfWork(db.admin);
    await db.asTenant(orgA, async (manager) => {
      expect(await pid(administrator)).not.toBe(await pid(manager));
      // The administrator's own pool, with its own privileges: it sees both companies.
      const names = (await administrator.getRepository(LEDGERS).find({ where: [{ organizationId: orgA }, { organizationId: orgB }] })).map((l) => l.name);
      expect(names.sort()).toEqual(['Libro A', 'Libro B']);
    });
  });

  it('tenantManager and organizationId refuse to run without a unit of work', async () => {
    expect(() => uow.tenantManager()).toThrow(/No tenant unit of work/);
    expect(() => uow.organizationId()).toThrow(/No tenant unit of work/);
    await db.asTenant(orgB, async () => {
      expect(uow.organizationId()).toBe(orgB);
      expect(uow.inTenant()).toBe(true);
    });
    expect(uow.inTenant()).toBe(false);
  });

  it('run opens a unit of work of its own, and forEachTenant visits each company asked for in its own', async () => {
    await expect(uow.run(orgB, () => ledgers.find().then((r) => r.map((l) => l.name)))).resolves.toEqual(['Libro B']);

    const seen: Array<[string, string[]]> = [];
    await uow.forEachTenant(async (organizationId) => {
      seen.push([organizationId, (await ledgers.find()).map((l) => l.name)]);
    }, [orgA, orgB]);
    expect(seen).toEqual([
      [orgA, ['Libro A']],
      [orgB, ['Libro B']],
    ]);
  });

  it('counts a connection taken while holding one, and not the unit of work\'s own (AUDIT-002)', async () => {
    observePool(db.app);
    const count = async () => (await nestedConnections.get()).values.reduce((n, v) => n + v.value, 0);
    const before = await count();
    await db.asTenant(orgA, async () => {
      // Through the unit of work: its own connection, nothing acquired.
      await uow.query('SELECT 1');
      await ledgers.find();
      await uow.transaction((manager) => manager.query('SELECT 1'));
      // A unit of work of its own, opened from inside this one: a job, not a nested connection.
      await uow.run(orgB, () => ledgers.find());
    });
    expect(await count()).toBe(before);
    // What verify:data-access keeps application code from doing: the raw data source in a request.
    await db.asTenant(orgA, () => db.app.query('SELECT 1'));
    expect(await count()).toBe(before + 1);
  });

  it('within reuses the open unit of work only for the same company, and opens its own for another', async () => {
    const seen = await db.asTenant(orgA, async () => {
      const outer = await pid(uow);
      const same = await uow.within(orgA, async () => ({ pid: await pid(uow), names: (await ledgers.find()).map((l) => l.name) }));
      const other = await uow.within(orgB, async () => ({ pid: await pid(uow), names: (await ledgers.find()).map((l) => l.name) }));
      return { outer, same, other };
    });
    expect(seen.same).toEqual({ pid: seen.outer, names: ['Libro A'] });
    expect(seen.other.names).toEqual(['Libro B']);
    expect(seen.other.pid).not.toBe(seen.outer);
  });

  // ── The person on the connection (AUDIT-008) ────────────────────────────────

  const PERSON = '0b6f5a3e-2c1d-4e8f-9a7b-6c5d4e3f2a10';
  const IMPERSONATOR = '1c7a6b4f-3d2e-4f9a-8b8c-7d6e5f4a3b21';
  const API_KEY = '2d8b7c5a-4e3f-4a0b-9c9d-8e7f6a5b4c32';
  const claims = async (run: { query: (sql: string) => Promise<Array<Record<string, string | null>>> }) =>
    (await run.query(READ_BACK_UNIT_OF_WORK_SQL))[0];

  it('a request stamps the company, the person, the impersonator, the origin and the API key, and none survives the return', async () => {
    // One connection in the pool, so the next borrow is provably the connection just returned.
    const single = await openTestDataSource({ asRole: APPLICATION_ROLE, poolSize: 1 });
    try {
      const { runner } = await openTenantConnection(single, orgA, {
        kind: 'request',
        actor: { userId: PERSON, ipAddress: '203.0.113.9', apiKeyId: API_KEY },
        impersonatorId: IMPERSONATOR,
        origin: 'request POST /invoices/:id/issue',
      });
      const backend = await pid(runner);
      expect(await claims(runner)).toEqual({
        'app.current_organization': orgA,
        'app.current_user_id': PERSON,
        'app.current_impersonator_id': IMPERSONATOR,
        'app.current_origin': 'request POST /invoices/:id/issue',
        'app.current_api_key_id': API_KEY,
      });
      await returnTenantConnection(runner, { organizationId: orgA });

      const next = single.createQueryRunner();
      await next.connect();
      try {
        expect(await pid(next)).toBe(backend);
        expect(await claims(next)).toEqual({
          'app.current_organization': null,
          'app.current_user_id': null,
          'app.current_impersonator_id': null,
          'app.current_origin': null,
          'app.current_api_key_id': null,
        });
      } finally {
        await next.release();
      }
    } finally {
      await single.destroy();
    }
  });

  it('a person\'s unit of work acts for the person and for no company', async () => {
    const seen = await uow.asPerson(PERSON, async () => ({
      claims: await claims(uow),
      inTenant: uow.inTenant(),
      personId: uow.personId(),
      ledgers: (await ledgers.find()).length,
    }));
    expect(seen).toEqual({
      claims: {
        'app.current_organization': null,
        'app.current_user_id': PERSON,
        'app.current_impersonator_id': null,
        'app.current_origin': 'request person',
        'app.current_api_key_id': null,
      },
      inTenant: false,
      personId: PERSON,
      // No company is in play, so no company's row is visible: the policies decide, not the code.
      ledgers: 0,
    });
    await expect(uow.asPerson(PERSON, async () => uow.organizationId())).rejects.toThrow(/acts for no company/);
    await expect(uow.asPerson('not-a-uuid', async () => 1)).rejects.toThrow(/id of the person/);
  });

  it('withinPerson reuses the unit of work of the same person, and opens its own for another', async () => {
    const OTHER = '2d8b7c5a-4e3f-4a0b-9c9d-8e7f6a5b4c32';
    const seen = await uow.asPerson(PERSON, async () => {
      const outer = await pid(uow);
      const same = await uow.withinPerson(PERSON, () => pid(uow));
      const other = await uow.withinPerson(OTHER, async () => ({ pid: await pid(uow), person: (await claims(uow))['app.current_user_id'] }));
      return { outer, same, other };
    });
    expect(seen.same).toBe(seen.outer);
    expect(seen.other).toEqual({ pid: expect.any(Number), person: OTHER });
    expect(seen.other.pid).not.toBe(seen.outer);
  });
});
