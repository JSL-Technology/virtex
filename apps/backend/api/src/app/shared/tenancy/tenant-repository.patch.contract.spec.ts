import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { PostgresQueryRunner } from 'typeorm/driver/postgres/PostgresQueryRunner';
import { runInTenantContext } from './tenant-context';
import { TenantUnitOfWork } from './tenant-unit-of-work';
import { patchabilityProblems, patchDataAccessForTenancy, TYPEORM_VERIFIED_RANGE } from './tenant-repository.patch';

/**
 * The tenancy patch, proven against the TypeORM that is installed (ARQ-13).
 *
 * Tenant isolation rests on `tenant-repository.patch.ts` reaching into TypeORM: a repository's
 * `manager`, `DataSource.transaction` and `DataSource.createQueryRunner`. If an upgrade changes any
 * of them the patch stops applying without an error, and under row-level security the symptom is
 * every screen empty. `verify:rls-runtime` proves it end to end against a database; this proves
 * each hook in the fast suite, so an upgrade that breaks one fails here, in CI, before it is
 * deployed anywhere.
 */
describe('tenancy patch contract', () => {
  beforeAll(() => patchDataAccessForTenancy());

  // A unit of work's manager belongs to a data source; the patch only hands it to that one's
  // repositories, transactions and runners.
  const fakeConnection = () => ({ getMetadata: (target: unknown) => ({ target, targetName: 'Thing' }) });
  const fakeManager = (label: string, connection: unknown = fakeConnection()) =>
    ({
      label,
      // What `Repository.metadata` reads through `this.manager` before delegating.
      connection,
      create: jest.fn(() => ({ from: label })),
      transaction: jest.fn(async (work: (m: unknown) => unknown) => work(label)),
      getRepository: jest.fn(() => ({ from: label })),
    }) as unknown as EntityManager & { label: string; create: jest.Mock; transaction: jest.Mock };

  it('runs on a TypeORM inside the range the patch was proven against', () => {
    const typeormDir = dirname(require.resolve('typeorm'));
    const { version } = JSON.parse(readFileSync(join(typeormDir, 'package.json'), 'utf8')) as { version: string };
    const [major, minor, patch] = version.split('.').map((part) => Number.parseInt(part, 10));
    // An upgrade outside it is a decision: run this suite and `verify:rls-runtime`, then widen the range.
    expect({ major, minor }).toEqual({ major: TYPEORM_VERIFIED_RANGE.major, minor: TYPEORM_VERIFIED_RANGE.minor });
    expect(patch).toBeGreaterThanOrEqual(TYPEORM_VERIFIED_RANGE.minPatch);
  });

  it('finds nothing in TypeORM that the patch no longer fits', () => {
    expect(patchabilityProblems()).toEqual([]);
  });

  it("a repository built by TypeORM's own constructor answers with the request's manager inside a tenant context", () => {
    const connection = fakeConnection();
    const pooled = fakeManager('pooled', connection);
    const tenant = fakeManager('tenant', connection);
    const repository = new Repository(class Thing {}, pooled);

    expect(repository.manager).toBe(pooled);
    runInTenantContext({ organizationId: 'org-1', manager: tenant }, () => {
      expect(repository.manager).toBe(tenant);
      // And TypeORM's own methods read it through `this.manager`, not a copy taken at construction.
      repository.create({});
      expect(tenant.create).toHaveBeenCalled();
    });
    expect(pooled.create).not.toHaveBeenCalled();
    expect(repository.manager).toBe(pooled);
  });

  it("a repository of another data source keeps its own manager inside a tenant context", () => {
    const foreign = fakeManager('foreign');
    const repository = new Repository(class Thing {}, foreign);
    runInTenantContext({ organizationId: 'org-1', manager: fakeManager('tenant') }, () => {
      expect(repository.manager).toBe(foreign);
    });
  });

  it("DataSource.transaction opens the transaction on the request's manager", async () => {
    const dataSource = new DataSource({ type: 'postgres' });
    const tenant = fakeManager('tenant', dataSource);
    const result = await runInTenantContext({ organizationId: 'org-1', manager: tenant }, () =>
      dataSource.transaction(async (manager) => manager),
    );
    expect(tenant.transaction).toHaveBeenCalledTimes(1);
    expect(result).toBe('tenant');

    // Another data source's transaction is not opened on this unit of work's connection.
    const other = new DataSource({ type: 'postgres' });
    const ownTransaction = jest.spyOn(other.manager, 'transaction').mockResolvedValue('own' as never);
    const otherResult = await runInTenantContext({ organizationId: 'org-1', manager: tenant }, () =>
      other.transaction(async (manager) => manager),
    );
    expect(otherResult).toBe('own');
    expect(ownTransaction).toHaveBeenCalledTimes(1);
    expect(tenant.transaction).toHaveBeenCalledTimes(1);
  });

  it('a query runner opened inside a tenant context carries the tenant from connect to release', async () => {
    const sql: Array<[string, unknown[] | undefined]> = [];
    const connect = jest.spyOn(PostgresQueryRunner.prototype, 'connect').mockResolvedValue({} as never);
    const query = jest.spyOn(PostgresQueryRunner.prototype, 'query').mockImplementation(async (text: string, params?: unknown[]) => {
      sql.push([text, params]);
      return [] as never;
    });
    const release = jest.spyOn(PostgresQueryRunner.prototype, 'release').mockResolvedValue(undefined);
    try {
      const dataSource = new DataSource({ type: 'postgres' });
      const runner = runInTenantContext({ organizationId: 'org-1', manager: fakeManager('tenant', dataSource) }, () =>
        dataSource.createQueryRunner(),
      );
      await runner.connect();
      await runner.connect(); // stamped once per connection, not per call
      await runner.release();

      expect(sql).toEqual([
        [`SELECT set_config('app.current_organization', $1, false)`, ['org-1']],
        ['RESET app.current_organization', undefined],
        // …and the reset is verified before the connection goes back to the pool (AUDIT-007).
        [`SELECT NULLIF(current_setting('app.current_organization', true), '') AS org`, undefined],
      ]);

      // Outside a context the runner is TypeORM's, untouched: no tenant is invented for it.
      sql.length = 0;
      const plain = dataSource.createQueryRunner();
      await plain.connect();
      await plain.release();
      expect(sql).toEqual([]);

      // Nor is it stamped with this tenant when it belongs to another data source.
      const foreign = runInTenantContext({ organizationId: 'org-1', manager: fakeManager('tenant', dataSource) }, () =>
        new DataSource({ type: 'postgres' }).createQueryRunner(),
      );
      await foreign.connect();
      await foreign.release();
      expect(sql).toEqual([]);
    } finally {
      connect.mockRestore();
      query.mockRestore();
      release.mockRestore();
    }
  });
});

describe('TenantUnitOfWork', () => {
  const unitOfWork = new TenantUnitOfWork();

  it("is the request's manager, by name", async () => {
    const manager = {
      transaction: jest.fn(async (work: (m: unknown) => unknown) => work('tx')),
      getRepository: jest.fn(() => 'repository'),
    } as unknown as EntityManager;
    await runInTenantContext({ organizationId: 'org-9', manager }, async () => {
      expect(unitOfWork.organizationId()).toBe('org-9');
      expect(unitOfWork.manager()).toBe(manager);
      expect(unitOfWork.repository(class Thing {})).toBe('repository');
      await expect(unitOfWork.transaction(async (m) => m)).resolves.toBe('tx');
    });
  });

  it('refuses outside a tenant context instead of falling back to a pooled connection', () => {
    expect(() => unitOfWork.manager()).toThrow(/outside a tenant context/);
  });
});
