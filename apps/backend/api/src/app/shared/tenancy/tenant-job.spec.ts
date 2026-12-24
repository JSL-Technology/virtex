import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { lastValueFrom, of } from 'rxjs';
import type { DataSource } from 'typeorm';
import { TenantConnectionInterceptor } from './tenant-connection.interceptor';
import { currentTenantStore, liveTenantStore, runInTenantContext } from './tenant-context';
import { runAsTenantJob, withTenant } from './tenant-job';

/**
 * Which connection a tenant's work runs on: the unit of work's while it lasts, one of its own when
 * there is none or it has ended.
 *
 * What ends is easy to miss, because the context does not: `AsyncLocalStorage` follows every
 * promise the unit set off, so code that outlives a request still finds its store — with a
 * connection already back in the pool. The session's plan features were read that way, and a
 * company lost its paid windows from the menu a minute after signing in.
 */
describe('withTenant', () => {
  /** The pool, without a database. `hold` keeps a connection being reset until what it returns is called. */
  function pool() {
    const runners: FakeRunner[] = [];
    let gate: Promise<void> | undefined;
    const dataSource = {
      createQueryRunner: () => {
        const runner = new FakeRunner(() => gate);
        runners.push(runner);
        return runner;
      },
      createEntityManager: (queryRunner: unknown) => ({ queryRunner }),
    } as unknown as DataSource;
    const hold = () => {
      let open: () => void = () => undefined;
      gate = new Promise((resolve) => (open = resolve));
      return () => {
        gate = undefined;
        open();
      };
    };
    return { dataSource, runners, hold };
  }

  class FakeRunner {
    isReleased = false;
    isTransactionActive = false;
    tenant: string | null = null;
    constructor(private readonly gate: () => Promise<void> | undefined) {}
    async connect(): Promise<void> {
      return undefined;
    }
    async query(sql: string, params?: unknown[]): Promise<unknown[]> {
      if (this.isReleased) throw new Error('Query runner already released. Cannot run queries anymore.');
      if (sql.includes('set_config')) this.tenant = String(params?.[0]);
      if (sql.startsWith('RESET')) {
        this.tenant = null;
        await this.gate();
      }
      return [];
    }
    async release(): Promise<void> {
      this.isReleased = true;
    }
  }

  /** What a repository does (`patchDataAccessForTenancy`): read on the current store's connection. */
  const read = async () => {
    const runner = currentTenantStore()?.manager.queryRunner as unknown as FakeRunner;
    await runner.query('SELECT 1');
    return { runner, tenant: runner.tenant };
  };

  /** A request that answers at once and leaves `late` running. */
  const request = async (dataSource: DataSource, late: () => Promise<unknown>) => {
    let outcome: Promise<unknown> = Promise.resolve();
    const context = {
      getType: () => 'http',
      switchToHttp: () => ({ getRequest: () => ({ user: { id: 'u-1', organizationId: 'org-1' } }) }),
      getHandler: () => () => undefined,
      getClass: () => class Controller {},
    } as unknown as ExecutionContext;
    const handler: CallHandler = {
      handle: () => {
        outcome = late();
        outcome.catch(() => undefined);
        return of('answered');
      },
    };
    await lastValueFrom(new TenantConnectionInterceptor(dataSource, new Reflector()).intercept(context, handler));
    return outcome;
  };

  it('with no unit of work, on a connection of its own, with the tenant, given back clean', async () => {
    const { dataSource, runners } = pool();
    await expect(withTenant(dataSource, 'org-1', read)).resolves.toMatchObject({ tenant: 'org-1' });
    expect(runners).toHaveLength(1);
    expect(runners[0]).toMatchObject({ isReleased: true, tenant: null });
  });

  it('inside one, on its connection: a job never takes a second (P-03)', async () => {
    const { dataSource, runners } = pool();
    const seen = await runAsTenantJob(dataSource, 'org-1', () => withTenant(dataSource, 'org-1', read));
    expect(runners).toHaveLength(1);
    expect(seen.runner).toBe(runners[0]);
  });

  it('after a request has answered, on one of its own', async () => {
    const { dataSource, runners } = pool();
    const seen = await request(dataSource, async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      expect(runners[0].isReleased).toBe(true);
      return withTenant(dataSource, 'org-1', read);
    });
    expect(seen).toMatchObject({ runner: runners[1], tenant: 'org-1' });
    expect(runners.map((runner) => runner.isReleased)).toEqual([true, true]);
  });

  it('and in the instant its connection is being reset, where a read would see no tenant and no rows', async () => {
    const { dataSource, runners, hold } = pool();
    const letGo = hold();
    const seen = await request(dataSource, async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      expect(runners[0]).toMatchObject({ isReleased: false, tenant: null });
      setTimeout(letGo, 5);
      return withTenant(dataSource, 'org-1', read);
    });
    expect(seen).toMatchObject({ runner: runners[1], tenant: 'org-1' });
  });

  it('after a job has ended, the same', async () => {
    const { dataSource, runners } = pool();
    let late: Promise<unknown> = Promise.resolve();
    await runAsTenantJob(dataSource, 'org-1', async () => {
      late = new Promise((resolve) => setTimeout(resolve, 5)).then(() => withTenant(dataSource, 'org-1', read));
    });
    const seen = await late;
    expect(seen).toMatchObject({ runner: runners[1], tenant: 'org-1' });
  });

  it('a copy of the store ends with its connection, though it does not see the original end', async () => {
    const { dataSource } = pool();
    const runner = dataSource.createQueryRunner();
    const store = { organizationId: 'org-1', manager: dataSource.createEntityManager(runner) };
    const alive = () => runInTenantContext({ ...store, job: true }, () => Boolean(liveTenantStore()));
    expect(alive()).toBe(true);
    await runner.release();
    expect(alive()).toBe(false);
  });
});
