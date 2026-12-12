/**
 * Simulation: running the REAL code of a transition inside a transaction that is always rolled back,
 * to show what it would do (AUDIT-001).
 *
 * ## Why a primitive of its own
 *
 * The issue preview used to open a query runner of its own and roll it back. That proved nothing:
 * only what was written through THAT runner's manager was inside the transaction. Every injected
 * repository the real transition reaches — numbering, posting, stock, quotas — wrote on the
 * request's connection instead, in autocommit, and survived the "rollback". A rollback is a
 * guarantee only for the connection it runs on, so a simulation must run on the connection every
 * other write of the unit of work goes to: the request's (or the job's) own.
 *
 * ## The contract
 *
 *  - `simulate(dataSource, work)` opens a full transaction (never a SAVEPOINT — a savepoint inside
 *    a caller's transaction would leave the caller free to commit what the simulation wrote) on
 *    the unit of work's connection, runs `work(manager)` and ROLLS BACK, whatever happens.
 *  - It refuses to start inside a transaction already open on that connection, for the same reason.
 *  - While it runs, {@link isSimulating} is true, and every effect outside the database that cannot
 *    be rolled back refuses or skips itself: {@link assertNotSimulating} is how it asks.
 *  - After the rollback, the connection must not be in a transaction any more; if it is, the
 *    simulation throws instead of returning a result that might have been committed.
 *
 * Outside a tenant unit of work (a script, a job, a test) it opens a tenant connection of its own
 * and runs `work` as that unit of work, so injected repositories resolve to it too — the same
 * guarantee. Opening a second connection beside an existing unit of work is never done: that is
 * the very bug this exists to prevent.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { DataSource, EntityManager, QueryRunner } from 'typeorm';
import { openTenantConnection, returnTenantConnection } from '../tenancy/tenant-connection';
import { currentTenantStore, runInTenantContext } from '../tenancy/tenant-context';

const simulation = new AsyncLocalStorage<{ label: string }>();

/** Whether the current async context is inside {@link simulate}. */
export function isSimulating(): boolean {
  return simulation.getStore() !== undefined;
}

/** Raised by an effect that cannot be undone, when it is reached inside a simulation. */
export class EffectDuringSimulationError extends Error {
  readonly code = 'EFFECT_DURING_SIMULATION';
  constructor(readonly effect: string) {
    super(`"${effect}" cannot run inside a simulation: it cannot be rolled back.`);
    this.name = 'EffectDuringSimulationError';
  }
}

/** Throw if inside a simulation. For effects that cannot be rolled back (a call, a mail, an event). */
export function assertNotSimulating(effect: string): void {
  if (isSimulating()) throw new EffectDuringSimulationError(effect);
}

export class SimulationNotIsolatedError extends Error {
  readonly code = 'SIMULATION_NOT_ISOLATED';
  constructor(reason: string) {
    super(`A simulation could not be isolated: ${reason}`);
    this.name = 'SimulationNotIsolatedError';
  }
}

/**
 * Run `work` on the unit of work's connection, inside a transaction that is always rolled back.
 *
 * `work` must write through the `manager` it receives or through injected repositories (which
 * resolve to the same connection); it must not open connections of its own.
 */
export async function simulate<T>(
  dataSource: DataSource,
  organizationId: string,
  label: string,
  work: (manager: EntityManager) => Promise<T>,
): Promise<T> {
  if (isSimulating()) throw new SimulationNotIsolatedError(`"${label}" started inside another simulation`);

  const store = currentTenantStore();
  if (store) {
    if (store.organizationId !== organizationId) {
      throw new SimulationNotIsolatedError(`"${label}" asked for another company than its unit of work's`);
    }
    const runner = store.manager.queryRunner;
    if (!runner) throw new SimulationNotIsolatedError(`"${label}": the unit of work has no connection of its own`);
    return rolledBack(runner, label, work);
  }

  const opened = await openTenantConnection(dataSource, organizationId, { kind: 'job' });
  try {
    return await runInTenantContext(opened.store, () => rolledBack(opened.runner, label, work));
  } finally {
    await returnTenantConnection(opened.runner, { organizationId, graceMs: 0 });
  }
}

async function rolledBack<T>(runner: QueryRunner, label: string, work: (manager: EntityManager) => Promise<T>): Promise<T> {
  if (runner.isTransactionActive) {
    // A SAVEPOINT inside the caller's transaction would leave the caller free to commit it.
    throw new SimulationNotIsolatedError(`"${label}" started inside an open transaction`);
  }
  await runner.startTransaction();
  try {
    return await simulation.run({ label }, () => work(runner.manager));
  } finally {
    await runner.rollbackTransaction();
    if (runner.isTransactionActive) {
      // Never hand back a result the caller could believe was undone when it may not be.
      throw new SimulationNotIsolatedError(`"${label}" is still in a transaction after its rollback`);
    }
  }
}
