import { Injectable, Logger } from '@nestjs/common';
import { DataSource, EntityManager, QueryRunner } from 'typeorm';
import { admitsPosting, resolvePostingPeriod } from '../accounting/period-status';
import { AuditTrailService } from '../audit/audit.service';
import { ActionType } from '../audit/entities/audit-log.entity';
import { toIsoDate } from '../common/dates';
import { roundAmount } from '../common/money';
import { BudgetControlRegistry } from '../contracts/budget-control/budget-control.contract';
import { BUSINESS_EVENTS } from '../contracts/business-events/business-events.contract';
import { BusinessEvents } from '../contracts/business-events/business-events.publisher';
import { ExchangeRates } from '../contracts/exchange-rates/exchange-rates.contract';
import { narrated, NarrativeRef, ReversalReason, type NarrativeSpec } from '../contracts/ledger-posting/ledger-text';
import { AfterCommit } from '../contracts/transactions/after-commit.contract';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../i18n/localized.exception';
import { organizationToday } from '../organizations/contracts/fiscal-today.contract';
import { SaasResource } from '../saas/enums/saas-resource.enum';
import { SaasService } from '../saas/saas.service';
import { updateInPlace } from '../shared/database/update-in-place';
import { DocumentTypeForApproval } from '../workflows/entities/approval-policy.entity';
import { WorkflowsService } from '../workflows/workflows.service';
import {
  DocumentPostingContext,
  ModuleSlug,
  PostingContext,
  ReversalPostingContext,
} from './accounting-posting.port';
import { journalsOf } from './books-of-company';
import { CreateJournalEntryDto } from './dto/create-journal-entry.dto';
import { ReverseJournalEntryDto, UpdateJournalEntryDto } from './dto/journal-entry-actions.dto';
import { JournalEntryLine } from './entities/journal-entry-line.entity';
import { JournalEntry, JournalEntryStatus } from './entities/journal-entry.entity';
import { describeEntryOrigin } from './entry-origin';
import { JournalEntryNumberingService } from './journal-entry-numbering.service';
import { LedgerNarrativeService } from './ledger-narrative.service';
import { ComposedEntry, EntryComposer } from './posting/entry-composer';
export { PostingContext } from './accounting-posting.port';

/**
 * Writes the general ledger: proposes an entry, sends it for approval, posts it, undoes it.
 *
 * ## Two doors, and which is which
 *
 * - **{@link record}** — whatever a PERSON writes, by hand, in a file, in a template or as an
 *   adjustment. It meets the plan's quota, the rules on what a person may post by hand, the budget
 *   and the approval policy. Correcting and reversing go through the same settlement.
 * - **{@link createWithManager}** — the accounting of a DOCUMENT its own module already approved. It
 *   says which document (`DocumentPostingContext`), and it is what the posting port exposes.
 *
 * There used to be seven ways for a person's entry to reach the ledger and two of them asked whether
 * it needed approval: 300,000 went in by correcting, importing or adjusting (audit 2026-12-21,
 * C-02). A new way in calls `record`, and there is nothing in it to forget.
 *
 * Validation is `posting/entry-composer.ts`; the origin rule, `entry-origin.ts`.
 */
@Injectable()
export class JournalEntriesService {
  private readonly logger = new Logger(JournalEntriesService.name);
  private readonly composer: EntryComposer;

  constructor(
    private readonly dataSource: DataSource,
    private readonly workflowsService: WorkflowsService,
    private readonly saasService: SaasService,
    private readonly numbering: JournalEntryNumberingService,
    private readonly auditTrail: AuditTrailService,
    rates: ExchangeRates,
    /** The narrative on a system-generated entry, in the tenant's books language. */
    private readonly narrative: LedgerNarrativeService,
    private readonly afterCommit: AfterCommit,
    private readonly events: BusinessEvents,
    budgetControl: BudgetControlRegistry,
  ) {
    this.composer = new EntryComposer(rates, narrative, budgetControl);
  }

  // ───────────────────────────────────────────────────────────────────────────
  // What a person writes
  // ───────────────────────────────────────────────────────────────────────────

  /** {@link record}, in a transaction of its own. */
  async create(createDto: CreateJournalEntryDto, organizationId: string, context: PostingContext): Promise<JournalEntry> {
    return this.dataSource.transaction((manager) => this.record(manager, createDto, organizationId, context));
  }

  /**
   * Record an entry a person wrote: validated completely before it exists, then posted, or left
   * waiting when the company's policy asks somebody else to approve it.
   *
   * One row, from proposal to posting: the approval request, its attachments and whoever saw it
   * pending all name the entry that is finally posted.
   */
  async record(
    manager: EntityManager,
    createDto: CreateJournalEntryDto,
    organizationId: string,
    context: PostingContext,
  ): Promise<JournalEntry> {
    const replayed = await this.findByIdempotencyKey(manager, organizationId, context);
    if (replayed) return replayed;

    // Metered inside the transaction that writes the entry, so a rolled-back post does not
    // consume quota and concurrent posts cannot all read the same pre-increment total. What the
    // scheduler posts from a template is not the company's activity, and a full quota does not stop
    // the rent from being booked.
    if (context.actorUserId) await this.saasService.enforceLimit(manager, organizationId, SaasResource.JOURNAL_ENTRIES);

    const composed = await this.composer.compose(manager, createDto, organizationId, context, { authored: true });
    return this.settle(manager, composed, organizationId, context, composed.totalDebit);
  }

  /**
   * Correct a posted entry: a replacement that, once in force, reverses it.
   *
   * A posted entry is never edited in place — the reversal and the replacement are both permanent
   * rows, and the original is marked MODIFIED and linked forward, so the correction is legible in
   * the book rather than hidden. While the replacement waits for approval the original stands
   * untouched: the reversal is posted with it, in the approving transaction.
   */
  async update(
    id: string,
    organizationId: string,
    updateDto: UpdateJournalEntryDto,
    context: PostingContext,
  ): Promise<JournalEntry> {
    return this.dataSource.transaction(async (manager) => {
      const { modificationReason, ...replacement } = updateDto;
      const original = await this.correctable(manager, organizationId, id);
      const composed = await this.composer.compose(
        manager,
        replacement,
        organizationId,
        {
          ...context,
          // What the original was, its correction is: an opening balance stays one.
          systemReason: original.systemReason ?? undefined,
          source: original.sourceType && original.sourceId ? { type: original.sourceType, id: original.sourceId } : undefined,
          entryType: original.entryType,
          affectsOpeningBalance: original.affectsOpeningBalance,
          reversesNextPeriod: original.reversesNextPeriod,
        },
        { authored: true },
      );
      await updateInPlace(manager, JournalEntry, composed.entry, { modifiedFromEntryId: original.id, modificationReason });
      // By the larger of the two: turning 300,000 into 100 moves 300,000 out of the books, and asking
      // only about the 100 would let anyone empty an approved entry.
      const amount = Math.max(composed.totalDebit, totalOf(original));
      return this.settle(manager, composed, organizationId, context, amount);
    });
  }

  /** Undo a posted entry with its mirror image, approved like any other entry of its size. */
  async reverse(
    id: string,
    organizationId: string,
    reverseDto: ReverseJournalEntryDto,
    context: PostingContext,
  ): Promise<JournalEntry> {
    return this.dataSource.transaction(async (manager) => {
      const original = await this.reversible(manager, organizationId, id);
      this.assertPersonsOwn(original, 'journal_entries.document_entry_reverse_through_document');
      await assertNotCapitalizationSource(manager, organizationId, id);
      const reversalContext = { ...context, systemReason: context.systemReason ?? 'reversal' };
      const composed = await this.composeReversal(manager, original, organizationId, reverseDto, reversalContext);
      return this.settle(manager, composed, organizationId, reversalContext, composed.totalDebit);
    });
  }

  /**
   * Reverse an accrual on the first day of the month after it, which is what `reversesNextPeriod`
   * says will happen (C-34).
   *
   * It asks for no approval of its own: whoever approved the accrual approved an entry that says it is
   * reversed the following month. Keyed by the accrual, so the scheduled run and a person doing it by
   * hand cannot both reverse it.
   */
  async createReversalEntry(id: string, organizationId: string, context: PostingContext): Promise<JournalEntry> {
    return this.dataSource.transaction(async (manager) => {
      const reversalContext: ReversalPostingContext = {
        ...context,
        systemReason: 'scheduled-accrual-reversal',
        idempotencyKey: `accrual-reversal:${id}`,
      };
      const replayed = await this.findByIdempotencyKey(manager, organizationId, reversalContext);
      if (replayed) return replayed;
      const original = await this.reversible(manager, organizationId, id);
      if (!original.reversesNextPeriod) throw new BadRequestError('journal_entries.entry_not_marked_automatic_reversal');
      const due = accrualReversalDate(original.date);
      const today = await organizationToday(manager, organizationId);
      // Before its month has begun there is nothing to reverse yet: both would be in the same accounts
      // with the later one dated in the future.
      if (due > today) throw new BadRequestError('journal_entries.accrual_not_due_yet', { date: due });
      // In a month already closed, on today's date: an adjustment in the open book, as a correction is.
      const reversalDate = await this.dateInOpenPeriod(manager, organizationId, due, today);
      return this.reverseWithin(manager, original, organizationId, { reversalDate, reason: { key: 'ledger.reversal.scheduled_reason' } }, reversalContext);
    });
  }

  // ───────────────────────────────────────────────────────────────────────────
  // What a document posts
  // ───────────────────────────────────────────────────────────────────────────

  /** Post the accounting of a document its module has approved, inside the caller's transaction. */
  async createWithManager(
    manager: EntityManager,
    createDto: CreateJournalEntryDto,
    organizationId: string,
    context: DocumentPostingContext,
  ): Promise<JournalEntry> {
    const replayed = await this.findByIdempotencyKey(manager, organizationId, context);
    if (replayed) return replayed;

    const composed = await this.composer.compose(manager, createDto, organizationId, context, { authored: false });
    return this.markPosted(manager, composed.entry, organizationId, context, { periodHeld: true });
  }

  /**
   * Post on a caller-supplied `QueryRunner`.
   *
   * Kept because several subledgers hold a runner rather than a manager. It is the same path;
   * `createWithManager` is the one to prefer in new code.
   */
  async createWithQueryRunner(
    queryRunner: QueryRunner,
    createDto: CreateJournalEntryDto,
    organizationId: string,
    context: DocumentPostingContext,
  ): Promise<JournalEntry> {
    return this.createWithManager(queryRunner.manager, createDto, organizationId, context);
  }

  /** Reverse on the caller's transaction — used by the close and by subledger voids. */
  async createSystemReversal(
    journalEntryId: string,
    organizationId: string,
    options: { reversalDate: string; reason: ReversalReason },
    manager: EntityManager,
    context: ReversalPostingContext,
  ): Promise<JournalEntry> {
    const original = await this.reversible(manager, organizationId, journalEntryId);
    return this.reverseWithin(manager, original, organizationId, options, context);
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Approval
  // ───────────────────────────────────────────────────────────────────────────

  /** The one place that asks whether an entry a person proposed needs somebody else's approval. */
  private async settle(
    manager: EntityManager,
    composed: ComposedEntry,
    organizationId: string,
    context: PostingContext,
    amount: number,
  ): Promise<JournalEntry> {
    const { entry } = composed;
    const request = await this.workflowsService.startApprovalProcess(
      organizationId,
      entry.id,
      DocumentTypeForApproval.JOURNAL_ENTRY,
      amount,
      // Who raised it, so the approver cannot be the same person. Without this there is no
      // segregation of duties at all: the request recorded no submitter, so nothing could compare.
      context.authorUserId ?? context.actorUserId ?? null,
      manager,
    );
    if (!request) return this.putInForce(manager, entry, organizationId, context, { periodHeld: true });

    await updateInPlace(manager, JournalEntry, entry, { status: JournalEntryStatus.PENDING_APPROVAL });
    await this.recordAudit(manager, entry, organizationId, context, ActionType.CREATE, 'submitted-for-approval');
    // Announced once the entry has committed: its approvers are told about a request that exists.
    await this.afterCommit.runAfterCommit(manager, `approval ${request.id}`, () => this.workflowsService.announcePending(request.id));
    this.logger.log(`Asiento ${entry.id} enviado para aprobación.`);
    return entry;
  }

  /**
   * Post an entry whose approval has just been granted, in the approving transaction.
   *
   * ## Why this is a method and not an event listener
   *
   * It used to be `@OnEvent('approval.request.approved')`, bound to an event nothing emitted — so
   * an approved entry was never posted at all. Restoring the emit would have made it work and left
   * it fragile: an in-process listener runs after the approval commits, so a process that dies in
   * between leaves the request approved and the entry unposted, which is the same failure by a
   * different route, and a listener that throws reports to nobody.
   *
   * `WorkflowsService.approve` calls this inside its own transaction through
   * `JournalEntryApprovalHandler`. The approval and the posting commit together or roll back
   * together, and a posting that cannot happen — closed period, blocked account, exhausted budget —
   * fails the approval visibly instead of silently.
   */
  async postApproved(
    manager: EntityManager,
    entry: JournalEntry,
    organizationId: string,
    approvedByUserId: string,
  ): Promise<JournalEntry> {
    // The request already refuses whoever submitted it; whoever wrote it may be somebody else.
    if (entry.createdByUserId && entry.createdByUserId === approvedByUserId) {
      throw new ForbiddenError('journal_entries.author_cannot_approve');
    }
    // Days pass between proposing and approving: what was checked then is checked again now.
    if (!entry.reversesEntryId) await this.composer.recheck(manager, entry, organizationId);
    return this.putInForce(manager, entry, organizationId, { actorUserId: approvedByUserId, systemReason: 'approval-granted' });
  }

  /** Take back an entry still waiting for approval: whoever proposed it, before anybody decides. */
  async withdraw(id: string, organizationId: string, actorUserId: string): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const proposed = await manager.findOneBy(JournalEntry, { id, organizationId });
      if (!proposed) throw new NotFoundError('journal_entries.entry_not_found');
      if (proposed.createdByUserId !== actorUserId) throw new ForbiddenError('journal_entries.only_author_withdraws');
      // The request before the entry: whoever decides it locks them in that order. When somebody has
      // just decided it, the entry read after the lock says so.
      await this.workflowsService.cancelPending(manager, organizationId, DocumentTypeForApproval.JOURNAL_ENTRY, id, actorUserId);
      const entry = await manager.findOneOrFail(JournalEntry, { where: { id, organizationId }, loadEagerRelations: false, lock: { mode: 'pessimistic_write' } });
      if (entry.status !== JournalEntryStatus.PENDING_APPROVAL) throw new ConflictError('journal_entries.only_pending_can_be_withdrawn');
      await manager.update(JournalEntry, { id, organizationId }, { status: JournalEntryStatus.WITHDRAWN });
      await this.recordAudit(manager, { ...entry, status: JournalEntryStatus.WITHDRAWN } as JournalEntry, organizationId, { actorUserId }, ActionType.UPDATE, 'withdrawn');
    });
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Putting an entry in force
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * Post an entry a person proposed, together with what it does to another: a correction reverses the
   * original and replaces it, a reversal marks it reversed. The original is looked at again here, and
   * locked: it may have been reversed or corrected while this one waited.
   */
  private async putInForce(
    manager: EntityManager,
    entry: JournalEntry,
    organizationId: string,
    context: PostingContext,
    period: { periodHeld?: boolean } = {},
  ): Promise<JournalEntry> {
    if (entry.modifiedFromEntryId) {
      const original = await this.correctable(manager, organizationId, entry.modifiedFromEntryId, entry.id);
      await this.reverseWithin(
        manager,
        original,
        organizationId,
        {
          reversalDate: await this.dateInOpenPeriod(manager, organizationId, toIsoDate(original.date), toIsoDate(entry.date)),
          reason: { key: 'ledger.reversal.modification_reason', params: { reason: entry.modificationReason ?? '' } },
        },
        { actorUserId: context.actorUserId, systemReason: 'modification-reversal' },
      );
      const replacement = await this.markPosted(manager, entry, organizationId, context, period);
      await manager.update(
        JournalEntry,
        { id: original.id, organizationId },
        {
          status: JournalEntryStatus.MODIFIED,
          modifiedToEntryId: replacement.id,
          modificationReason: entry.modificationReason,
        },
      );
      this.logger.log(`Asiento ${original.entryNumber} modificado; reemplazado por ${replacement.entryNumber}.`);
      return replacement;
    }
    if (entry.reversesEntryId) {
      const original = await this.reversible(manager, organizationId, entry.reversesEntryId, entry.id);
      return this.completeReversal(manager, original, entry, organizationId, context, period);
    }
    return this.markPosted(manager, entry, organizationId, context, period);
  }

  /**
   * Move an entry to POSTED: give it its place in the journal's series, stamp who and when, write
   * the audit row and announce it — all inside the caller's transaction.
   *
   * The only place an entry becomes part of the ledger, so it is where the event is published: once
   * per entry, whichever way it came (C-41). It used to be published only for approved ones.
   */
  private async markPosted(
    manager: EntityManager,
    entry: JournalEntry,
    organizationId: string,
    context: PostingContext,
    /**
     * Composing the entry resolved the period on this same transaction a moment ago, and its row is
     * still locked, so nobody can have closed it since. Never for an entry composed in another.
     */
    { periodHeld = false }: { periodHeld?: boolean } = {},
  ): Promise<JournalEntry> {
    // The period is checked again HERE, not only when the entry was composed.
    //
    // An entry sent for approval is validated when it is composed and posted when somebody
    // approves it, and those are different moments — days apart in a tenant with a real approval
    // chain. If the period closed in between, the first check is stale and the entry would land
    // in a month the taxpayer has already declared. This is the only place every posting passes
    // through, so it is where the check has to be: only who has just made it may say so.
    if (!periodHeld) {
      await resolvePostingPeriod(manager, organizationId, entry.date, context.module ?? ModuleSlug.GL, {
        allowClosedPeriod: context.allowClosedPeriod === true,
        openNextYear: context.allowClosedPeriod !== true,
      });
    }

    const journal = (await journalsOf(manager, organizationId)).find(({ id }) => id === entry.journalId);
    if (!journal) throw new BadRequestError('journal_entries.specified_journal_does_not_exist_organization');

    const entryNumber = await this.numbering.allocate(
      manager,
      organizationId,
      journal,
      entry.date instanceof Date ? entry.date : new Date(`${entry.date}T00:00:00Z`),
    );
    // Its header, and nothing of its lines: they are as they were written.
    const posted = await updateInPlace(manager, JournalEntry, entry, {
      entryNumber,
      status: JournalEntryStatus.POSTED,
      postedByUserId: context.actorUserId ?? null,
      postedAt: new Date(),
    });

    await this.recordAudit(manager, posted, organizationId, context, ActionType.CREATE, 'posted');

    await this.events.publish(manager, BUSINESS_EVENTS.JOURNAL_ENTRY_POSTED, { type: 'JOURNAL_ENTRY', id: posted.id }, {
      organizationId,
      actorUserId: context.actorUserId ?? null,
      entryId: posted.id,
      entryNumber: posted.entryNumber,
      date: toIsoDate(posted.date),
      journalCode: journal.code,
      description: posted.description,
      amount: totalOf(posted),
      currencyCode: posted.currencyCode ?? null,
      entryType: posted.entryType,
      sourceType: posted.sourceType,
      sourceId: posted.sourceId,
    });

    this.logger.log(
      `Asiento ${posted.entryNumber} contabilizado por ${context.actorUserId ?? 'el sistema'}.`,
    );
    return posted;
  }

  /**
   * The entry a previous attempt at this same business fact already wrote, if there is one.
   *
   * The lookup is the fast path; the unique index on `(organization_id, idempotency_key)` is what
   * actually holds under concurrency, because two transactions can both read "not posted yet"
   * before either commits. The loser gets a unique-violation, which is the correct outcome: its
   * whole transaction rolls back and the fact stays booked exactly once.
   */
  private async findByIdempotencyKey(
    manager: EntityManager,
    organizationId: string,
    context: PostingContext,
  ): Promise<JournalEntry | null> {
    if (!context.idempotencyKey) return null;
    const existing = await manager.findOne(JournalEntry, {
      where: { organizationId, idempotencyKey: context.idempotencyKey },
      relations: ['lines'],
    });
    if (existing) {
      this.logger.log(
        `Asiento ${existing.entryNumber ?? existing.id} ya existía para ` +
          `${context.idempotencyKey}; no se contabiliza de nuevo.`,
      );
    }
    return existing;
  }

  /**
   * Audit rows for accounting events are written *in the transaction*, not fired and forgotten.
   *
   * `AuditTrailService.record` deliberately does not await its own save so an HTTP request is not
   * held up by logging. For a ledger that trade is wrong: if the audit row is lost the posting it
   * describes still exists, and the book has an entry nobody is accountable for. Here the row and
   * the entry commit together or not at all.
   */
  private async recordAudit(
    manager: EntityManager,
    entry: JournalEntry,
    organizationId: string,
    context: PostingContext,
    action: ActionType,
    event: string,
  ): Promise<void> {
    await this.auditTrail.recordWithManager(manager, {
      userId: context.actorUserId ?? null,
      organizationId,
      entity: 'journal_entries',
      entityId: entry.id,
      actionType: action,
      newValue: {
        event,
        entryNumber: entry.entryNumber,
        status: entry.status,
        date: entry.date,
        journalId: entry.journalId,
        description: entry.description,
        systemReason: context.systemReason ?? null,
        ...(entry.sourceType ? { source: `${entry.sourceType}:${entry.sourceId}` } : {}),
      },
    });
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Undoing
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * The entry, locked, if it can still be reversed.
   *
   * Locked because two people can press «reverse» at once: the second waits here and then finds it
   * already reversed, with a message that says so, instead of failing on an index at the commit.
   */
  private async reversible(manager: EntityManager, organizationId: string, id: string, proposalId?: string): Promise<JournalEntry> {
    await manager.query(`SELECT 1 FROM "journal_entries" WHERE "id" = $1 AND "organization_id" = $2 FOR UPDATE`, [id, organizationId]);
    const original = await manager.findOne(JournalEntry, {
      where: { id, organizationId },
      relations: ['lines', 'lines.valuations'],
    });
    if (!original) throw new NotFoundError('journal_entries.entry_reverse_not_found');
    if (original.status !== JournalEntryStatus.POSTED) {
      throw new BadRequestError('journal_entries.only_posted_entries_can_reversed');
    }
    if (original.isReversed) throw new BadRequestError('journal_entries.entry_has_already_reversed');
    if (original.lines.some((line) => line.isReconciled)) {
      throw new ConflictError('journal_entries.entry_containing_reconciled_lines_cannot_reversed');
    }
    await this.assertNoOtherProposal(manager, original, proposalId);
    return original;
  }

  /** The entry, locked, if a person may still correct it. */
  private async correctable(manager: EntityManager, organizationId: string, id: string, proposalId?: string): Promise<JournalEntry> {
    await manager.query(`SELECT 1 FROM "journal_entries" WHERE "id" = $1 AND "organization_id" = $2 FOR UPDATE`, [id, organizationId]);
    const original = await manager.findOne(JournalEntry, {
      where: { id, organizationId },
      relations: ['lines', 'lines.valuations'],
    });
    if (!original) throw new NotFoundError('journal_entries.original_entry_not_found');
    if (original.status !== JournalEntryStatus.POSTED) {
      throw new BadRequestError('journal_entries.only_posted_entries_can_modified');
    }
    if (original.isReversed) throw new BadRequestError('journal_entries.entry_has_already_reversed');
    this.assertPersonsOwn(original, 'journal_entries.generated_entry_correct_from_source');
    if (original.lines.some((line) => line.isReconciled)) {
      throw new ConflictError('journal_entries.entry_containing_reconciled_lines_cannot_modified');
    }
    await assertNotCapitalizationSource(manager, organizationId, id);
    await this.assertNoOtherProposal(manager, original, proposalId);
    return original;
  }

  /**
   * One change to an entry at a time: with a correction waiting for approval, neither another
   * correction nor a reversal of it can be proposed. Whichever was approved second would have been
   * decided over an entry that is no longer what its approver read.
   */
  private async assertNoOtherProposal(manager: EntityManager, original: JournalEntry, proposalId?: string): Promise<void> {
    const [waiting] = await manager.query<Array<{ correction: boolean }>>(
      `SELECT "modified_from_entry_id" IS NOT NULL AS correction FROM "journal_entries"
        WHERE "organization_id" = $1 AND ("modified_from_entry_id" = $2 OR "reverses_entry_id" = $2)
          AND "status" IN ('Draft', 'Pending Approval') AND "id" IS DISTINCT FROM $3::uuid LIMIT 1`,
      [original.organizationId, original.id, proposalId ?? null],
    );
    if (!waiting) return;
    throw new ConflictError(
      waiting.correction ? 'journal_entries.entry_has_correction_waiting' : 'journal_entries.entry_has_reversal_waiting',
      { number: original.entryNumber ?? '' },
    );
  }

  /** The accounting of a document is corrected and undone from the document (see `entry-origin.ts`). */
  private assertPersonsOwn(entry: JournalEntry, refusalKey: string): void {
    const origin = describeEntryOrigin(entry);
    if (origin.locked) throw new ConflictError(refusalKey, { number: entry.entryNumber ?? '', reason: origin.reason });
  }

  /** Compose the mirror image of an entry and post it. */
  private async reverseWithin(
    manager: EntityManager,
    original: JournalEntry,
    organizationId: string,
    options: { reversalDate: string; reason: ReversalReason },
    context: ReversalPostingContext,
  ): Promise<JournalEntry> {
    const composed = await this.composeReversal(manager, original, organizationId, options, context);
    return this.completeReversal(manager, original, composed.entry, organizationId, context, { periodHeld: true });
  }

  /** Post a composed reversal and mark the original as reversed by it. */
  private async completeReversal(
    manager: EntityManager,
    original: JournalEntry,
    reversalEntry: JournalEntry,
    organizationId: string,
    context: PostingContext,
    period: { periodHeld?: boolean } = {},
  ): Promise<JournalEntry> {
    const reversal = await this.markPosted(manager, reversalEntry, organizationId, context, period);

    // Targeted UPDATE rather than `save` on a stale in-memory copy. Saving the entity that was
    // loaded before the reversal ran writes back every column it holds, which is how `isReversed`
    // used to be reset to false by a later save in the same transaction.
    await manager.update(JournalEntry, { id: original.id, organizationId }, { isReversed: true });

    await this.recordAudit(manager, original, organizationId, context, ActionType.UPDATE, `reversed-by:${reversal.entryNumber}`);
    return reversal;
  }

  /**
   * The mirror image of an entry, as its own entry linked back to the original. Its document and its
   * type are the original's: whatever a report leaves out of one it leaves out of the other, so the
   * two cancel everywhere (C-42).
   *
   * Built from the stored lines and their per-ledger valuations, so a multi-GAAP entry reverses in
   * every ledger it touched, not just the default one.
   */
  private async composeReversal(
    manager: EntityManager,
    original: JournalEntry,
    organizationId: string,
    options: { reversalDate: string; reason: ReversalReason },
    context: ReversalPostingContext | (PostingContext & { systemReason: string }),
  ): Promise<ComposedEntry> {
    //  El relato en el idioma en que se llevan los libros del inquilino.
    const reason = isNarrativeSpec(options.reason)
      ? await this.narrative.describe(manager, organizationId, options.reason.key, options.reason.params)
      : options.reason;
    const reversalWords = await this.narrative.describeAll(manager, organizationId, {
      entry: {
        key: 'ledger.reversal.entry',
        params: {
          number: original.entryNumber ?? original.id.slice(0, 8),
          reason,
        },
      },
      linePrefix: { key: 'ledger.reversal.line_prefix' },
    });
    // A reversed line reads «Reversión: <the original's>»; on a screen in another language the
    // original's own narrative is rendered inside it, when the system wrote one.
    const reversedLine = (text: string, key: string | null | undefined, params: NarrativeRef['params'] | null | undefined): NarrativeRef => ({
      key: 'ledger.reversal.line',
      params: { line: key ? { key, params: params ?? {} } : text },
    });

    const reversalDto: CreateJournalEntryDto = {
      date: options.reversalDate,
      ...narrated(reversalWords.entry),
      journalId: original.journalId,
      // The reversal is posted to the book the original was posted to.
      ledgerId: original.ledgerId,
      // In the books' currency, each line stating its own: the original's amounts are already the
      // ledger's, and handing them back under the original's currency converted them a second time —
      // 1 000 dollars at 58.50, 58 500 pesos, reversed as 3 422 250. Each line keeps the currency,
      // the foreign amount and the rate it had, so a dollar bank takes the reversal of its own line
      // and the foreign balances it carries cancel exactly, whatever the rate on the reversal's day.
      currencyCode: undefined,
      exchangeRate: undefined,
      lines: inOrder(original.lines).map((line) => ({
        accountId: line.accountId,
        ...(line.customerId ? { customerId: line.customerId } : {}),
        ...(line.supplierId ? { supplierId: line.supplierId } : {}),
        debit: Number(line.credit),
        credit: Number(line.debit),
        ...(line.currencyCode
          ? {
              currencyCode: line.currencyCode,
              foreignCurrencyDebit: Number(line.foreignCurrencyCredit ?? 0),
              foreignCurrencyCredit: Number(line.foreignCurrencyDebit ?? 0),
              ...(line.exchangeRate !== null && line.exchangeRate !== undefined ? { exchangeRate: Number(line.exchangeRate) } : {}),
            }
          : {}),
        description: `${reversalWords.linePrefix}${line.description || original.description}`,
        narrative: line.description
          ? reversedLine(line.description, line.descriptionKey, line.descriptionParams)
          : reversedLine(original.description, original.descriptionKey, original.descriptionParams),
        dimensions: line.dimensions,
        // The reversal undoes the amount where it originated, so a restatement for inflation sees
        // the two cancel at every index instead of restating them from different months.
        ...(line.originDate ? { originDate: toIsoDate(line.originDate) } : {}),
        valuations: line.valuations?.map((valuation) => ({
          ledgerId: valuation.ledgerId,
          debit: Number(valuation.credit),
          credit: Number(valuation.debit),
        })),
      })),
    };

    const composed = await this.composer.compose(
      manager,
      reversalDto,
      organizationId,
      {
        ...context,
        source: original.sourceType && original.sourceId
          ? { type: original.sourceType, id: original.sourceId }
          : { type: 'JOURNAL_ENTRY', id: original.id },
        entryType: original.entryType,
        affectsOpeningBalance: original.affectsOpeningBalance,
        copiesLedger: true,
      },
      { authored: false },
    );
    await updateInPlace(manager, JournalEntry, composed.entry, { reversesEntryId: original.id });
    return composed;
  }

  /**
   * The date it should bear while its period is open; otherwise the other one.
   *
   * A correction undoes the original where the original lives: on its own date, in its own period. It
   * used to take the corrected date, so moving an entry from 2031 to 2026 left the original in 2031
   * and put its reversal beside the replacement in 2026, where the two cancelled out — the correction
   * corrected nothing (QA R3-A02). Only when that period is already closed does the reversal fall on
   * the later date, as an adjustment in the open book rather than a change to a sealed one.
   */
  private async dateInOpenPeriod(
    manager: EntityManager,
    organizationId: string,
    wanted: string,
    otherwise: string,
  ): Promise<string> {
    return (await admitsPosting(manager, organizationId, wanted)) ? wanted : otherwise;
  }
}

function isNarrativeSpec(reason: ReversalReason): reason is NarrativeSpec {
  return typeof reason === 'object' && 'key' in reason;
}

/** What an entry moves: the sum of its debits, in the books' currency. */
function totalOf(entry: JournalEntry): number {
  return roundAmount(entry.lines.reduce((total, line) => total + Number(line.debit), 0));
}

/** The lines as they were written. */
function inOrder(lines: readonly JournalEntryLine[]): JournalEntryLine[] {
  return [...lines].sort((a, b) => a.lineNumber - b.lineNumber);
}

/** The first day of the month after the accrual: what «reverses next period» means. */
export function accrualReversalDate(date: Date | string): string {
  const [year, month] = toIsoDate(date).split('-').map(Number);
  return new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
}

/**
 * An entry fixed assets were capitalized from (audit 2026-11-07, FINB-15) is their cost in the
 * ledger: reversed or replaced, it would take that cost out while the register kept the assets.
 * They are linked to what really brought them in first.
 */
async function assertNotCapitalizationSource(manager: EntityManager, organizationId: string, entryId: string): Promise<void> {
  // An asset capitalized from it, or a later cost added to one from it (FINB-16).
  const assets: Array<{ number: string }> = await manager.query(
    `SELECT DISTINCT fa."number" FROM "fixed_asset" fa
      WHERE fa."organization_id" = $1
        AND ((fa."capitalization_method" = 'JOURNAL_ENTRY' AND fa."capitalization_entry_id" = $2)
          OR EXISTS (SELECT 1 FROM "fixed_asset_events" e
                      WHERE e."fixed_asset_id" = fa."id" AND e."organization_id" = $1 AND e."type" = 'ADDITION'
                        AND e."voided_at" IS NULL AND e."source_entry_id" = $2))
      ORDER BY fa."number"`,
    [organizationId, entryId],
  );
  if (assets.length > 0) {
    throw new ConflictError('journal_entries.entry_capitalized_fixed_assets', { assets: assets.map((asset) => asset.number).join(', ') });
  }
}
