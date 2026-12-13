import { DataSource, EntityManager, QueryRunner, Repository } from 'typeorm';
import { currentTenantStore } from './tenant-context';
import { STAMP_TENANT_SQL, returnTenantConnection } from './tenant-connection';
import { nestedConnections, timedAcquire } from '../observability/data-access-metrics';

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
 * Two accessors, once, at startup:
 *
 *  - `Repository.manager` — resolves to the request's manager when there is one. Almost every
 *    Repository method delegates to `this.manager`, so this covers find, save, remove and
 *    `createQueryBuilder` alike.
 *  - `DataSource.transaction` — 96 call sites open transactions this way. Left alone, each would
 *    take a fresh connection from the pool, without the tenant setting, and see nothing.
 *  - `DataSource.createQueryRunner` — every OTHER way to reach the database opens a runner through
 *    it: `dataSource.manager.find(...)`, `dataSource.query(...)` and a runner a service opens to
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
/** The accessor this module installs, so a second look recognises it as ours. */
let installedAccessor: (() => unknown) | undefined;

/**
 * The TypeORM versions this patch has been proven against (ARQ-13). The patch reaches into how
 * TypeORM builds a repository and opens a connection; a release that changes either would not
 * break loudly — the accessor would simply stop applying, and every screen would read zero rows
 * through row-level security. So the dependency is pinned to this range in `package.json`
 * (`~0.3.31`: patch releases only), `tenant-repository.patch.contract.spec.ts` proves the patch
 * against the installed copy in the fast suite, and `assertPatchable` below refuses to start on a
 * TypeORM whose shape the patch no longer fits. Widening the range means running that spec and
 * `verify:rls-runtime` against the new version first.
 */
export const TYPEORM_VERIFIED_RANGE = { major: 0, minor: 3, minPatch: 31 } as const;

/**
 * What the patch needs to be true of TypeORM, checked before it touches anything. Each is a way the
 * patch could otherwise fail silently:
 *
 *  - `Repository.prototype` must not already own `manager`: TypeORM sets it as a plain instance
 *    property in the constructor, which is what lets an accessor on the prototype intercept the
 *    assignment. A build that DEFINES the field on the instance (class-fields semantics) would
 *    shadow the accessor, and the request's manager would never be used.
 *  - `DataSource.prototype.transaction` and `createQueryRunner` must be functions to wrap.
 */
export function patchabilityProblems(): string[] {
  const problems: string[] = [];
  const own = Object.getOwnPropertyDescriptor(Repository.prototype, 'manager');
  if (own && own.get !== installedAccessor) {
    problems.push('Repository.prototype already defines `manager`: the accessor would not be the one TypeORM reads');
  }
  if (typeof DataSource.prototype.transaction !== 'function') problems.push('DataSource.prototype.transaction is not a function');
  if (typeof DataSource.prototype.createQueryRunner !== 'function') problems.push('DataSource.prototype.createQueryRunner is not a function');
  return problems;
}

export function patchDataAccessForTenancy(): void {
  if (patched) return;
  const problems = patchabilityProblems();
  if (problems.length) {
    // Fail closed, and say why: starting without the patch is every tenant seeing empty screens.
    throw new Error(`The tenancy patch cannot be applied to this TypeORM: ${problems.join('; ')}. See TYPEORM_VERIFIED_RANGE.`);
  }
  patched = true;

  // ── Repository.manager ─────────────────────────────────────────────────────
  //
  // TypeORM assigns `manager` in the constructor. Declaring an accessor pair on the prototype means
  // that assignment lands in `__tenantDefaultManager`, and every read consults the request first.
  //
  // Only a repository built on the DataSource's DEFAULT manager is redirected — the ones Nest
  // injects (`@InjectRepository`) and `dataSource.getRepository(X)`. A repository built on a
  // manager that already owns a connection (`runner.manager.getRepository(X)`,
  // `manager.withRepository(repo)`, the manager of a transaction callback) keeps that manager. The
  // accessor used to redirect those too, and that broke TypeORM's own contract: inside a request, a
  // write through `runner.manager.getRepository(X)` landed on the request's connection instead of
  // the runner's transaction and survived its ROLLBACK, and a read there could not see what the
  // transaction had just written (AUDIT-001; `tenant-repository.patch.contract.spec.ts` and
  // `tenant-transactions.integration.spec.ts` hold both properties).
  const MANAGER_FIELD = Symbol.for('virtex.defaultManager');

  installedAccessor = function tenantManager(this: Record<symbol, unknown>): EntityManager {
    const own = this[MANAGER_FIELD] as EntityManager | undefined;
    if (own?.queryRunner) return own;
    const store = own ? storeOf(own.connection) : undefined;
    return (store?.manager ?? own) as EntityManager;
  };
  Object.defineProperty(Repository.prototype, 'manager', {
    configurable: true,
    enumerable: true,
    get: installedAccessor as (this: Record<symbol, unknown>) => EntityManager,
    set(this: Record<symbol, unknown>, manager: EntityManager) {
      // Non-enumerable on purpose: `EntityManager.withRepository` builds the new repository and
      // then spreads the old one's own enumerable properties over it. An enumerable field here
      // came along in that spread and put the DEFAULT manager back on a repository that had just
      // been bound to a transaction — its writes then left the transaction (AUDIT-001).
      Object.defineProperty(this, MANAGER_FIELD, { value: manager, writable: true, configurable: true, enumerable: false });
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
    const store = storeOf(this);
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
    const store = storeOf(this);
    if (!store) return runner;
    bindRunnerToTenant(runner, store.organizationId);
    return runner;
  } as typeof DataSource.prototype.createQueryRunner;
}

/**
 * The unit of work of the current request or job, if it belongs to THIS data source.
 *
 * The store holds a connection of one pool. A repository, a transaction or a runner of another
 * data source (a second database, the test harness's administrator) must not be handed that
 * connection: its statements would run against the wrong database or under the wrong role, with
 * no error. It keeps its own pool and, with no tenant stamped there, RLS shows it nothing.
 */
function storeOf(dataSource: DataSource): ReturnType<typeof currentTenantStore> {
  const store = currentTenantStore();
  return store && store.manager.connection === dataSource ? store : undefined;
}

/**
 * What to do when a tenant unit of work asks the pool for a SECOND connection (AUDIT-002).
 *
 * A unit of work already holds one; a second is how a request comes to wait on itself: with the
 * pool full, every request holds its connection and waits for another. `count` reports it on
 * `db_nested_connections_total`; `throw` refuses it, which is what the production-like test
 * harness runs with so a suite names the call site. The remedy at each call site is to use the
 * unit of work's own manager (`TenantUnitOfWork`).
 */
export type NestedConnectionPolicy = 'count' | 'throw';

export function nestedConnectionPolicy(env: NodeJS.ProcessEnv = process.env): NestedConnectionPolicy {
  return env['TENANCY_NESTED_CONNECTIONS'] === 'throw' ? 'throw' : 'count';
}

export class NestedTenantConnectionError extends Error {
  constructor() {
    super(
      'A second pooled connection was requested inside a tenant unit of work that already holds one. ' +
        "Use the unit of work's manager (TenantUnitOfWork.manager()) instead of dataSource.query or dataSource.manager.",
    );
    this.name = 'NestedTenantConnectionError';
  }
}

/**
 * Stamps the tenant on a runner's connection when it connects, and gives it back through the one
 * cleanup every tenant connection ends with (`returnTenantConnection`).
 *
 * Session-level (`set_config(..., false)`) because the runner may run many statements, inside and
 * outside transactions. The flag is set BEFORE the stamping query, because `query()` itself calls
 * `connect()` and would otherwise recurse. A failed reset used to be swallowed and the connection
 * returned to the pool still stamped (AUDIT-007); it is now verified and, if anything about its
 * state is unknown, the connection is destroyed.
 */
function bindRunnerToTenant(runner: QueryRunner, organizationId: string): void {
  const connect = runner.connect.bind(runner);
  const release = runner.release.bind(runner);
  let stamped = false;

  runner.connect = async () => {
    if (!stamped) {
      nestedConnections.inc();
      if (nestedConnectionPolicy() === 'throw') throw new NestedTenantConnectionError();
    }
    const connection = await timedAcquire('nested', connect);
    if (!stamped) {
      stamped = true;
      try {
        await runner.query(STAMP_TENANT_SQL, [organizationId]);
      } catch (error) {
        stamped = false;
        throw error;
      }
    }
    return connection;
  };

  runner.release = async () => {
    if (!stamped) return release();
    stamped = false;
    return returnTenantConnection(runner, { organizationId, graceMs: 0, release });
  };
}
