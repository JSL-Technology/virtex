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
  /**
   * The company the unit of work acts as, stamped as `app.current_organization`. `null` in a
   * PERSON's unit of work (`runAsPerson`): a signed-in person with no company in play — loading
   * their principal, listing the companies they belong to — whose connection carries only
   * `app.current_user_id`, so the policies show them their own rows and no company's.
   */
  organizationId: string | null;
  /** Entity manager pinned to the connection where the unit of work's settings were stamped. */
  manager: EntityManager;
  /**
   * Who the request acts for, and from where — what an audit row records as its author. Absent for
   * background jobs, which have no person behind them (their rows name the job instead). `userId`
   * is stamped as `app.current_user_id`, which the person-scoped policies read (AUDIT-008).
   */
  actor?: { userId: string | null; ipAddress: string | null };
  /**
   * Where the work comes from — `request POST /invoices/:id/issue`, `job` — stamped as
   * `app.current_origin` for the audit triggers (AUDIT-010). Never an id or a query string.
   */
  origin?: string;
}

/** The person and address the current request acts for, when there is a request. */
export function currentActor(): { userId: string | null; ipAddress: string | null } | undefined {
  return storage.getStore()?.actor;
}

/** The person the current unit of work acts for, when it acts for one. */
export function currentPersonId(): string | undefined {
  return storage.getStore()?.actor?.userId ?? undefined;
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

/** The organization the current work belongs to, or undefined outside a request and in a person's unit of work. */
export function currentOrganizationId(): string | undefined {
  return storage.getStore()?.organizationId ?? undefined;
}
