import { Logger } from '@nestjs/common';
import type { DataSource, QueryRunner } from 'typeorm';
import {
  ConnectionKind,
  connectionsDiscarded,
  timedAcquire,
  transactionsRolledBackOnRelease,
} from '../observability/data-access-metrics';
import { type TenantStore, withoutTenantContext } from './tenant-context';

/**
 * Opening a connection that acts as one tenant, and giving it back clean — in ONE place (AUDIT-007).
 *
 * There were three implementations of "give the connection back": the request interceptor's, which
 * rolled back a leaked transaction and destroyed a connection whose state it could not verify;
 * `runAsTenantJob`'s, which swallowed a failed `RESET` and returned the connection to the pool as
 * it was; and the tenancy patch's, which did the same. A connection still carrying
 * `app.current_organization` at session level, handed to whoever borrows it next outside a tenant
 * context, acts as the previous tenant. Every unit of work now ends through `returnTenantConnection`.
 */
const logger = new Logger('TenantConnection');

/** Set the tenant for the whole session of this connection (released with `returnTenantConnection`). */
export const STAMP_TENANT_SQL = `SELECT set_config('app.current_organization', $1, false)`;

/** How long a transaction that outlived its unit of work may still finish before it is rolled back. */
export const DEFAULT_TRANSACTION_GRACE_MS = 5_000;

export interface OpenTenantConnection {
  readonly runner: QueryRunner;
  /** What `runInTenantContext` takes: the tenant and the manager pinned to this connection. */
  readonly store: TenantStore;
}

/**
 * A pooled connection stamped with `organizationId`, timed and counted as `kind`.
 *
 * A failure after the connection was obtained (the stamp itself failing) discards it: a connection
 * whose stamp is unknown must not reach anyone else.
 */
export async function openTenantConnection(
  dataSource: DataSource,
  organizationId: string,
  options: { kind: ConnectionKind; actor?: TenantStore['actor'] },
): Promise<OpenTenantConnection> {
  // A unit of work of its own, even when opened from inside another (a job fired by a request):
  // created outside the current context so it is not taken for a second connection of that one.
  // The connection is acquired outside it too, so `db_nested_connections_total` (which reads the
  // context at pg-pool's `acquire`) does not count the unit of work's own connection.
  const runner = withoutTenantContext(() => dataSource.createQueryRunner());
  await withoutTenantContext(() => timedAcquire(options.kind, () => runner.connect()));
  try {
    await runner.query(STAMP_TENANT_SQL, [organizationId]);
  } catch (error) {
    await discard(runner, 'stamp_failed', error);
    throw error;
  }
  return {
    runner,
    store: {
      organizationId,
      manager: dataSource.createEntityManager(runner),
      ...(options.actor ? { actor: options.actor } : {}),
    },
  };
}

/**
 * Returns a tenant-stamped connection to the pool with no tenant and no open transaction, or
 * destroys it.
 *
 *  1. A transaction still open belongs to work that outlived its unit of work (a write fired without
 *     `await`, an aborted request). It gets `graceMs` to finish, then is rolled back: released as it
 *     was, its row locks stay held and the pool drains (QA C-01).
 *  2. `RESET`, then the setting is READ BACK: a reset that did not take is the leak itself.
 *  3. The transaction state is checked again with no `await` before the release, so work that began
 *     a transaction while RESET was in flight is caught before anyone else can borrow the connection.
 *
 * Any failure in 1–3 destroys the connection (`releasePostgresConnection(error)`, which pg-pool
 * documents as "do not reuse"), counts it and logs it. It never throws: the unit of work it ends
 * has already produced its result, and a cleanup failure must not replace that result.
 */
export async function returnTenantConnection(
  runner: QueryRunner,
  context: { organizationId: string; graceMs?: number; release?: () => Promise<void> },
): Promise<void> {
  if (runner.isReleased) return;
  const release = context.release ?? (() => runner.release());
  try {
    await settleTransaction(runner, context.organizationId, context.graceMs ?? DEFAULT_TRANSACTION_GRACE_MS);
    await runner.query(`RESET app.current_organization`);
    const [row]: Array<{ org: string | null }> = await runner.query(
      `SELECT NULLIF(current_setting('app.current_organization', true), '') AS org`,
    );
    if (row?.org) throw new Error('app.current_organization survived RESET');
    await settleTransaction(runner, context.organizationId, 0);
    if (runner.isTransactionActive) throw new Error('a transaction began while the connection was being reset');
  } catch (error) {
    await discard(runner, 'cleanup_failed', error, context.organizationId);
    return;
  }
  try {
    await release();
  } catch (error) {
    // Releasing is local bookkeeping in pg-pool; if even that fails the connection is unusable.
    await discard(runner, 'release_failed', error, context.organizationId);
  }
}

async function settleTransaction(runner: QueryRunner, organizationId: string, graceMs: number): Promise<void> {
  if (!runner.isTransactionActive) return;
  const deadline = Date.now() + graceMs;
  while (runner.isTransactionActive && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  if (!runner.isTransactionActive) return;
  transactionsRolledBackOnRelease.inc();
  logger.error(
    { event: 'tenant_connection_open_transaction', organizationId },
    'Conexión devuelta con una transacción abierta; se revierte para no dejar bloqueos. Algún trabajo no se esperó.',
  );
  await runner.rollbackTransaction();
}

/** Destroy the connection instead of pooling it: pg-pool discards a client released with an error. */
async function discard(runner: QueryRunner, reason: string, error: unknown, organizationId?: string): Promise<void> {
  connectionsDiscarded.inc({ reason });
  logger.error(
    { event: 'tenant_connection_discarded', reason, organizationId, error: (error as Error)?.message },
    'Conexión descartada: su estado no pudo verificarse y no vuelve al pool.',
  );
  const destroy = (runner as unknown as { releasePostgresConnection?: (err: unknown) => Promise<void> })
    .releasePostgresConnection;
  try {
    if (destroy) await destroy.call(runner, error instanceof Error ? error : new Error(String(error)));
    else await runner.release();
  } catch (releaseError) {
    logger.error(
      { event: 'tenant_connection_discard_failed', reason, error: (releaseError as Error)?.message },
      'No se pudo descartar la conexión.',
    );
  }
}
