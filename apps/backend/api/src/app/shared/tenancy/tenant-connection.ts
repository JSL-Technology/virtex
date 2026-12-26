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

/**
 * What a unit of work stamps on its connection, for its whole session (released with
 * `returnTenantConnection`), and who reads it:
 *
 *  - `app.current_organization` — the company. Every `tenant_isolation` policy.
 *  - `app.current_user_id` — the person, when there is one. The person-scoped policies of the
 *    tables that belong to a person rather than to a company (AUDIT-008), and the audit triggers.
 *  - `app.current_impersonator_id` — who is really at the keyboard during an impersonation, for the
 *    audit triggers. Never read by a policy: the session acts as the impersonated person.
 *  - `app.current_origin` — where the work comes from (`request POST /invoices/:id/issue`, `job`),
 *    for the audit triggers (AUDIT-010).
 *  - `app.current_api_key_id` — the API key a program sent the person's request with, for the audit
 *    triggers: `audit_logs` names it (R-16), and the trigger's record of the same change must too.
 *    Never read by a policy: a key acts with its person's permissions, in its person's company.
 *
 * A setting a unit of work has no value for is stamped EMPTY, never left as it was: a connection
 * carries exactly the claims of the unit of work holding it.
 */
export const UNIT_OF_WORK_SETTINGS = [
  'app.current_organization',
  'app.current_user_id',
  'app.current_impersonator_id',
  'app.current_origin',
  'app.current_api_key_id',
] as const;

export const STAMP_TENANT_SQL = `SELECT ${UNIT_OF_WORK_SETTINGS.map((name, i) => `set_config('${name}', $${i + 1}, false)`).join(', ')}`;

/** Every setting back to its default, in one round trip. */
export const RESET_UNIT_OF_WORK_SQL = UNIT_OF_WORK_SETTINGS.map((name) => `RESET ${name}`).join('; ');

/** Every setting read back after the reset: one that survived is the leak itself. */
export const READ_BACK_UNIT_OF_WORK_SQL = `SELECT ${UNIT_OF_WORK_SETTINGS.map(
  (name) => `NULLIF(current_setting('${name}', true), '') AS "${name}"`,
).join(', ')}`;

/** The shape of a user id. Anything else is not stamped: a policy casting it would fail every query. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The claims of one unit of work, as `STAMP_TENANT_SQL` takes them. */
export interface UnitOfWorkClaims {
  readonly organizationId: string | null;
  readonly userId?: string | null;
  readonly impersonatorId?: string | null;
  readonly origin?: string | null;
  readonly apiKeyId?: string | null;
}

/** The positional parameters of `STAMP_TENANT_SQL` for `claims`. */
export function stampParameters(claims: UnitOfWorkClaims): string[] {
  const uuid = (id: string | null | undefined) => (id && UUID.test(id) ? id : '');
  return [
    claims.organizationId ?? '',
    uuid(claims.userId),
    uuid(claims.impersonatorId),
    // Bounded: it is a label, and a setting has no business carrying a payload.
    (claims.origin ?? '').slice(0, 200),
    uuid(claims.apiKeyId),
  ];
}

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
  options: { kind: ConnectionKind; actor?: TenantStore['actor']; impersonatorId?: string | null; origin?: string },
): Promise<OpenTenantConnection> {
  if (!organizationId) throw new Error('A tenant connection needs the company it acts as.');
  return openStampedConnection(dataSource, organizationId, options);
}

/**
 * A pooled connection that acts for ONE PERSON and no company: `app.current_user_id` set,
 * `app.current_organization` empty. What a signed-in person's own rows are read through before a
 * company is in play — their principal, the companies they belong to — under the person-scoped
 * policies (AUDIT-008). No company's row is visible on it.
 */
export async function openPersonConnection(
  dataSource: DataSource,
  userId: string,
  options: { kind: ConnectionKind; ipAddress?: string | null; impersonatorId?: string | null; origin?: string },
): Promise<OpenTenantConnection> {
  if (!userId || !UUID.test(userId)) throw new Error('A person connection needs the id of the person it acts for.');
  return openStampedConnection(dataSource, null, {
    kind: options.kind,
    actor: { userId, ipAddress: options.ipAddress ?? null },
    impersonatorId: options.impersonatorId,
    origin: options.origin,
  });
}

async function openStampedConnection(
  dataSource: DataSource,
  organizationId: string | null,
  options: { kind: ConnectionKind; actor?: TenantStore['actor']; impersonatorId?: string | null; origin?: string },
): Promise<OpenTenantConnection> {
  // A unit of work of its own, even when opened from inside another (a job fired by a request):
  // created outside the current context so it is not taken for a second connection of that one.
  // The connection is acquired outside it too, so `db_nested_connections_total` (which reads the
  // context at pg-pool's `acquire`) does not count the unit of work's own connection.
  const runner = withoutTenantContext(() => dataSource.createQueryRunner());
  await withoutTenantContext(() => timedAcquire(options.kind, () => runner.connect()));
  const origin = options.origin ?? options.kind;
  try {
    await runner.query(
      STAMP_TENANT_SQL,
      stampParameters({
        organizationId,
        userId: options.actor?.userId,
        impersonatorId: options.impersonatorId,
        origin,
        apiKeyId: options.actor?.apiKeyId,
      }),
    );
  } catch (error) {
    await discard(runner, 'stamp_failed', error, organizationId ?? undefined);
    throw error;
  }
  return {
    runner,
    store: {
      organizationId,
      manager: dataSource.createEntityManager(runner),
      ...(options.actor ? { actor: options.actor } : {}),
      origin,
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
 *  2. `RESET` of every setting the unit of work stamped, then each is READ BACK: a reset that did
 *     not take is the leak itself.
 *  3. The transaction state is checked again with no `await` before the release, so work that began
 *     a transaction while RESET was in flight is caught before anyone else can borrow the connection.
 *
 * Any failure in 1–3 destroys the connection (`releasePostgresConnection(error)`, which pg-pool
 * documents as "do not reuse"), counts it and logs it. It never throws: the unit of work it ends
 * has already produced its result, and a cleanup failure must not replace that result.
 */
export async function returnTenantConnection(
  runner: QueryRunner,
  context: { organizationId: string | null; graceMs?: number; release?: () => Promise<void> },
): Promise<void> {
  if (runner.isReleased) return;
  const release = context.release ?? (() => runner.release());
  const organizationId = context.organizationId ?? undefined;
  try {
    await settleTransaction(runner, organizationId, context.graceMs ?? DEFAULT_TRANSACTION_GRACE_MS);
    await runner.query(RESET_UNIT_OF_WORK_SQL);
    const [row]: Array<Record<string, string | null>> = await runner.query(READ_BACK_UNIT_OF_WORK_SQL);
    const survivors = UNIT_OF_WORK_SETTINGS.filter((name) => row?.[name]);
    if (!row || survivors.length) throw new Error(`${survivors.join(', ') || 'the settings'} survived RESET`);
    await settleTransaction(runner, organizationId, 0);
    if (runner.isTransactionActive) throw new Error('a transaction began while the connection was being reset');
  } catch (error) {
    await discard(runner, 'cleanup_failed', error, organizationId);
    return;
  }
  try {
    await release();
  } catch (error) {
    // Releasing is local bookkeeping in pg-pool; if even that fails the connection is unusable.
    await discard(runner, 'release_failed', error, organizationId);
  }
}

async function settleTransaction(runner: QueryRunner, organizationId: string | undefined, graceMs: number): Promise<void> {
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
