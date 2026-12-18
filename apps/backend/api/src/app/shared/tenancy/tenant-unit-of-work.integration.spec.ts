import { Repository } from 'typeorm';
import { Ledger } from '../../accounting/entities/ledger.entity';
import { TenantRepository, TenantUnitOfWork } from './tenant-unit-of-work';
import {
  AppRoleHarness,
  createTestOrganization,
  describeWithDb,
  dropTestOrganization,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';

/**
 * `TenantUnitOfWork` routes data access to the tenant's connection by itself (ADR-0039).
 *
 * Run against PostgreSQL as `virtex_app` with TypeORM UNPATCHED: what these prove is this class's
 * routing, not the patch's. Each property is one the patch used to provide and that must hold once
 * it is gone.
 */
describeWithDb('TenantUnitOfWork without the tenancy patch', () => {
  let db: AppRoleHarness;
  let orgA: string;
  let orgB: string;
  let uow: TenantUnitOfWork;
  let ledgers: Repository<Ledger>;

  const pid = async (run: { query: (sql: string) => Promise<Array<{ pid: number }>> }) => (await run.query(`SELECT pg_backend_pid() AS pid`))[0].pid;

  beforeAll(async () => {
    db = await openAppRoleHarness({ withoutTenancyPatch: true });
    orgA = await createTestOrganization(db.admin, 'uow-a');
    orgB = await createTestOrganization(db.admin, 'uow-b');
    for (const [org, name] of [[orgA, 'Libro A'], [orgB, 'Libro B']]) {
      await db.admin.query(`INSERT INTO ledgers (organization_id, name, currency, is_default) VALUES ($1, $2, 'DOP', true)`, [org, name]);
    }
    uow = new TenantUnitOfWork(db.app);
    ledgers = uow.getRepository(Ledger);
  });

  afterAll(async () => {
    await dropTestOrganization(db.admin, orgA);
    await dropTestOrganization(db.admin, orgB);
  });

  afterAll(() => db?.close());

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
          await inTx.save(inTx.create({ organizationId: orgA, name: 'Efímero', currency: 'DOP', isDefault: false } as Partial<Ledger>));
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
      const names = (await administrator.getRepository(Ledger).find({ where: [{ organizationId: orgA }, { organizationId: orgB }] })).map((l) => l.name);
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
});
