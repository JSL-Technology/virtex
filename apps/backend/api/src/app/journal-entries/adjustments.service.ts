
import { Injectable, Logger } from '@nestjs/common';
import { DataSource, EntityManager, In } from 'typeorm';
import { JournalEntriesService } from './journal-entries.service';
import { CreateReclassificationEntryDto } from './dto/reclassification-entry.dto';
import { JournalEntry, JournalEntryType } from './entities/journal-entry.entity';
import { CreatePeriodEndAdjustmentDto } from './dto/period-end-adjustment.dto';
import { CreateAuditAdjustmentDto } from './dto/audit-adjustment.dto';
import { FiscalYear, FiscalYearStatus } from '../accounting/entities/fiscal-year.entity';
import { BadRequestError, NotFoundError } from '../i18n/localized.exception';
import { CreateJournalEntryLineDto } from './dto/create-journal-entry.dto';
import { Account, AccountType } from '../chart-of-accounts/entities/account.entity';
import { organizationLedgerAccounts } from '../organizations/contracts/ledger-accounts.contract';
import { Journal } from './entities/journal.entity';
import { Ledger } from '../accounting/entities/ledger.entity';
import { closingSideFor } from '../chart-of-accounts/account-balances.service';
import { roundAmount, toCents } from '../common/money';
import { toIsoDate } from '../common/dates';
import { LedgerNarrativeService } from './ledger-narrative.service';
import { I18nService } from '../i18n/i18n.service';
import { SYSTEM_JOURNALS } from '../contracts/ledger-posting/system-journals';
import { described, LedgerText } from '../contracts/ledger-posting/ledger-text';
import { assertLinesPostable } from './posting/account-rules';
import { composeKey, type DocumentRef } from '@virtex/shared/types';

@Injectable()
export class AdjustmentsService {
  private readonly logger = new Logger(AdjustmentsService.name);

  constructor(
    private readonly journalEntriesService: JournalEntriesService,
    private readonly dataSource: DataSource,
    /**
     * The narrative on every entry this service posts, in the tenant's books language.
     *
     * Defaulted so a spec that constructs the service directly keeps working; the module provides
     * the real instance. See `LedgerNarrativeService` for why the books language and not the
     * reader's.
     */
    private readonly narrative: LedgerNarrativeService = new LedgerNarrativeService(
      new I18nService(),
    ),
  ) {}

  /**
   * How an account reads inside a narrative: `1105 — Banco Popular`.
   *
   * The reclassification lines used to name the counter-account by the first eight characters of
   * its UUID — `Transferencia a cta. relacionada con 3f8b21a0` — which identifies nothing to the
   * accountant reading the ledger and nothing to the auditor reading it later. Then by its code
   * and its name interpolated as it is kept, `{ es: 'Bancos' }`, which printed
   * «1105 — [object Object]». The label is a narrative of its own now: the books read the name in
   * their language, and a reader in another one reads it in theirs.
   */
  private async accountLabel(
    manager: EntityManager,
    organizationId: string,
    accountId: string,
  ): Promise<LedgerText> {
    const account = await manager.findOne(Account, {
      where: { id: accountId, organizationId },
      select: { id: true, code: true, name: true },
    });
    // Both accounts are posted to right after this: one that is not the company's is refused there,
    // with the message that says so. Here it is refused first, so no narrative names a UUID.
    if (!account) throw new BadRequestError('journal_entries.one_more_accounts_not_found_inactive');
    return this.narrative.describe(manager, organizationId, 'ledger.account_label', { code: account.code, name: account.name });
  }

  async createReclassification(
    dto: CreateReclassificationEntryDto,
    organizationId: string,
    actorUserId: string,
  ): Promise<JournalEntry> {
    if (dto.fromAccountId === dto.toAccountId) {
      throw new BadRequestError('journal_entries.source_destination_accounts_cannot_same');
    }

    const manager = this.dataSource.manager;
    const [fromLabel, toLabel] = await Promise.all([
      this.accountLabel(manager, organizationId, dto.fromAccountId),
      this.accountLabel(manager, organizationId, dto.toAccountId),
    ]);
    const words = await this.narrative.describeAll(manager, organizationId, {
      header: { key: 'ledger.adjustment.reclassification', params: { description: dto.description } },
      out: { key: 'ledger.adjustment.transfer_out', params: { account: toLabel } },
      in: { key: 'ledger.adjustment.transfer_in', params: { account: fromLabel } },
    });

    // The amount changes account, not customer or supplier: both lines are with the same one.
    const party = { customerId: dto.customerId, supplierId: dto.supplierId };
    const entryDto = {
      date: dto.date,
      ...described(words.header),
      journalId: dto.journalId,
      ledgerId: dto.ledgerId,
      lines: [
        {
          accountId: dto.fromAccountId,
          ...party,
          credit: dto.amount,
          debit: 0,
          ...described(words.out),
        },
        {
          accountId: dto.toAccountId,
          ...party,
          debit: dto.amount,
          credit: 0,
          ...described(words.in),
        },
      ],
    };

    return this.journalEntriesService.create(entryDto, organizationId, {
      actorUserId,
    });
  }

  /**
   * An accrual, a deferral or a provision at the end of a period: an entry a person writes, with the
   * same quota, budget and approval as any other. It used to be posted straight to the ledger with no
   * author, in the default ledger whichever one was asked for (C-02).
   */
  async createPeriodEndAdjustment(
    dto: CreatePeriodEndAdjustmentDto,
    organizationId: string,
    actorUserId: string,
  ): Promise<{ adjustment: JournalEntry }> {
    return this.dataSource.transaction(async (manager) => {
      const words = await this.narrative.describe(
        manager,
        organizationId,
        'ledger.adjustment.period_end',
        // The type by its catalogue key: «(devengo)» in Spanish books, «(accrual)» on an English
        // screen — never the enum value, which printed «(ACCRUAL)» in both.
        { type: composeKey('ledger.adjustment_type', dto.adjustmentType), description: dto.description },
      );
      const adjustment = await this.journalEntriesService.record(
        manager,
        { date: dto.date, ...described(words), journalId: dto.journalId, ledgerId: dto.ledgerId, lines: dto.lines },
        organizationId,
        { actorUserId, reversesNextPeriod: dto.reversesNextPeriod === true },
      );
      return { adjustment };
    });
  }

  /**
   * An external audit's correction to a year that has already been closed.
   *
   * ## Why this could never run
   *
   * Two independent defects, both fatal.
   *
   * `fiscal_years.end_date` is a `date` column, which the driver returns as a **string** whatever
   * the TypeScript type says. The service called `adjustmentDate.toISOString()` on it, so every
   * single invocation answered 500 with `"2025-12-31".toISOString is not a function`. The same
   * class of bug is documented as fixed in treasury and reconciliation; here it was still live.
   *
   * And the design contradicted itself. The method required a fiscal year that was *not* open, and
   * then posted through `prepare` → `resolvePostingPeriod`, which refused every closed period with
   * no exception for this entry type. Even without the TypeError, the adjustment would have been
   * rejected every time. Audit adjustments — central to a year-end close and to every external
   * audit — did not exist operationally, and nothing tested them.
   *
   * ## What it does now
   *
   * Dates are `YYYY-MM-DD` throughout, via the helper the rest of the product uses. The posting
   * says in its context that it may land in a closed period (`allowClosedPeriod`) — never in a locked
   * (archived) year, which is refused above.
   *
   * And an adjustment that touches profit and loss is followed by its own transfer to retained
   * earnings. Without it, a closed year would end with a result its closing entry does not account
   * for: the balance sheet would still balance, but retained earnings would disagree with the
   * income statement of the year it came from, which is the disagreement an auditor is there to
   * remove rather than create.
   */
  async createAuditAdjustment(
    dto: CreateAuditAdjustmentDto,
    organizationId: string,
    /** Null when the proposer's account has since been deleted; the entry is then unattributed. */
    actorUserId: string | null,
    /** The proposal it comes from, which its entry links back to. */
    source: DocumentRef,
    /**
     * Run on the caller's transaction instead of opening one.
     *
     * The approval that admits an adjustment and the posting that results from it belong to the
     * same transaction: if the posting fails, the approval must fail with it. Without this
     * parameter the caller had to open a second transaction from inside its own, which TypeORM
     * turns into a `SAVEPOINT` on a connection that is not in a transaction block — the exact
     * error the auto-approve path produced the first time anybody ran it.
     */
    outerManager?: EntityManager,
  ): Promise<JournalEntry> {
    const { fiscalYearId, ...entryData } = dto;

    const run = async (manager: EntityManager): Promise<JournalEntry> => {
      const fiscalYear = await manager.findOneBy(FiscalYear, {
        id: fiscalYearId,
        organizationId,
      });

      if (!fiscalYear) {
        throw new NotFoundError('journal_entries.fiscal_year_not_found');
      }
      if (fiscalYear.status === FiscalYearStatus.OPEN) {
        throw new BadRequestError(
          'journal_entries.audit_adjustments_can_only_applied_closed',
        );
      }
      if (fiscalYear.status === FiscalYearStatus.LOCKED) {
        throw new BadRequestError('journal_entries.fiscal_year_archived_cannot_changed');
      }

      // A `date` column arrives as a string. `toIsoDate` accepts either and validates what it is
      // given, which is why it exists.
      const adjustmentDate = toIsoDate(fiscalYear.endDate);

      await assertLinesPostable(manager, organizationId, entryData.lines, adjustmentDate);
      const entry = await this.journalEntriesService.createWithManager(
        manager,
        {
          ...entryData,
          date: adjustmentDate,
        },
        organizationId,
        {
          actorUserId,
          systemReason: 'audit-adjustment',
          source,
          entryType: JournalEntryType.AUDIT_ADJUSTMENT,
          affectsOpeningBalance: true,
          // The year is closed, which is the point of the adjustment; its approval is what allows it.
          allowClosedPeriod: true,
        },
      );

      await this.transferAdjustedResult(manager, organizationId, entry, fiscalYear.id, adjustmentDate, actorUserId);

      this.logger.log(
        `Ajuste de auditoría ${entry.entryNumber} contabilizado en el ejercicio cerrado ` +
          `${fiscalYearId} (cierre ${toIsoDate(fiscalYear.endDate)}) con fecha ${adjustmentDate}.`,
      );
      return entry;
    };

    return outerManager ? run(outerManager) : this.dataSource.transaction(run);
  }

  /**
   * Move an audit adjustment's own effect on profit and loss to retained earnings.
   *
   * Only the adjustment's effect: the year's closing entry is already posted and still stands, so
   * re-running the ordinary result transfer would close the whole year a second time. What is
   * outstanding is exactly what this entry just added to the result accounts, and that is what is
   * transferred — in one entry, dated the same day, in the closing journal, so the closed year's
   * books stay internally consistent.
   *
   * Returns without doing anything when the adjustment is purely a balance-sheet reclassification,
   * which needs no transfer.
   */
  private async transferAdjustedResult(
    manager: EntityManager,
    organizationId: string,
    entry: JournalEntry,
    fiscalYearId: string,
    date: string,
    actorUserId: string | null,
  ): Promise<void> {
    const accountIds = [...new Set(entry.lines.map((line) => line.accountId))];
    const resultAccounts = await manager.find(Account, {
      where: {
        id: In(accountIds),
        organizationId,
        type: In([AccountType.REVENUE, AccountType.EXPENSE]),
      },
      select: { id: true },
    });
    if (resultAccounts.length === 0) return;

    const isResult = new Set(resultAccounts.map((account) => account.id));
    let resultCents = 0;
    for (const line of entry.lines) {
      if (!isResult.has(line.accountId)) continue;
      resultCents += toCents(line.debit) - toCents(line.credit);
    }
    if (resultCents === 0) return;

    const settings = await organizationLedgerAccounts(manager, organizationId);
    if (!settings?.retainedEarningsId) {
      throw new BadRequestError(
        'accounting.retained_earnings_account_not_configured_organization',
      );
    }

    const closingJournal = await manager.findOneBy(Journal, { organizationId, code: SYSTEM_JOURNALS.closing.code });
    if (!closingJournal) {
      throw new BadRequestError('accounting.closing_journal_cierre_not_found_create');
    }

    const defaultLedger = await manager.findOneBy(Ledger, { organizationId, isDefault: true });
    if (!defaultLedger) {
      throw new BadRequestError(
        'accounting.no_default_ledger_has_configured_organization',
      );
    }

    const reference = entry.entryNumber ?? entry.id;
    const words = await this.narrative.describeAll(manager, organizationId, {
      closeLine: { key: 'ledger.adjustment.audit_close_line' },
      resultTransfer: {
        key: 'ledger.adjustment.audit_result_transfer',
        params: { entry: reference },
      },
      closeEntry: { key: 'ledger.adjustment.audit_close_entry', params: { entry: reference } },
    });

    // Each result line is closed by its opposite side, and retained earnings takes the net. In
    // cents, so the entry balances by construction rather than by two formulas agreeing.
    const lines: CreateJournalEntryLineDto[] = [];
    for (const line of entry.lines) {
      if (!isResult.has(line.accountId)) continue;
      const signed = roundAmount(line.debit - line.credit);
      if (toCents(signed) === 0) continue;
      const side = closingSideFor(signed);
      lines.push({
        accountId: line.accountId,
        debit: side.debit,
        credit: side.credit,
        ...described(words.closeLine),
        valuations: [{ ledgerId: defaultLedger.id, debit: side.debit, credit: side.credit }],
      });
    }

    const retained = closingSideFor(-roundAmount(resultCents / 100));
    lines.push({
      accountId: settings.retainedEarningsId,
      debit: retained.debit,
      credit: retained.credit,
      ...described(words.resultTransfer),
      valuations: [{ ledgerId: defaultLedger.id, debit: retained.debit, credit: retained.credit }],
    });

    await this.journalEntriesService.createWithManager(
      manager,
      {
        date,
        ...described(words.closeEntry),
        journalId: closingJournal.id,
        lines,
      },
      organizationId,
      {
        actorUserId,
        systemReason: 'audit-adjustment-result-transfer',
        // Part of the close of that year: reopening it undoes this transfer with the others, and
        // closing it again takes the adjusted result once and not twice (C-42).
        source: { type: 'FISCAL_YEAR', id: fiscalYearId },
        entryType: JournalEntryType.CLOSING_ENTRY,
        allowClosedPeriod: true,
        copiesLedger: true,
        // One transfer per adjustment, whatever happens to the transaction that posts it.
        idempotencyKey: `audit-adjustment-close:${entry.id}`,
      },
    );
  }
}
