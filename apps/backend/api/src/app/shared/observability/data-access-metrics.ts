import { Counter, Gauge, Histogram, register } from 'prom-client';
import type { DataSource } from 'typeorm';
import { currentTenantStore } from '../tenancy/tenant-context';

/**
 * What the data layer reports about itself (AUDIT-002, AUDIT-007).
 *
 * The pool, the connections given back to it and the database failures a request meets were all
 * invisible: a pool that drained looked like a slow API, a connection discarded after a failed
 * cleanup left no trace, and a saturated database answered 500 like any bug. These series are
 * what an alert is written against.
 *
 * ## Why module-level and not a provider
 *
 * The callers are the tenancy primitives — the request interceptor, `runAsTenantJob`, the
 * connection cleanup — which run below Nest's injector or before it exists. They are registered on
 * prom-client's default registry, the one `/metrics` (`MetricsModule`) serves. `metric()` returns
 * the already registered series when a module is loaded twice (Jest's module registry does that).
 *
 * ## Labels
 *
 * Low cardinality only: what kind of connection, why it was discarded, which family of failure.
 * Never the organization: one series per tenant grows without bound, and which tenant met the
 * failure belongs in the structured log next to it, not in a time series (PLT-OBS-03).
 */
function metric<T>(name: string, create: () => T): T {
  return (register.getSingleMetric(name) as T | undefined) ?? create();
}

/** Who asked for a connection: a request's pinned one, a background job's, or one opened inside either. */
export type ConnectionKind = 'request' | 'job' | 'nested';

export const poolAcquireSeconds = metric(
  'db_pool_acquire_seconds',
  () =>
    new Histogram({
      name: 'db_pool_acquire_seconds',
      help: 'Time waited for a pooled database connection, by who asked for it',
      labelNames: ['kind'],
      buckets: [0.001, 0.005, 0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
    }),
);

export const poolAcquireTimeouts = metric(
  'db_pool_acquire_timeouts_total',
  () =>
    new Counter({
      name: 'db_pool_acquire_timeouts_total',
      help: 'Connection requests refused because the pool had none free within DB_POOL_ACQUIRE_TIMEOUT_MS',
      labelNames: ['kind'],
    }),
);

export const nestedConnections = metric(
  'db_nested_connections_total',
  () =>
    new Counter({
      name: 'db_nested_connections_total',
      help: 'Second pooled connections acquired inside a tenant unit of work that already holds one',
    }),
);

export const connectionsDiscarded = metric(
  'db_connections_discarded_total',
  () =>
    new Counter({
      name: 'db_connections_discarded_total',
      help: 'Connections destroyed instead of returned to the pool because their state could not be verified',
      labelNames: ['reason'],
    }),
);

export const transactionsRolledBackOnRelease = metric(
  'db_transactions_rolled_back_on_release_total',
  () =>
    new Counter({
      name: 'db_transactions_rolled_back_on_release_total',
      help: 'Transactions still open when their unit of work ended, rolled back before the connection was returned',
    }),
);

export const databaseFailures = metric(
  'db_failures_total',
  () =>
    new Counter({
      name: 'db_failures_total',
      help: 'Database failures that reached the HTTP boundary, by family',
      labelNames: ['family'],
    }),
);

/** The pools whose occupancy `db_pool_connections` reports. Weak: a destroyed data source drops out. */
const observedPools = new Set<WeakRef<DataSource>>();

metric(
  'db_pool_connections',
  () =>
    new Gauge({
      name: 'db_pool_connections',
      help: 'Pooled database connections by state: total, idle, and requests waiting for one',
      labelNames: ['state'],
      collect() {
        let total = 0;
        let idle = 0;
        let waiting = 0;
        for (const ref of observedPools) {
          const dataSource = ref.deref();
          const pool = dataSource?.isInitialized ? poolOf(dataSource) : undefined;
          if (!pool) {
            observedPools.delete(ref);
            continue;
          }
          total += pool.totalCount;
          idle += pool.idleCount;
          waiting += pool.waitingCount;
        }
        this.set({ state: 'total' }, total);
        this.set({ state: 'idle' }, idle);
        this.set({ state: 'waiting' }, waiting);
      },
    }),
);

interface PgPoolCounters {
  totalCount: number;
  idleCount: number;
  waitingCount: number;
}

interface PgPool extends PgPoolCounters {
  on(event: 'acquire', listener: () => void): unknown;
}

/** The pg-pool behind a Postgres data source. `master` is the documented pool of the postgres driver. */
function poolOf(dataSource: DataSource): PgPool | undefined {
  const master = (dataSource.driver as unknown as { master?: Partial<PgPool> }).master;
  return typeof master?.totalCount === 'number' && typeof master.on === 'function' ? (master as PgPool) : undefined;
}

/**
 * Report this data source's pool on `/metrics`: its occupancy, and every connection acquired from
 * it while a unit of work of the same data source is open (AUDIT-002). Idempotent.
 *
 * The second is read at pg-pool's public `acquire` event, which fires in the asynchronous context
 * of whoever asked for the connection. A unit of work's own connection is acquired outside its
 * context (`openTenantConnection`), so what this counts is a connection taken WHILE holding one:
 * how a request comes to wait on itself when the pool is full. Application code cannot ask for
 * one any more (`verify:data-access`, ADR-0039); the counter is what shows it stays at zero.
 */
export function observePool(dataSource: DataSource): void {
  for (const ref of observedPools) if (ref.deref() === dataSource) return;
  observedPools.add(new WeakRef(dataSource));
  const pool = dataSource.isInitialized ? poolOf(dataSource) : undefined;
  pool?.on('acquire', () => {
    if (currentTenantStore()?.manager.connection === dataSource) nestedConnections.inc();
  });
}

/**
 * pg-pool's refusal when no connection frees up within `connectionTimeoutMillis`.
 *
 * pg-pool raises a plain `Error` with this exact message (pg-pool `index.js`, "timeout exceeded
 * when trying to connect"); there is no code to match on. The message has been stable since
 * pg-pool 2 and the spec of this module pins it against the installed copy.
 */
export function isPoolAcquireTimeout(error: unknown): boolean {
  return error instanceof Error && /timeout exceeded when trying to connect/i.test(error.message);
}

/** Time a connection request, counting the ones the pool refused. */
export async function timedAcquire<T>(kind: ConnectionKind, acquire: () => Promise<T>): Promise<T> {
  const stop = poolAcquireSeconds.startTimer({ kind });
  try {
    return await acquire();
  } catch (error) {
    if (isPoolAcquireTimeout(error)) poolAcquireTimeouts.inc({ kind });
    throw error;
  } finally {
    stop();
  }
}
