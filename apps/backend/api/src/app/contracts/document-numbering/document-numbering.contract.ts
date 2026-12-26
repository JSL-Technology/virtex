import type { EntityManager } from 'typeorm';
import type { NumberSeriesType } from '@virtex/shared/types';

/**
 * The numbering every document is given, as a contract (ARQ-04).
 *
 * ## Why the caller's transaction crosses this seam
 *
 * An invoice, a purchase order, a journal entry must be numbered with no holes and no repeats: the
 * libro diario in the Dominican Republic, Mexico's `NumUnIdenPol` and the same rule in Colombia,
 * Peru and Ecuador read a hole as a deleted document. That is only possible if the number is taken
 * in the transaction that writes the document — commit and it is spent, roll back and it returns to
 * the series. A number taken in a transaction of its own would be spent by every document that then
 * failed.
 *
 * So the manager does cross from the document's module into the numbering, and it must. What the
 * boundary gate forbids (`cross-module-transaction`) is reaching *another module's class* with it;
 * this contract is the typed, bounded form of the same thing: modules depend on `DocumentNumbering`,
 * `NumberSeriesModule` binds it to its service, and the day a module is extracted it takes an
 * implementation over its own tables with it, without its callers changing.
 *
 * ## An abstract class, not an interface
 *
 * So that it is its own injection token: a module that numbers documents cannot boot without a
 * numbering — it fails at start, not on the first invoice. A test passes any object with these
 * methods (`numberSeriesFor` in `shared/number-series/number-series.testing.ts` is the real one).
 */
export abstract class DocumentNumbering {
  /**
   * The next number of the company's series for `type`, formatted, taken on `manager`'s
   * transaction. Atomic under any interleaving; given back if that transaction rolls back.
   *
   * Fails closed when a series that must be configured (the sales documents, prefixed in the books
   * language) was never given to the company, rather than inventing one.
   */
  abstract allocate(
    manager: EntityManager,
    organizationId: string,
    type: NumberSeriesType,
    options?: NumberingOptions,
  ): Promise<string>;

  /**
   * A new company's series, in its books language, on the provisioning transaction. Idempotent: a
   * series the company already has is left as it configured it.
   */
  abstract provision(manager: EntityManager, organizationId: string, language: string | null): Promise<void>;

  /** Whether the company has a series for `type` — what a provisioning check looks for. */
  abstract exists(manager: EntityManager, organizationId: string, type: NumberSeriesType): Promise<boolean>;
}

export interface NumberingOptions {
  /**
   * The year the document belongs to — calendar or fiscal, as its owner decides. Omitted: the
   * company's today, which is right for a document numbered as it is issued.
   */
  readonly year?: number;
  /** For a scoped series (journal entries: one per journal): which one, and the code it is numbered with. */
  readonly scope?: { readonly id: string; readonly label: string };
}
