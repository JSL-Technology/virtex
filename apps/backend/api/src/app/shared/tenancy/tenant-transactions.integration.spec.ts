import { DataSource } from 'typeorm';
import {
  APPLICATION_ROLE,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  dropTestOrganization,
  newId,
  openTestDataSource,
} from '../../common/database/testing/integration-db';
import { openTenantConnection, returnTenantConnection } from './tenant-connection';
import { currentTenantStore, runInTenantContext } from './tenant-context';
import {
  assertNotSimulating,
  EffectDuringSimulationError,
  isSimulating,
  simulate,
  SimulationNotIsolatedError,
} from '../transactions/simulation';
import { TenantUnitOfWork } from './tenant-unit-of-work';

/**
 * The tenant table these writes go to, named by table: what is under test is the platform's unit of
 * work, not a domain, so the suite borrows a table with the usual company policy and imports none
 * of its owner's code (`verify:boundaries`). TypeORM resolves the name to the same entity metadata.
 */
const DIMENSIONS = 'dimensions';

/**
 * The transactional guarantees of a tenant unit of work, proven on PostgreSQL as the application role
 * (row-level security on, FORCE RLS, no bypass) — never with mocks (AUDIT-001, AUDIT-002, AUDIT-007).
 *
 * The application reaches the database only through `TenantUnitOfWork` (ADR-0041), so that is what
 * these drive; the raw data source appears only where the property is the pool's or another data
 * source's.
 *
 *  - whatever a transaction writes, through ANY of TypeORM's entry points, is undone by its ROLLBACK;
 *  - inside the transaction, every entry point reads the transaction's own writes;
 *  - a unit of work that asks the pool for a second connection gets an error in bounded time, not a hang;
 *  - a connection goes back to the pool with no tenant and no open transaction, or is destroyed.
 */
describeWithDb('tenant unit of work on PostgreSQL (as the application role)', () => {
  let admin: DataSource;
  let app: DataSource;
  let organizationId: string;
  let uow: TenantUnitOfWork;

  beforeAll(async () => {
    admin = await openTestDataSource();
    organizationId = await createTestOrganization(admin, 'tenant-transactions');
    app = await openTestDataSource({ asRole: APPLICATION_ROLE, poolSize: 3, acquireTimeoutMs: 1_500 });
    uow = new TenantUnitOfWork(app);
  });

  afterAll(async () => {
    await app?.destroy();
    await dropTestOrganization(admin, organizationId);
  });

  async function inRequest<T>(work: () => Promise<T>): Promise<T> {
    const { runner, store } = await openTenantConnection(app, organizationId, { kind: 'request' });
    try {
      return await runInTenantContext(store, work);
    } finally {
      await returnTenantConnection(runner, { organizationId, graceMs: 0 });
    }
  }

  const countMarked = async (marker: string) =>
    Number(
      (
        await admin.query(`SELECT count(*)::int AS n FROM dimensions WHERE organization_id = $1 AND description = $2`, [
          organizationId,
          marker,
        ])
      )[0].n,
    );

  it('runs as the application role, which RLS applies to', async () => {
    const [{ role }] = await app.query(`SELECT current_user AS role`);
    expect(role).toBe(APPLICATION_ROLE);
    // Without a tenant, the application role sees no tenant rows at all.
    expect(await app.getRepository(DIMENSIONS).count()).toBe(0);
  });

  it('undoes, on ROLLBACK, a write through every entry point of a transaction opened inside a request', async () => {
    const marker = `rollback-${await newId(admin)}`;
    const row = (name: string) => ({ name: `${marker}-${name}`, description: marker, organizationId });
    const failure = new Error('rolled back on purpose');

    await inRequest(() =>
      expect(
        uow.transaction(async (m) => {
          await m.getRepository(DIMENSIONS).save(m.getRepository(DIMENSIONS).create(row('repo-save')));
          await m.getRepository(DIMENSIONS).insert(row('repo-insert'));
          await m.insert(DIMENSIONS, row('manager-insert'));
          await m.withRepository(uow.getRepository(DIMENSIONS)).insert(row('with-repository'));
          await m.createQueryBuilder().insert().into(DIMENSIONS).values(row('query-builder')).execute();
          await m.query(`INSERT INTO dimensions (name, description, organization_id) VALUES ($1, $2, $3)`, [
            `${marker}-raw`,
            marker,
            organizationId,
          ]);
          await m.getRepository(DIMENSIONS).update({ name: `${marker}-repo-save` }, { name: `${marker}-updated` });

          // Every entry point reads what the transaction wrote.
          expect(await m.getRepository(DIMENSIONS).count({ where: { description: marker } })).toBe(6);
          expect(await m.count(DIMENSIONS, { where: { description: marker } })).toBe(6);
          expect(await m.withRepository(uow.getRepository(DIMENSIONS)).count({ where: { description: marker } })).toBe(6);
          expect(await uow.getRepository(DIMENSIONS).count({ where: { description: marker } })).toBe(6);
          expect(
            await m.createQueryBuilder(DIMENSIONS, 'd').where('d.description = :marker', { marker }).getCount(),
          ).toBe(6);
          throw failure;
        }),
      ).rejects.toBe(failure),
    );

    expect(await countMarked(marker)).toBe(0);
  });

  it('undoes, on a failed transaction / manager.transaction, every write inside it', async () => {
    const marker = `tx-${await newId(admin)}`;
    const failure = new Error('rolled back on purpose');
    await inRequest(async () => {
      await expect(
        uow.transaction(async (m) => {
          await m.getRepository(DIMENSIONS).insert({ name: `${marker}-a`, description: marker, organizationId });
          await m.withRepository(uow.getRepository(DIMENSIONS)).insert({ name: `${marker}-b`, description: marker, organizationId });
          // A repository as Nest injects it (`@InjectTenantRepository`) inside the transaction callback.
          await uow.getRepository(DIMENSIONS).insert({ name: `${marker}-c`, description: marker, organizationId });
          expect(await m.count(DIMENSIONS, { where: { description: marker } })).toBe(3);
          throw failure;
        }),
      ).rejects.toBe(failure);
      await expect(
        uow.manager.transaction(async (m) => {
          await m.insert(DIMENSIONS, { name: `${marker}-d`, description: marker, organizationId });
          throw failure;
        }),
      ).rejects.toBe(failure);
    });
    expect(await countMarked(marker)).toBe(0);
  });

  it('keeps what a committed transaction wrote, and only for its own tenant', async () => {
    const marker = `commit-${await newId(admin)}`;
    await inRequest(() =>
      uow.transaction((m) => m.insert(DIMENSIONS, { name: `${marker}-a`, description: marker, organizationId })),
    );
    expect(await countMarked(marker)).toBe(1);
    await admin.query(`DELETE FROM dimensions WHERE description = $1`, [marker]);
  });

  it('refuses, under RLS, a write for another tenant from inside a unit of work', async () => {
    const other = await createTestOrganization(admin, 'tenant-transactions-other');
    try {
      await expect(
        inRequest(() => uow.getRepository(DIMENSIONS).insert({ name: 'foreign', organizationId: other })),
      ).rejects.toThrow(/row-level security/);
    } finally {
      await deleteTestOrganizations(admin, other);
    }
  });

  it('fails in bounded time — no hang — when a unit of work exhausts the pool with nested connections', async () => {
    const started = Date.now();
    await inRequest(async () => {
      const held = [app.createQueryRunner(), app.createQueryRunner()];
      try {
        for (const r of held) await r.connect();
        // Pool of 3: the request holds one, the two runners the rest. The next must fail, not wait forever.
        await expect(app.query('SELECT 1')).rejects.toThrow(/timeout exceeded when trying to connect/);
      } finally {
        for (const r of held) await r.release();
      }
    });
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it("never hands a unit of work's connection to another data source", async () => {
    // Inside the application's unit of work, the administrator's repository, transaction and runner
    // keep their own pool and role: given the tenant connection they would run as virtex_app (or
    // against another database) with no error.
    const marker = `foreign-${await newId(admin)}`;
    await inRequest(async () => {
      const [{ role: viaApp }] = await uow.query(`SELECT current_user AS role`);
      expect(viaApp).toBe(APPLICATION_ROLE);
      expect(admin.getRepository(DIMENSIONS).manager.connection).toBe(admin);
      expect(admin.getRepository(DIMENSIONS).manager.queryRunner).toBeUndefined();
      await admin.transaction(async (manager) => {
        const [{ role }] = await manager.query(`SELECT current_user AS role`);
        expect(role).not.toBe(APPLICATION_ROLE);
        await manager.getRepository(DIMENSIONS).save({ name: marker, description: marker, organizationId });
      });
      const runner = admin.createQueryRunner();
      try {
        const [{ org }] = await runner.query(`SELECT NULLIF(current_setting('app.current_organization', true), '') AS org`);
        expect(org).toBeNull();
      } finally {
        await runner.release();
      }
      // The application's own repository is still the unit of work's; a repository of the raw data
      // source is routed by nothing — it would read no tenant row, not another tenant's.
      expect(uow.getRepository(DIMENSIONS).manager.queryRunner).toBe(currentTenantStore()?.manager.queryRunner);
      expect(app.getRepository(DIMENSIONS).manager.queryRunner).toBeUndefined();
    });
    expect(await countMarked(marker)).toBe(1);
  });

  it('returns every connection to the pool clean: no tenant, no open transaction', async () => {
    await inRequest(async () => {
      const runner = currentTenantStore()!.manager.queryRunner!;
      await runner.startTransaction(); // left open on purpose — returning the connection must settle it
      await uow.manager.insert(DIMENSIONS, { name: `left-open-${await newId(admin)}`, description: 'left-open', organizationId });
    });
    // Drain the whole pool and look at every connection.
    const runners = [app.createQueryRunner(), app.createQueryRunner(), app.createQueryRunner()];
    try {
      for (const r of runners) {
        await r.connect();
        const [{ org }] = await r.query(`SELECT NULLIF(current_setting('app.current_organization', true), '') AS org`);
        expect(org).toBeNull();
        expect(r.isTransactionActive).toBe(false);
      }
    } finally {
      for (const r of runners) await r.release();
    }
    expect(await countMarked('left-open')).toBe(0);
  });

  describe('simulate (the issue preview\'s primitive)', () => {
    it('undoes every write of the unit of work — through its manager and through injected repositories', async () => {
      const marker = `simulate-${await newId(admin)}`;
      const seen = await inRequest(() =>
        simulate(new TenantUnitOfWork(app), organizationId, 'test', async (m) => {
          expect(isSimulating()).toBe(true);
          await m.insert(DIMENSIONS, { name: `${marker}-a`, description: marker, organizationId });
          // A repository as Nest injects it: the unit of work's, not `m`.
          await uow.getRepository(DIMENSIONS).insert({ name: `${marker}-b`, description: marker, organizationId });
          await uow.transaction((inner) => inner.insert(DIMENSIONS, { name: `${marker}-c`, description: marker, organizationId }));
          return m.count(DIMENSIONS, { where: { description: marker } });
        }),
      );
      expect(seen).toBe(3);
      expect(isSimulating()).toBe(false);
      expect(await countMarked(marker)).toBe(0);
    });

    it('undoes them outside a request too, as a unit of work of its own', async () => {
      const marker = `simulate-job-${await newId(admin)}`;
      await simulate(new TenantUnitOfWork(app), organizationId, 'test', async () => {
        await uow.getRepository(DIMENSIONS).insert({ name: `${marker}-a`, description: marker, organizationId });
      });
      expect(await countMarked(marker)).toBe(0);
    });

    it('rolls back when the work fails, and lets the error through', async () => {
      const marker = `simulate-fail-${await newId(admin)}`;
      const failure = new Error('refused');
      await expect(
        inRequest(() =>
          simulate(new TenantUnitOfWork(app), organizationId, 'test', async (m) => {
            await m.insert(DIMENSIONS, { name: marker, description: marker, organizationId });
            throw failure;
          }),
        ),
      ).rejects.toBe(failure);
      expect(await countMarked(marker)).toBe(0);
    });

    it('refuses to start inside an open transaction — a savepoint there could be committed by the caller', async () => {
      await expect(
        inRequest(() => uow.transaction(() => simulate(new TenantUnitOfWork(app), organizationId, 'test', async () => 1))),
      ).rejects.toBeInstanceOf(SimulationNotIsolatedError);
    });

    it('refuses for another company than the unit of work\'s', async () => {
      await expect(
        inRequest(() => simulate(new TenantUnitOfWork(app), '00000000-0000-0000-0000-000000000000', 'test', async () => 1)),
      ).rejects.toBeInstanceOf(SimulationNotIsolatedError);
    });

    it('makes effects that cannot be rolled back refuse themselves', async () => {
      await expect(
        simulate(new TenantUnitOfWork(app), organizationId, 'test', async () => assertNotSimulating('mail:test')),
      ).rejects.toBeInstanceOf(EffectDuringSimulationError);
      expect(() => assertNotSimulating('mail:test')).not.toThrow();
    });
  });
});
