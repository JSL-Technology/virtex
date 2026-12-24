import { EntityManager, QueryRunner } from 'typeorm';
import type { DocumentRef } from '@virtex/shared/types';
import { JournalEntryType, type JournalEntry } from './entities/journal-entry.entity';
import type { ReversalReason } from '../contracts/ledger-posting/ledger-text';
import { CreateJournalEntryDto } from './dto/create-journal-entry.dto';

/**
 * Identifies which subledger originated a journal entry.
 *
 * Defined here — in the posting contract — so operational modules (inventory,
 * accounts-payable, invoices, etc.) can import it from the port rather than
 * pulling it from an accounting entity they don't own.
 */
/** The kinds of entry a posting may state; with the port, so that who posts imports one file. */
export { JournalEntryType };

export enum ModuleSlug {
  GL = 'general-ledger',
  AP = 'accounts-payable',
  AR = 'accounts-receivable',
  INVENTORY = 'inventory',
}

/**
 * Context every posting carries: what the server knows about it and the request may not say.
 *
 * `actorUserId` is null only for entries the system generates on a schedule — depreciation,
 * recurring entries, automatic reversals — and those record the reason instead. It is not optional
 * for anything a person initiates: an entry with no author is not an auditable record.
 */
export interface PostingContext {
  actorUserId?: string | null;
  /** Who wrote it, when the one posting it is not: a recurring template's author, for its entries. */
  authorUserId?: string | null;
  systemReason?: string;
  /**
   * The document the entry accounts for (C-14). Every entry the system posts has one; an entry a
   * person writes by hand has none, unless a file or a template produced it.
   */
  source?: DocumentRef;
  /**
   * What kind of entry it is, for the reports that treat kinds apart. Decided here and never in the
   * request (C-01): a 77,000 rent sent as `CLOSING_ENTRY` was in the trial balance and not in the
   * income statement. Omitted, it is `MANUAL` or `SYSTEM_GENERATED`.
   */
  entryType?: JournalEntryType;
  affectsOpeningBalance?: boolean;
  /** An accrual: reversed on the first day of the following month. */
  reversesNextPeriod?: boolean;
  idempotencyKey?: string;
  module?: ModuleSlug;
  allowClosedPeriod?: boolean;
  /**
   * Lines posted to these accounts are written already reconciled. For an entry whose bank side
   * the bank itself has confirmed at the moment of posting — the opening balance of a bank
   * account, which is the bank's own figure on that date (its initial reconciliation, REC-01).
   */
  reconciledAccountIds?: readonly string[];
  /**
   * These lines were COPIED from entries already in the ledger: a reversal mirrors the original, the
   * year-end close carries the balances it closes, an account merge the balance it reclassifies, a
   * revaluation restates the balances it finds.
   *
   * What the ledger copies from itself is not judged again. The dimension tags travel as they are —
   * a value retired since must not stop a void, a close or a merge, and a tag that came out of the
   * ledger is a stronger guarantee than the rule that let it in. And the accounts may have been
   * deactivated, blocked or have expired since: refusing them would leave a document that cannot be
   * voided and a year that cannot be closed (C-04). Nor is a receivable asked for its customer again:
   * a balance older than that rule has none, and it still has to be restated and undone.
   *
   * In the context, not a separate argument: the cross-module posting contract
   * (`contracts/ledger-posting`) transports a context and nothing else, and a flag that only one
   * of the two posting paths could express would be the next place an entry was refused for the
   * wrong reason.
   */
  copiesLedger?: boolean;
}

/** What posts an entry for a document has to say: why, and which document. It does not compile without. */
export type DocumentPostingContext = PostingContext & { systemReason: string; source: DocumentRef };

/**
 * What undoes an entry says why; the rest it takes from the entry it undoes. Its document and its type
 * are the original's, so the two always cancel wherever a report includes one of them (C-42).
 */
export type ReversalPostingContext = Omit<PostingContext, 'source' | 'entryType' | 'affectsOpeningBalance' | 'reversesNextPeriod' | 'copiesLedger'> & {
  systemReason: string;
};

/**
 * The only surface operational modules may touch to write the ledger.
 *
 * ## Why this exists
 *
 * Inventory, payroll, accounts-payable and the other subledgers all need to post entries to the
 * general ledger. Before this port, they injected `JournalEntriesService` directly, which gave
 * them access to every method in that service — including read paths, search, approval flows and
 * attachment management — none of which a subledger should call.
 *
 * The port narrows the contract to the two posting methods that subledgers actually need.
 * `JournalEntriesModule` provides the concrete implementation by binding the token to
 * `JournalEntriesService`.
 *
 * ## How to use it
 *
 * In your module:
 * ```ts
 * imports: [JournalEntriesModule],   // already required for the token to resolve
 * ```
 * In your service constructor:
 * ```ts
 * constructor(private readonly posting: AccountingPostingPort) {}
 * ```
 */
export abstract class AccountingPostingPort {
  /**
   * Post one balanced entry within an existing database transaction.
   *
   * `createWithManager` is the preferred path for new subledger code. The EntityManager
   * participates in the outer transaction without wrapping it, so the subledger's own write and
   * the accounting entry are atomic at the database level.
   */
  abstract createWithManager(
    manager: EntityManager,
    createDto: CreateJournalEntryDto,
    organizationId: string,
    context: DocumentPostingContext,
  ): Promise<JournalEntry>;

  /**
   * Post one balanced entry on a caller-supplied QueryRunner.
   *
   * Kept for compatibility with older subledger code that holds a runner rather than a manager.
   * Prefer `createWithManager` in new code.
   */
  abstract createWithQueryRunner(
    queryRunner: QueryRunner,
    createDto: CreateJournalEntryDto,
    organizationId: string,
    context: DocumentPostingContext,
  ): Promise<JournalEntry>;

  /**
   * Reverse an existing entry on the caller's transaction.
   *
   * Used by subledger voids and by the year-end close. The reversal is a new entry; the original
   * is marked reversed. Both share the caller's transaction so neither survives without the other.
   */
  abstract createSystemReversal(
    journalEntryId: string,
    organizationId: string,
    options: { reversalDate: string; reason: ReversalReason },
    manager: EntityManager,
    context: ReversalPostingContext,
  ): Promise<JournalEntry>;
}
