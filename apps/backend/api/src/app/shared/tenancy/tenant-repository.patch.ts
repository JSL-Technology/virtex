import { DataSource, EntityManager, QueryRunner, Repository } from 'typeorm';
import { currentTenantStore } from './tenant-context';

/**
 * Routes existing data access through the request's tenant-bound connection.
 *
 * ## The problem this solves
 *
 * The policies installed by `TenantRowLevelSecurity1789002100000` read a setting that lives on a
 * connection. Setting it is easy; making sure the request's queries run on THAT connection is not,
 * because 91 services obtain their repository through `@InjectRepository`, and those repositories
 * are bound to the DataSource's default entity manager — which hands out whatever connection the
 * pool has free.
 *
 * The alternative was to change how all 91 services get their manager. That is a mechanical edit of
 * the entire data layer, reviewed as one diff, verifiable only by running everything — precisely the
 * kind of change that gets half-applied and leaves the other half silently unprotected.
 *
 * ## What is patched, and why a prototype
 *
 * These accessors, once, at startup:
 *
 *  - `Repository.manager` — resolves to the request's manager when there is one. Almost every
 *    Repository method delegates to `this.manager`, so this covers find, save, remove and
 *    `createQueryBuilder` alike.
 *  - `DataSource.transaction` — 96 call sites open transactions this way. Left alone, each would
 *    take a fresh connection from the pool, without the tenant setting, and see nothing.
 *  - `DataSource.manager`, `DataSource.query` and `DataSource.createQueryBuilder` — run on the
 *    connection already held, so that a request does not need two (see below).
 *  - `DataSource.createQueryRunner` — every OTHER way to reach the database opens a runner through
 *    it: a query while the request's transaction is open, and a runner a service opens to
 *    control its own transaction (the issue preview does). 146 call sites. A runner created inside
 *    a tenant context now carries that tenant from the moment it connects, and gives the
 *    connection back to the pool with the setting reset. Before, all of them read from a clean
 *    connection: for the unprivileged role that is zero rows, so those screens were empty in
 *    production and only there.
 *
 * Patching a library prototype is not a thing to do lightly, and it is done here because the
 * alternative is worse: an invariant that holds only where somebody remembered to apply it. The
 * patch is idempotent, falls back to the original behaviour outside a request, and is proven by
 * `verify:rls-runtime`, which runs real queries through the real injector as two different tenants.
 */
let patched = false;

export function patchDataAccessForTenancy(): void {
  if (patched) return;
  patched = true;

  // ── Repository.manager ─────────────────────────────────────────────────────
  //
  // TypeORM assigns `manager` in the constructor. Declaring an accessor pair on the prototype means
  // that assignment lands in `__tenantDefaultManager`, and every read consults the request first.
  const MANAGER_FIELD = Symbol.for('virtex.defaultManager');

  Object.defineProperty(Repository.prototype, 'manager', {
    configurable: true,
    enumerable: true,
    get(this: Record<symbol, unknown>): EntityManager {
      const store = currentTenantStore();
      return (store?.manager ?? this[MANAGER_FIELD]) as EntityManager;
    },
    set(this: Record<symbol, unknown>, manager: EntityManager) {
      this[MANAGER_FIELD] = manager;
    },
  });

  // ── DataSource.transaction ─────────────────────────────────────────────────
  //
  // Inside a request, the transaction must run on the connection that already carries the tenant.
  // `EntityManager.transaction` on that manager opens it there; outside a request nothing changes.
  const originalTransaction = DataSource.prototype.transaction;

  DataSource.prototype.transaction = function patchedTransaction(
    this: DataSource,
    ...args: unknown[]
  ) {
    const store = currentTenantStore();
    if (!store) {
      return (originalTransaction as (...a: unknown[]) => unknown).apply(this, args);
    }
    return (store.manager.transaction as (...a: unknown[]) => unknown).apply(store.manager, args);
  } as typeof DataSource.prototype.transaction;

  // ── DataSource.createQueryRunner ───────────────────────────────────────────
  const originalCreateQueryRunner = DataSource.prototype.createQueryRunner;

  DataSource.prototype.createQueryRunner = function patchedCreateQueryRunner(
    this: DataSource,
    ...args: Parameters<DataSource['createQueryRunner']>
  ) {
    const runner = originalCreateQueryRunner.apply(this, args);
    const store = currentTenantStore();
    if (!store) return runner;
    bindRunnerToTenant(runner, store.organizationId);
    return runner;
  } as typeof DataSource.prototype.createQueryRunner;

  // ── DataSource.manager and DataSource.query, on the connection already held ─
  //
  // Both reach the pool for a connection of their own, and whoever asks for a second one while
  // holding the first waits on a pool its siblings are holding. Twenty electronic POS sales at once
  // started twenty seal jobs, each pinned a slot after its `set_config`, each waited on
  // `dataSource.query` for another, and the API stopped answering every tenant, for good (audit
  // 2026-12-14, P-03). That was closed for jobs and left for requests, «one extra connection for a
  // moment»; twenty-five requests of one integrator at once did the same (2026-12-22).
  //
  // So both resolve to the connection already held. One case is left out: a REQUEST with a
  // transaction open keeps the second connection, because there it means something. What is read on
  // it is what is committed, and what is written on it survives a rollback. `ConnectionTurns` keeps
  // connections free for exactly that. A job has no such reserve and always uses its own.
  //
  // Work set off without awaiting can outlive its request or job; once the connection is on its way
  // back to the pool that work falls back to the default behaviour.
  const holding = () => {
    const store = currentTenantStore();
    const runner = store?.manager.queryRunner;
    if (!store || store.ended || !runner || runner.isReleased) return undefined;
    return store.job || !runner.isTransactionActive ? store : undefined;
  };
  const DATASOURCE_MANAGER = Symbol.for('virtex.dataSourceManager');
  Object.defineProperty(DataSource.prototype, 'manager', {
    configurable: true,
    enumerable: true,
    get(this: Record<symbol, unknown>): EntityManager {
      return (holding()?.manager ?? this[DATASOURCE_MANAGER]) as EntityManager;
    },
    set(this: Record<symbol, unknown>, manager: EntityManager) {
      this[DATASOURCE_MANAGER] = manager;
    },
  });

  // `dataSource.createQueryBuilder()` with no runner of its own takes one from the pool when it
  // executes; here it is built on the manager in use, whose runner it then uses.
  const originalCreateQueryBuilder = DataSource.prototype.createQueryBuilder;
  DataSource.prototype.createQueryBuilder = function patchedCreateQueryBuilder(this: DataSource, ...args: unknown[]) {
    const held = args.some(isQueryRunner) ? undefined : holding();
    if (held) return (held.manager.createQueryBuilder as (...a: unknown[]) => unknown).apply(held.manager, args);
    return (originalCreateQueryBuilder as (...a: unknown[]) => unknown).apply(this, args);
  } as typeof DataSource.prototype.createQueryBuilder;

  const originalQuery = DataSource.prototype.query;
  DataSource.prototype.query = function patchedQuery(this: DataSource, query: string, parameters?: unknown[], queryRunner?: QueryRunner) {
    const held = queryRunner ? undefined : holding();
    if (held) return held.manager.query(query, parameters);
    return originalQuery.call(this, query, parameters as never, queryRunner);
  } as typeof DataSource.prototype.query;
}

function isQueryRunner(value: unknown): value is QueryRunner {
  return typeof value === 'object' && value !== null && 'isReleased' in value && 'connect' in value;
}

/**
 * Stamps the tenant on a runner's connection when it connects, and resets it on release.
 *
 * Session-level (`set_config(..., false)`) because the runner may run many statements, inside and
 * outside transactions. RESET on release, never left behind: the connection returns to a shared
 * pool, and whoever borrows it next must not inherit this tenant. The flag is set BEFORE the
 * stamping query, because `query()` itself calls `connect()` and would otherwise recurse.
 */
function bindRunnerToTenant(runner: QueryRunner, organizationId: string): void {
  const connect = runner.connect.bind(runner);
  const release = runner.release.bind(runner);
  let stamped = false;

  runner.connect = async () => {
    const connection = await connect();
    if (!stamped) {
      stamped = true;
      try {
        await runner.query(`SELECT set_config('app.current_organization', $1, false)`, [organizationId]);
      } catch (error) {
        stamped = false;
        throw error;
      }
    }
    return connection;
  };

  runner.release = async () => {
    if (stamped && !runner.isReleased) {
      stamped = false;
      await runner.query(`RESET app.current_organization`).catch(() => undefined);
    }
    return release();
  };
}
