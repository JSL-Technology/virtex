import { EntityManager } from 'typeorm';
import { type IsoDate } from '../common/dates';

/**
 * The surface `AccountingModule` uses to run depreciation during period closing.
 *
 * ## Why this exists
 *
 * `AccountingModule` imported `FixedAssetsModule` via `forwardRef` so that
 * `ClosingAutomationService` could inject `DepreciationService`. That created a three-way cycle:
 *
 *   Accounting → FixedAssets → JournalEntries → (PeriodLockModule, which is from Accounting)
 *
 * Extracting the narrow contract into a port and a leaf `DepreciationModule` lets Accounting
 * depend on a leaf — something that has no upstream dependency on Accounting itself — instead of
 * on the full FixedAssetsModule.
 *
 * ## How to use it in AccountingModule
 *
 * ```ts
 * imports: [DepreciationModule],   // the leaf, not FixedAssetsModule
 * ```
 * ```ts
 * constructor(private readonly depreciation: DepreciationPort) {}
 * ```
 */
/**
 * What a period's run did, as the close needs to know it (AUDIT-004).
 *
 * `skipped` is not a detail: an asset due a charge that the run could not post is expense missing
 * from the period being closed. The port used to return nothing, the close recorded
 * «depreciation performed», and the month closed with the charge silently left out.
 */
export interface DepreciationPeriodOutcome {
  /** The run's record, or null when nothing was due. */
  runId: string | null;
  /** Assets charged in the accounting book. */
  chargedAssets: number;
  total: number;
  /** Assets that were due a charge and could not be charged, and why. */
  skipped: Array<{ id: string; number: string; name: string; reason: 'missing_accounts' | 'missing_retained_earnings' }>;
}

export abstract class DepreciationPort {
  /**
   * Charge every in-use asset everything it is due through the period's end.
   *
   * Idempotent: a month already charged to an asset is not charged again, whichever run reached it
   * first. The caller may pass its own `EntityManager` to take part in an outer transaction — the
   * close does — and who is closing, whom the run's record names.
   *
   * Returns what it charged and, above all, what it could NOT charge: the caller decides whether
   * that is acceptable (the close refuses it).
   */
  abstract runForPeriod(
    organizationId: string,
    period: { startDate: IsoDate; endDate: IsoDate },
    manager?: EntityManager,
    closedByUserId?: string | null,
  ): Promise<DepreciationPeriodOutcome>;
}
