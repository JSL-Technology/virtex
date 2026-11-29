import type { EntityManager } from 'typeorm';

/**
 * Work to run once the caller's transaction commits — never before it, and never if it rolls back.
 *
 * ## Why a contract
 *
 * Clearing a cache, sending a welcome email or enqueueing a job must happen after the data it
 * depends on is durable: before the commit, a request in between reads the old state and caches it
 * again, or the email announces an account whose transaction then rolls back. The scheduling has to
 * know the caller's transaction, so every caller hands it over. Handed to the platform's service
 * class, each call counted as a transaction shared with another module's service
 * (`verify:boundaries`, cross-module-transaction) in identity, purchasing and the budget control;
 * spoken through this vocabulary, the transaction crosses an explicit, typed seam the platform binds
 * (`SharedModule`, with `AfterCommitService`) — the same move as `ExchangeRates`.
 *
 * It is not a transactional outbox: if the process dies between the commit and the effect, the
 * effect is lost. What must not be lost belongs in an outbox (ADR-0009).
 *
 * An abstract class so it is its own injection token; it has no members of its own, so a test passes
 * any object with the method.
 */
export abstract class AfterCommit {
  /**
   * Registers `run` to execute after the transaction `manager` belongs to commits; outside a
   * transaction it runs at once, as there is nothing to wait for.
   */
  abstract runAfterCommit(manager: EntityManager, describe: string, run: () => Promise<unknown>): Promise<void>;
}
