import { AsyncLocalStorage } from 'node:async_hooks';
import type { EntityManager } from 'typeorm';

/** Who a request acts for, and from where. */
export interface TenantActor {
  userId: string | null;
  ipAddress: string | null;
  /** The API key the person's request came with, when a program sent it for them. */
  apiKeyId?: string | null;
}

/**
 * The tenant whose data the current unit of work may touch, and the connection bound to it.
 *
 * ## Why `AsyncLocalStorage`
 *
 * The row-level policies key off a PostgreSQL setting, `app.current_organization`, which lives on a
 * CONNECTION. So the tenant has to travel with whichever connection serves the request — not with a
 * parameter that 91 services would each have to remember to pass, which is the failure mode this
 * whole change exists to end.
 *
 * `i18n/request-locale.ts` already established the pattern here for the request's language. This is
 * the same shape for a stricter purpose: the locale being wrong shows the wrong words, the tenant
 * being wrong shows another company's ledger.
 */
export interface TenantStore {
  organizationId: string;
  /** Entity manager pinned to the connection where `app.current_organization` was set. */
  manager: EntityManager;
  /**
   * Who the request acts for, and from where — what an audit row records as its author. Absent for
   * background jobs, which have no person behind them (their rows name the job instead).
   */
  actor?: TenantActor;
  /**
   * A background job (`runAsTenantJob`): ALL of its data access runs on its one pinned connection,
   * `dataSource.query` and `dataSource.manager` included, inside its transactions too. A job that
   * held one connection and asked the pool for a second deadlocked as soon as as many jobs ran as
   * the pool has connections: each held a slot and waited for another that none would give back
   * (audit 2026-12-14, P-03).
   */
  job?: true;
  /**
   * Set the moment the unit of work ends, before its connection is reset and given back. Code that
   * outlives it still finds this store — the context follows every promise it set off — and must not
   * read through it: see `liveTenantStore`.
   */
  ended?: true;
}

/** The person and address the current request acts for, when there is a request. */
export function currentActor(): TenantActor | undefined {
  return storage.getStore()?.actor;
}

const storage = new AsyncLocalStorage<TenantStore>();

/** The API key the current request came with; null at a screen, in a job, or outside a request. */
export function currentApiKeyId(): string | null {
  return currentActor()?.apiKeyId ?? null;
}

export function runInTenantContext<T>(store: TenantStore, fn: () => T): T {
  return storage.run(store, fn);
}

export function currentTenantStore(): TenantStore | undefined {
  return storage.getStore();
}

/**
 * The unit of work still under way, or undefined when there is none or it has ended.
 *
 * For whoever decides which connection to use. A response is still being written after its handler
 * answered, and by then the request's connection is on its way back to the pool: read through it, a
 * query fails («Query runner already released») or, in the instant between its reset and its
 * release, sees no tenant and no rows.
 */
export function liveTenantStore(): TenantStore | undefined {
  const store = storage.getStore();
  // `isReleased` too: a copy of the store (`sealThenTransmit`) does not see the original's `ended`.
  return store && !store.ended && !store.manager.queryRunner?.isReleased ? store : undefined;
}

/** The organization the current work belongs to, or undefined outside a request. */
export function currentOrganizationId(): string | undefined {
  return storage.getStore()?.organizationId;
}
