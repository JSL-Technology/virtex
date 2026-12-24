import { Injectable, Logger } from '@nestjs/common';
import { EntityManager, In, IsNull } from 'typeorm';
import { Account, AccountType } from '../chart-of-accounts/entities/account.entity';
import {
  JournalEntry,
  JournalEntryStatus,
  JournalEntryType,
} from '../journal-entries/entities/journal-entry.entity';
import { JournalEntriesService } from '../journal-entries/journal-entries.service';
import { OrganizationSettings } from '../organizations/entities/organization-settings.entity';
import { Journal } from '../journal-entries/entities/journal.entity';
import { Ledger } from './entities/ledger.entity';
import {
  CreateJournalEntryDto,
  CreateJournalEntryLineDto,
} from '../journal-entries/dto/create-journal-entry.dto';
import { BadRequestError } from '../i18n/localized.exception';
import {
  AccountBalancesService,
  closingSideFor,
} from '../chart-of-accounts/account-balances.service';
import { roundAmount, toCents } from '../common/money';
import { toIsoDate, type IsoDate } from '../common/dates';
import { LedgerNarrativeService } from '../journal-entries/ledger-narrative.service';
import { I18nService } from '../i18n/i18n.service';
import { SYSTEM_JOURNALS } from '../contracts/ledger-posting/system-journals';
import { described, NarrativeInput, type NarrativeSpec } from '../contracts/ledger-posting/ledger-text';

/** What a transfer of result closes. */
export interface ClosedInterval {
  type: 'FISCAL_YEAR' | 'ACCOUNTING_PERIOD';
  id: string;
}

/**
 * The entry that closes profit and loss into retained earnings.
 *
 * ## Why this is a fiscal-year operation and not a monthly one
 *
 * It used to run on **every** period close. A month closed, its revenue and expense accounts were
 * zeroed against retained earnings, and the entry stayed in the journal — where every report reads
 * from. The income statement sums the movement of those same accounts over a date range, so the
 * closing debit cancelled the sale's credit and the statement for a closed month read
 * `revenue 0 · expenses 0 · result 0`. A year-to-date statement spanning a closed month read zero
 * for that month too. The balance sheet still balanced, which is what made it hard to notice: the
 * result had genuinely moved to equity, it had simply also erased the report that explains it.
 *
 * Transferring the result is an annual act. A monthly close locks the period; it does not settle
 * the year. `YearEndCloseService` calls this once, for the whole fiscal year, and
 * `PeriodClosingService` no longer posts anything at all.
 *
 * ## Reports still have to ignore it
 *
 * Even annually, the closing entry would flatten the closed year's own income statement. So
 * `AccountBalancesService` can exclude `CLOSING_ENTRY` entries, and the income statement and net
 * income both ask it to. The trial balance and the general ledger deliberately do not: they are
 * books of record and the closing entry belongs in them.
 *
 * ## One sign convention
 *
 * `closingSideFor` turns a signed balance into the debit and credit that return it to zero,
 * whatever its sign. That is the whole of the arithmetic, and it is why a contra-revenue account
 * with a debit balance and an expense account with a credit refund balance need no special case —
 * the two independent implementations this replaces got exactly that wrong, in opposite directions.
 */
@Injectable()
export class ResultTransferService {
  private readonly logger = new Logger(ResultTransferService.name);

  constructor(
    private readonly journalEntriesService: JournalEntriesService,
    private readonly balances: AccountBalancesService,
    /** Narratives in the tenant's books language; see `LedgerNarrativeService`. */
    private readonly narrative: LedgerNarrativeService = new LedgerNarrativeService(
      new I18nService(),
    ),
  ) {}

  /**
   * Post the entry that moves the interval's result to retained earnings.
   *
   * @returns the entry, or null when there is nothing to close.
   */
  /** The configuration `transfer` refuses to run without, as facts rather than as errors. */
  async prerequisites(
    manager: EntityManager,
    organizationId: string,
  ): Promise<{ retainedEarnings: boolean; closingJournal: boolean; defaultLedger: boolean }> {
    const [settings, closingJournal, defaultLedger] = await Promise.all([
      manager.findOneBy(OrganizationSettings, { organizationId }),
      manager.findOneBy(Journal, { organizationId, code: SYSTEM_JOURNALS.closing.code }),
      manager.findOneBy(Ledger, { organizationId, isDefault: true }),
    ]);
    return {
      retainedEarnings: !!settings?.defaultRetainedEarningsAccountId,
      closingJournal: !!closingJournal,
      defaultLedger: !!defaultLedger,
    };
  }

  /**
   * What `transfer` would post for the interval, without posting: the result (profit positive,
   * loss negative) and how many result accounts carry a balance. The same query as the transfer,
   * so the figure the annual-close screen shows is the figure the close will move.
   */
  async preview(
    manager: EntityManager,
    organizationId: string,
    range: { from: Date | string; to: Date | string },
  ): Promise<{ result: number; accounts: number } | null> {
    const defaultLedger = await manager.findOneBy(Ledger, { organizationId, isDefault: true });
    if (!defaultLedger) return null;
    const resultAccounts = await manager.find(Account, {
      where: { organizationId, type: In([AccountType.REVENUE, AccountType.EXPENSE]) },
      select: { id: true },
    });
    if (resultAccounts.length === 0) return { result: 0, accounts: 0 };
    const movements = await this.balances.movements(
      {
        organizationId,
        ledgerId: defaultLedger.id,
        accountIds: resultAccounts.map((a) => a.id),
        from: range.from,
        to: range.to,
      },
      manager,
    );
    let cents = 0;
    let accounts = 0;
    for (const movement of movements) {
      const signed = toCents(roundAmount(movement.debit - movement.credit));
      if (signed === 0) continue;
      cents += signed;
      accounts += 1;
    }
    // Revenue is credit (negative) and expense debit: a profit is a negative sum.
    return { result: roundAmount(-cents / 100), accounts };
  }

  async transfer(
    manager: EntityManager,
    organizationId: string,
    /**
     * The interval, and how it is named in the entry's narrative.
     *
     * `label` is a translation key plus its parameters rather than a finished sentence: the caller
     * used to hand in `año fiscal 2026-01-01 – 2026-12-31`, which put Spanish into the ledger of
     * every tenant whatever language its books are kept in.
     */
    range: {
      from: Date | string;
      to: Date | string;
      label: { key: string; params?: Record<string, NarrativeInput> };
    },
    actorUserId: string | null,
    /** What is being closed: how reopening finds this entry again (`undo`). */
    source: ClosedInterval,
  ): Promise<JournalEntry | null> {
    const settings = await manager.findOneBy(OrganizationSettings, { organizationId });
    if (!settings?.defaultRetainedEarningsAccountId) {
      throw new BadRequestError(
        'accounting.retained_earnings_account_not_configured_organization',
      );
    }

    const closingJournal = await manager.findOneBy(Journal, {
      organizationId,
      code: SYSTEM_JOURNALS.closing.code,
    });
    if (!closingJournal) {
      throw new BadRequestError('accounting.closing_journal_cierre_not_found_create');
    }

    const defaultLedger = await manager.findOneBy(Ledger, {
      organizationId,
      isDefault: true,
    });
    if (!defaultLedger) {
      throw new BadRequestError(
        'accounting.no_default_ledger_has_configured_organization',
      );
    }

    const resultAccounts = await manager.find(Account, {
      where: {
        organizationId,
        type: In([AccountType.REVENUE, AccountType.EXPENSE]),
      },
      select: { id: true },
    });
    if (resultAccounts.length === 0) return null;

    // Everything the result accounts moved in the interval, closing entries and their reversals
    // included: what is transferred is what is left, so the accounts end at zero whatever happened
    // before. Leaving the closing entries out and counting their reversals in — which is what this
    // did — closed a reopened year for twice its result (C-42).
    // Split by the dimension combination each balance was posted under, so the close returns the
    // profit and loss to zero BY COMBINATION and not only in total. A tenant with no dimensions
    // gets one row per account, exactly as before: there is no branch (FIN-AC-01).
    const movements = await this.balances.movementsByDimension(
      {
        organizationId,
        ledgerId: defaultLedger.id,
        accountIds: resultAccounts.map((a) => a.id),
        from: range.from,
        to: range.to,
      },
      manager,
    );

    const period = await this.narrative.describe(
      manager,
      organizationId,
      range.label.key,
      range.label.params ?? {},
    );
    const words = await this.narrative.describeAll(manager, organizationId, {
      closingLine: { key: 'ledger.result_transfer.closing_line', params: { period } },
      retained: { key: 'ledger.result_transfer.retained', params: { period } },
      header: { key: 'ledger.result_transfer.entry', params: { period } },
    });

    const lines: CreateJournalEntryLineDto[] = [];
    /** The net result of each dimension combination, in cents, in the order first seen. */
    const resultByDimension = new Map<string, { dimensions: Record<string, string> | null; cents: number }>();
    let resultCents = 0;

    for (const movement of movements) {
      const signedBalance = roundAmount(movement.debit - movement.credit);
      if (toCents(signedBalance) === 0) continue;

      const { debit, credit } = closingSideFor(signedBalance);
      lines.push({
        accountId: movement.accountId,
        debit,
        credit,
        ...described(words.closingLine),
        // The tags of the balance being closed. They came out of the ledger, so the posting path
        // carries them as they are (`copiesLedger`): a dimension value retired during the year
        // must not stop the close, and a mandatory rule on the account is satisfied by
        // construction rather than needing an exception carved into the validation.
        ...(movement.dimensions ? { dimensions: movement.dimensions } : {}),
        valuations: [{ ledgerId: defaultLedger.id, debit, credit }],
      });
      resultCents += toCents(signedBalance);

      const key = JSON.stringify(movement.dimensions ?? null);
      const slot = resultByDimension.get(key) ?? { dimensions: movement.dimensions, cents: 0 };
      slot.cents += toCents(signedBalance);
      resultByDimension.set(key, slot);
    }

    if (lines.length === 0) {
      this.logger.log(`${period}: sin resultados que cerrar.`);
      return null;
    }

    // Retained earnings takes the opposite side, ONE LINE PER COMBINATION. Revenue is negative and
    // expense positive, so a profit is a negative sum, and `closingSideFor` on the negated figure
    // is that side. Per combination rather than once in total, because that is what makes the
    // result accounts of each cost centre net to zero — the point of closing by dimension at all —
    // and it attributes the year's result to the centre that produced it. Computed in cents, so
    // the entry balances by construction and the per-combination lines add up to the total without
    // a rounding reconciliation.
    for (const slot of resultByDimension.values()) {
      if (slot.cents === 0) continue;
      const retained = closingSideFor(-roundAmount(slot.cents / 100));
      lines.push({
        accountId: settings.defaultRetainedEarningsAccountId,
        debit: retained.debit,
        credit: retained.credit,
        ...described(words.retained),
        ...(slot.dimensions ? { dimensions: slot.dimensions } : {}),
        valuations: [
          { ledgerId: defaultLedger.id, debit: retained.debit, credit: retained.credit },
        ],
      });
    }

    const closingDate: IsoDate = toIsoDate(range.to);
    const entry = await this.journalEntriesService.createWithManager(
      manager,
      {
        date: closingDate,
        ...described(words.header),
        lines,
        journalId: closingJournal.id,
      } satisfies CreateJournalEntryDto,
      organizationId,
      // Copied from the balances being closed: their tags travel as they are, and an account that was
      // deactivated during the year is still closed.
      { actorUserId, systemReason: 'result-transfer', source, entryType: JournalEntryType.CLOSING_ENTRY, copiesLedger: true },
    );

    this.logger.log(
      `Cierre de ${period}: ${lines.length - 1} cuentas de resultado, resultado neto ${roundAmount(-resultCents / 100)}, asiento ${entry.entryNumber}.`,
    );
    return entry;
  }
  /**
   * Reverse every transfer posted for the year (or month) being reopened: its own, and the ones that
   * carried an audit adjustment's effect to retained earnings.
   *
   * Found by what they close, not by «a closing entry dated in it»: an entry of that type written
   * through the API would have been reversed along with them (C-01).
   */
  async undo(
    manager: EntityManager,
    organizationId: string,
    source: ClosedInterval,
    options: { reversalDate: string; reason: NarrativeSpec },
    context: { actorUserId: string; systemReason: string },
  ): Promise<JournalEntry[]> {
    const standing = await manager.find(JournalEntry, {
      where: {
        organizationId,
        sourceType: source.type,
        sourceId: source.id,
        entryType: JournalEntryType.CLOSING_ENTRY,
        status: JournalEntryStatus.POSTED,
        isReversed: false,
        reversesEntryId: IsNull(),
      },
      order: { postedAt: 'DESC' },
    });
    const reversals: JournalEntry[] = [];
    for (const entry of standing) {
      const reversal = await this.journalEntriesService.createSystemReversal(
        entry.id,
        organizationId,
        options,
        manager,
        context,
      );
      this.logger.log(`Asiento de cierre ${entry.entryNumber} revertido por ${reversal.entryNumber}.`);
      reversals.push(reversal);
    }
    return reversals;
  }
}
