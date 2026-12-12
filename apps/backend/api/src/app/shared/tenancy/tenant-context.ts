import { AsyncLocalStorage } from 'node:async_hooks';
import type { EntityManager } from 'typeorm';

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
  actor?: { userId: string | null; ipAddress: string | null };
}

/** The person and address the current request acts for, when there is a request. */
export function currentActor(): { userId: string | null; ipAddress: string | null } | undefined {
  return storage.getStore()?.actor;
}

const storage = new AsyncLocalStorage<TenantStore>();

export function runInTenantContext<T>(store: TenantStore, fn: () => T): T {
  return storage.run(store, fn);
}

/**
 * Runs `fn` with NO tenant context, synchronously.
 *
 * For code that deliberately starts a SEPARATE unit of work — `openTenantConnection` creating the
 * connection of a background job fired from inside a request. It is the explicit decision that the
 * new connection is not a second connection of the current unit of work (AUDIT-002).
 */
export function withoutTenantContext<T>(fn: () => T): T {
  return storage.exit(fn);
}

export function currentTenantStore(): TenantStore | undefined {
  return storage.getStore();
}

/** The organization the current work belongs to, or undefined outside a request. */
export function currentOrganizationId(): string | undefined {
  return storage.getStore()?.organizationId;
}
