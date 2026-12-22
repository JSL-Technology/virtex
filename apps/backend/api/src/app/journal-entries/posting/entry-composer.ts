import { EntityManager, In } from 'typeorm';
import { AccountPeriodLock } from '../../accounting/entities/account-period-lock.entity';
import { Ledger } from '../../accounting/entities/ledger.entity';
import { checkPostingPeriod, resolvePostingPeriod } from '../../accounting/period-status';
import { Account } from '../../chart-of-accounts/entities/account.entity';
import { toIsoDate } from '../../common/dates';
import { convert, roundAmount, toCents } from '../../common/money';
import { BudgetControlRegistry, budgetLimitsPosting } from '../../contracts/budget-control/budget-control.contract';
import type { ExchangeRates, ResolvedRate } from '../../contracts/exchange-rates/exchange-rates.contract';
import type { LedgerText, NarrativeRef } from '../../contracts/ledger-posting/ledger-text';
import { DimensionRule } from '../../dimensions/entities/dimension-rule.entity';
import { normaliseDimensionTags } from '../../dimensions/dimension-tags';
import { BadRequestError, ConflictError, UnprocessableEntityError } from '../../i18n/localized.exception';
import { organizationLedgerAccounts } from '../../organizations/contracts/ledger-accounts.contract';
import { ModuleSlug, type PostingContext } from '../accounting-posting.port';
import type { CreateJournalEntryDto, CreateJournalEntryLineDto } from '../dto/create-journal-entry.dto';
import { Journal } from '../entities/journal.entity';
import { JournalEntry, JournalEntryStatus, JournalEntryType } from '../entities/journal-entry.entity';
import { JournalEntryLine } from '../entities/journal-entry-line.entity';
import { JournalEntryLineValuation } from '../entities/journal-entry-line-valuation.entity';
import type { LedgerNarrativeService } from '../ledger-narrative.service';
import { accountLabel, assertAcceptsManualEntries, assertControlAccounts, assertPostable } from './account-rules';
import { LineCurrencyChecker, readAmount, readRate } from './line-currency';
import { assertValuationsBalance, buildValuations, mappingRulesBySource } from './valuations';

export interface ComposeOptions {
  /**
   * A person wrote it — by hand, in a file, in a template — rather than a document producing it. The
   * controls on what a person may post by hand apply only then: which journals and accounts take a
   * manual entry, and the budget. A document was controlled when the document was.
   */
  authored: boolean;
}

export interface ComposedEntry {
  entry: JournalEntry;
  totalDebit: number;
}

/** Kinds that restate or carry balances rather than spend: never held to a budget. */
const OUTSIDE_THE_BUDGET: ReadonlySet<JournalEntryType> = new Set([
  JournalEntryType.OPENING_BALANCE,
  JournalEntryType.CLOSING_ENTRY,
  JournalEntryType.AUDIT_ADJUSTMENT,
]);

/**
 * Turns a proposed entry into rows, or refuses it: the one place an entry is validated, whoever sends
 * it. It decides nothing about approval, numbering or posting — `JournalEntriesService` does, with
 * what this returns.
 *
 * Built by the service rather than injected: it holds no state of its own, and the suites that
 * construct the service with their own rates and budget get a composer with those.
 */
export class EntryComposer {
  private readonly lineCurrency: LineCurrencyChecker;

  constructor(
    private readonly rates: ExchangeRates,
    private readonly narrative: LedgerNarrativeService,
    private readonly budgetControl?: BudgetControlRegistry,
  ) {
    this.lineCurrency = new LineCurrencyChecker(rates);
  }

  /**
   * Validate a proposed entry completely and write it as a draft.
   *
   * Everything that can reject the entry happens here, before a row exists: the amounts are real
   * numbers, the entry balances exactly, the period is open for the posting module, every account
   * exists in this tenant and accepts postings, required dimensions are present, and a foreign
   * currency entry carries a usable rate.
   */
  async compose(
    manager: EntityManager,
    createDto: CreateJournalEntryDto,
    organizationId: string,
    context: PostingContext,
    options: ComposeOptions,
  ): Promise<ComposedEntry> {
    const { lines, date, journalId, currencyCode, exchangeRate, ledgerId: requestedLedgerId, narrative, description } =
      createDto;
    const entryDate = new Date(`${String(date).slice(0, 10)}T00:00:00.000Z`);
    if (Number.isNaN(entryDate.getTime())) {
      throw new BadRequestError(
        'validation.create_journal_entry.date_must_valid_iso_8601_format',
      );
    }

    if (!lines || lines.length < 2) {
      throw new BadRequestError(
        'journal_entries.journal_entry_must_have_least_two',
      );
    }

    const defaultLedger = await manager.findOneBy(Ledger, {
      organizationId,
      isDefault: true,
    });
    if (!defaultLedger) {
      throw new BadRequestError(
        'journal_entries.no_default_ledger_has_configured_organization',
      );
    }

    const settings = await organizationLedgerAccounts(manager, organizationId);
    if (!settings) throw new BadRequestError('shared.organization_settings_not_found');

    // The book this entry is posted to. The default ledger unless the caller named another one of
    // THIS tenant's ledgers. A secondary ledger is only accepted in the tenant's base currency:
    // every amount below is converted to that currency, and a book kept in another one needs the
    // conversion the mapping rules perform, which a manual entry does not go through.
    let postingLedger = defaultLedger;
    if (requestedLedgerId && requestedLedgerId !== defaultLedger.id) {
      const requested = await manager.findOneBy(Ledger, { id: requestedLedgerId, organizationId });
      if (!requested) {
        throw new BadRequestError('journal_entries.specified_ledger_does_not_exist_organization');
      }
      const baseForLedger = settings.baseCurrency;
      if (requested.currency && baseForLedger && requested.currency !== baseForLedger) {
        throw new BadRequestError('journal_entries.secondary_ledger_currency_differs', {
          ledger: requested.name,
          currency: requested.currency,
          base: baseForLedger,
        });
      }
      postingLedger = requested;
    }

    const journal = await manager.findOneBy(Journal, { id: journalId, organizationId });
    if (!journal) {
      throw new BadRequestError('journal_entries.specified_journal_does_not_exist_organization');
    }

    // ── Amounts ───────────────────────────────────────────────────────────────
    //
    // Read every figure through `requireFiniteAmount` first. The old code summed the raw DTO
    // values and compared with a 0.01 tolerance, so a total of NaN — which a `numeric` column read
    // as a string and concatenated produces — compared false against the threshold and sailed
    // through as balanced.
    let totalDebitCents = 0;
    let totalCreditCents = 0;
    const normalizedLines = lines.map((line, index) => {
      const debit = readAmount(line.debit, `lines[${index}].debit`);
      const credit = readAmount(line.credit, `lines[${index}].credit`);

      if (debit < 0 || credit < 0) {
        throw new BadRequestError(
          'validation.create_journal_entry.debit_cannot_negative',
        );
      }
      if (debit > 0 && credit > 0) {
        throw new BadRequestError('journal_entries.line_line_carries_both_debit_credit', {
          line: index + 1,
        });
      }
      if (debit === 0 && credit === 0) {
        throw new BadRequestError('journal_entries.line_line_has_no_amount', {
          line: index + 1,
        });
      }

      // The date the amount ORIGINATED, when it is not the entry's own (FIN-AC-04): the restatement
      // for inflation restates each amount from then — a depreciation charge from the asset's
      // acquisition, an opening balance from when it was incurred. Never after the entry: an amount
      // cannot originate after it is booked.
      const originDate = line.originDate ? String(line.originDate).slice(0, 10) : undefined;
      if (originDate && (originDate > toIsoDate(entryDate) || originDate < '1900-01-01')) {
        throw new UnprocessableEntityError('journal_entries.origin_date_after_entry', {
          line: index + 1,
          origin: originDate,
          date: toIsoDate(entryDate),
        });
      }

      totalDebitCents += toCents(debit);
      totalCreditCents += toCents(credit);
      return { ...line, debit, credit, originDate };
    });

    // Exact. Not "within a cent": a ledger that tolerates a cent per entry is a ledger that does
    // not balance, and nothing downstream was ever going to find the difference again.
    if (totalDebitCents !== totalCreditCents) {
      throw new BadRequestError(
        'journal_entries.journal_entry_does_not_balance',
      );
    }

    // ── Period ────────────────────────────────────────────────────────────────
    //
    // Only a posting that says so in its context lands in a closed period: an audit adjustment and
    // the transfer that completes it. It is not read off the entry's type, which a reversal inherits.
    const period = await resolvePostingPeriod(manager, organizationId, entryDate, context.module ?? ModuleSlug.GL, {
      allowClosedPeriod: context.allowClosedPeriod === true,
      openNextYear: context.allowClosedPeriod !== true,
    });

    // ── Accounts ──────────────────────────────────────────────────────────────
    //
    // No pessimistic lock. It used to take `SELECT … FOR UPDATE` on every account in the entry,
    // which serialised every posting that touched the cash account against every other, and
    // protected nothing: the balance it was guarding was written asynchronously by a worker long
    // after the lock was released. Balances are now derived from these rows, so the row insert is
    // the only thing that needs to be atomic, and it already is.
    const accountIds = [...new Set(normalizedLines.map((line) => line.accountId))];
    const accounts = await manager.find(Account, {
      where: { id: In(accountIds), organizationId },
    });
    if (accounts.length !== accountIds.length) {
      throw new BadRequestError(
        'journal_entries.one_more_accounts_not_found_inactive',
      );
    }
    const accountMap = new Map(accounts.map((account) => [account.id, account]));

    // One rule for every door — the form, a correction, an import, a document (C-04). What the ledger
    // copies from itself is not a new fact: an invoice whose account was closed since can still be
    // voided, and a year with a balance on a blocked account can still be closed.
    if (!context.copiesLedger) {
      for (const account of accounts) assertPostable(account, toIsoDate(entryDate));
      await assertControlAccounts(manager, organizationId, normalizedLines, accountMap, settings.control, { byHand: options.authored });
    }
    if (options.authored) assertAcceptsManualEntries(journal);

    await this.assertNoAccountLocks(manager, organizationId, period, accountIds);

    // Dimension tags name an active dimension and one of its active values. Tags copied from the
    // ledger are carried as they are (`PostingContext.copiesLedger`, where the rule is written).
    if (!context.copiesLedger) {
      const tags = await normaliseDimensionTags(manager, organizationId, normalizedLines);
      normalizedLines.forEach((line, index) => {
        line.dimensions = tags[index];
      });
      await this.validateDimensionRules(manager, normalizedLines, accountMap);
    }

    if (options.authored) {
      await this.enforceBudget(manager, organizationId, toIsoDate(entryDate), normalizedLines, accountMap, context);
    }

    // ── Currency ──────────────────────────────────────────────────────────────
    //
    // The rate is resolved by the server from `exchange_rates`, not taken from the request. It
    // used to be read straight off the DTO with `rate > 0` as the only check, so anyone who could
    // post an entry could also choose the rate it was booked at and manufacture an exchange gain
    // or loss at will — and in every jurisdiction that publishes an obligatory rate (DGII, DOF,
    // TRM, BNA) that is also a filing defect. A caller-supplied rate is now only accepted inside a
    // tolerance band around the resolved one, and what it was resolved from is recorded.
    const baseCurrency = settings.baseCurrency;
    const isForeignCurrency = Boolean(currencyCode && currencyCode !== baseCurrency);
    let rate = 1;
    let resolvedRate: ResolvedRate | null = null;
    if (isForeignCurrency) {
      resolvedRate = await this.rates.resolveForPosting(
        manager,
        organizationId,
        currencyCode as string,
        baseCurrency,
        toIsoDate(entryDate),
        exchangeRate === undefined || exchangeRate === null ? null : readRate(exchangeRate),
      );
      rate = resolvedRate.rate;
    }

    const entry = manager.create(JournalEntry, {
      description,
      // The message the system wrote the narrative from, beside the narrative the books record.
      descriptionKey: narrative?.key ?? null,
      descriptionParams: narrative?.params ?? null,
      date: entryDate,
      organizationId,
      journalId,
      // Always stated. A base-currency entry used to be stored with `currency_code` NULL — every
      // receipt, payment and payroll posting — and the list then rendered it in USD, the client's
      // formatting default, in a DOP company (QA A-12). The entry's currency is a fact of the
      // entry; it should never have to be inferred at display time.
      currencyCode: (currencyCode ?? baseCurrency).toUpperCase(),
      exchangeRate: isForeignCurrency ? rate : undefined,
      exchangeRateType: resolvedRate?.rateType ?? null,
      exchangeRateSource: resolvedRate?.source ?? null,
      exchangeRateMethod: resolvedRate?.method ?? null,
      exchangeRateQuotedOn: resolvedRate?.quotedOn ?? null,
      idempotencyKey: context.idempotencyKey ?? null,
      // Recorded on the entry, not only on the audit row: a report that has to classify by what
      // produced a posting — the cash flow statement's exchange-rate line, above all — can only
      // read the ledger.
      systemReason: context.systemReason ?? null,
      // The type is the server's to say (C-01): the context names it, and without one an entry the
      // system posted is SYSTEM_GENERATED and one a person posted is MANUAL.
      entryType: context.entryType ?? (context.systemReason ? JournalEntryType.SYSTEM_GENERATED : JournalEntryType.MANUAL),
      affectsOpeningBalance: context.affectsOpeningBalance === true,
      reversesNextPeriod: context.reversesNextPeriod === true,
      // The document it accounts for (C-14), and who wrote it, apart from who posts it.
      sourceType: context.source?.type ?? null,
      sourceId: context.source?.id ?? null,
      createdByUserId: context.authorUserId ?? context.actorUserId ?? null,
      ledgerId: postingLedger.id,
      status: JournalEntryStatus.DRAFT,
      entryNumber: null,
      postedByUserId: null,
      postedAt: null,
      lines: [],
    });
    const savedEntry = await manager.save(entry);

    const mappingRules = await mappingRulesBySource(manager, organizationId);

    const finalLines: JournalEntryLine[] = [];
    const lineRateChecks = new Map<string, Promise<ResolvedRate>>();
    let convertedDebitCents = 0;
    let convertedCreditCents = 0;

    for (const lineDto of normalizedLines) {
      const line = manager.create(JournalEntryLine, {
        lineNumber: finalLines.length + 1,
        accountId: lineDto.accountId,
        customerId: lineDto.customerId ?? null,
        supplierId: lineDto.supplierId ?? null,
        description: lineDto.description,
        descriptionKey: lineDto.narrative?.key ?? null,
        descriptionParams: lineDto.narrative?.params ?? null,
        dimensions: lineDto.dimensions,
        journalEntry: savedEntry,
        debit: lineDto.debit,
        credit: lineDto.credit,
        originDate: lineDto.originDate ?? null,
        valuations: [],
      });
      if (context.reconciledAccountIds?.includes(lineDto.accountId)) {
        line.isReconciled = true;
        line.reconciledAt = new Date();
      }

      if (isForeignCurrency) {
        // The document amount is kept as entered; the ledger amount is the conversion, rounded to
        // the minor unit here rather than left as an unrounded product for the column to truncate.
        line.foreignCurrencyDebit = lineDto.debit;
        line.foreignCurrencyCredit = lineDto.credit;
        line.debit = convert(lineDto.debit, rate);
        line.credit = convert(lineDto.credit, rate);
        line.exchangeRate = rate;
        line.currencyCode = currencyCode;
      } else if (lineDto.currencyCode) {
        // A line that states its own currency. `debit`/`credit` are already the ledger amounts —
        // the caller converted them, because only it knows at which of several rates — and these
        // record what the document said.
        //
        // An entry-level currency converts every line at ONE rate, which cannot describe a
        // transfer out of a dollar account into a peso one: its two sides are in different
        // currencies by construction. Those entries used to store no document amount at all, so
        // `foreignCurrencyBalancesAsOf` — what the period-end revaluation restates — never saw a
        // single bank transfer.
        //
        // Those document amounts and the rate are checked, never stored as sent (audit 2026-11-07,
        // FIN-JE-01; pattern SP-04): `{debit: 100, foreignCurrencyDebit: 1, exchangeRate: 999}` was
        // accepted, and the revaluation then restated a dollar balance that never existed.
        const checked = await this.lineCurrency.check(manager, organizationId, baseCurrency, toIsoDate(entryDate), lineDto, {
          system: !(options.authored && context.actorUserId),
          rateCache: lineRateChecks,
        });
        line.currencyCode = checked.currencyCode;
        line.foreignCurrencyDebit = checked.foreignDebit;
        line.foreignCurrencyCredit = checked.foreignCredit;
        line.exchangeRate = checked.rate ?? undefined;
      }

      // An account with a currency takes lines in that currency only (FIN-AC-03): a peso bank
      // account's ledger account does not take a dollar entry, nor a dollar one a peso entry. The
      // audit posted dollars onto a peso account and nothing objected.
      const account = accountMap.get(lineDto.accountId);
      const lineCurrency = (line.currencyCode ?? baseCurrency).toUpperCase();
      if (account?.currency && account.currency.toUpperCase() !== lineCurrency) {
        throw new BadRequestError('journal_entries.line_currency_differs_from_account', {
          code: account.code,
          account: accountLabel(account),
          accountCurrency: account.currency.toUpperCase(),
          lineCurrency,
        });
      }

      convertedDebitCents += toCents(line.debit);
      convertedCreditCents += toCents(line.credit);

      line.valuations = buildValuations(
        manager,
        lineDto,
        line,
        postingLedger.id,
        mappingRules,
      );
      finalLines.push(line);
    }

    // Rounding each line independently can leave the converted entry a cent out even though the
    // document currency balanced exactly. That difference is real and has to be booked, not
    // ignored: absorbing it silently is how a multicurrency ledger drifts.
    if (convertedDebitCents !== convertedCreditCents) {
      const roundingAccountId = settings.exchangeDifferenceId;
      if (!roundingAccountId) {
        throw new BadRequestError(
          'journal_entries.currency_conversion_left_rounding_difference_no',
        );
      }
      const differenceCents = convertedDebitCents - convertedCreditCents;
      const amount = roundAmount(Math.abs(differenceCents) / 100);
      const roundingLine = manager.create(JournalEntryLine, {
        lineNumber: finalLines.length + 1,
        accountId: roundingAccountId,
        ...narratedLine(await this.narrative.describe(
          manager,
          organizationId,
          'ledger.rounding_difference',
        )),
        journalEntry: savedEntry,
        debit: differenceCents < 0 ? amount : 0,
        credit: differenceCents > 0 ? amount : 0,
        valuations: [],
      });
      roundingLine.valuations = [
        manager.create(JournalEntryLineValuation, {
          ledgerId: postingLedger.id,
          debit: roundingLine.debit,
          credit: roundingLine.credit,
        }),
      ];
      finalLines.push(roundingLine);
    }

    // ── The invariant, on the rows the balances are actually read from ────────
    //
    // Both checks above sum `line.debit`/`line.credit`. Every balance in the product is a SUM over
    // `journal_entry_line_valuations` — so those two checks were validating a column nothing reads
    // and leaving the one everything reads unvalidated. An entry whose lines balanced and whose
    // valuations did not was storable, and the general ledger went permanently out of balance with
    // only `BalanceSheetReport.isBalanced` to say so, and nothing to say where.
    //
    // Checked per ledger, because a multi-GAAP entry has to balance in every book it touches, not
    // just in aggregate.
    assertValuationsBalance(finalLines, postingLedger.id);

    savedEntry.lines = await manager.save(finalLines);
    return { entry: savedEntry, totalDebit: roundAmount(totalDebitCents / 100) };
  }

  /**
   * What was checked when a person proposed the entry, checked again when it is approved, days later:
   * its accounts still take entries, none is locked for the month, and the budget still has room.
   */
  async recheck(manager: EntityManager, entry: JournalEntry, organizationId: string): Promise<void> {
    const date = toIsoDate(entry.date);
    const accountIds = [...new Set(entry.lines.map((line) => line.accountId))];
    const accounts = await manager.find(Account, { where: { id: In(accountIds), organizationId } });
    for (const account of accounts) assertPostable(account, date);
    const period = await checkPostingPeriod(manager, organizationId, date, ModuleSlug.GL);
    if (period) await this.assertNoAccountLocks(manager, organizationId, period, accountIds);
    await this.enforceBudget(
      manager,
      organizationId,
      date,
      entry.lines.map((line) => ({ accountId: line.accountId, debit: Number(line.debit), credit: Number(line.credit), dimensions: line.dimensions })),
      new Map(accounts.map((account) => [account.id, account])),
      { actorUserId: entry.createdByUserId, entryType: entry.entryType },
    );
  }

  /**
   * No account of the entry is locked for its period.
   *
   * Inside the transaction, on the accounts the entry actually resolved to. This was enforced only by
   * `PeriodLockGuard`, which reads `body.lines[].accountId`: every internal posting path — an invoice,
   * a supplier bill, a collection, depreciation, the close — bypassed it, because none arrives through
   * an HTTP body with lines. An accountant who locked the cash account for March to stop it moving
   * during a reconciliation could still have it moved by every automatic posting in the product.
   */
  private async assertNoAccountLocks(
    manager: EntityManager,
    organizationId: string,
    period: { id: string; name: string },
    accountIds: readonly string[],
  ): Promise<void> {
    const locked = await manager
      .createQueryBuilder(AccountPeriodLock, 'lock')
      .innerJoinAndSelect('lock.account', 'account')
      .where('lock.organizationId = :organizationId', { organizationId })
      .andWhere('lock.periodId = :periodId', { periodId: period.id })
      .andWhere('lock.accountId IN (:...accountIds)', { accountIds: [...accountIds] })
      .andWhere('lock.isLocked = true')
      .getOne();

    if (locked) {
      throw new ConflictError('accounting.account_code_locked_transactions_period_name', {
        code: locked.account?.code ?? locked.accountId,
        name: period.name,
      });
    }
  }

  /**
   * Refuse a manual entry that would push a budgeted account past its line.
   *
   * ## Why the journal needs this and not only accounts payable
   *
   * `BudgetControlService.checkBudget` had exactly one caller: submitting a supplier bill for
   * approval. So the control stopped an expense that arrived as a supplier invoice and waved
   * through the identical expense typed straight into the journal — which is one screen away, and
   * is precisely what someone does when the first route refuses them. A control that any user can
   * step around is not a control; it is a speed bump for the honest.
   *
   * ## What it deliberately does not stop
   *
   * Only entries a person composed (`ComposeOptions.authored`), by whichever door: by hand, from a
   * file, from a recurring template. A reversal *releases* budget rather than consuming it; a
   * closing entry, an opening balance and every system posting — depreciation, revaluation, the
   * result transfer, an intercompany leg — are consequences of transactions already approved, and
   * blocking one leaves the books half-written with no way forward. The budget is a control on
   * commitment, not on bookkeeping.
   */
  private async enforceBudget(
    manager: EntityManager,
    organizationId: string,
    entryDate: string,
    lines: { accountId: string; debit: number; credit: number; dimensions?: Record<string, string> }[],
    accountMap: Map<string, Account>,
    context: PostingContext,
  ): Promise<void> {
    if (!this.budgetControl) return;
    if (context.entryType && OUTSIDE_THE_BUDGET.has(context.entryType)) return;

    for (const line of lines) {
      const account = accountMap.get(line.accountId);
      if (!account) continue;
      // A budget on revenue, a liability or equity is a target, not a limit (FINB-20): it used to
      // consume «in the account's natural sense», so selling more than budgeted refused the sale.
      if (!budgetLimitsPosting(account.type)) continue;

      // Spending is a debit to an expense or an asset; a credit to one gives budget back, and only
      // the consuming direction is checked.
      const consumed = line.debit - line.credit;
      if (consumed <= 0) continue;

      // Refused, let through with a warning, or only measured — the company's budget control
      // decides, the same way for the journal and for a supplier bill.
      await this.budgetControl.enforce(
        manager,
        organizationId,
        { accountId: line.accountId, amount: consumed, date: entryDate, dimensions: line.dimensions },
        { refusalKey: 'journal_entries.entry_exceeds_budget_detail', source: 'journal', actorUserId: context.actorUserId ?? null },
      );
    }
  }

  private async validateDimensionRules(
    manager: EntityManager,
    lines: CreateJournalEntryLineDto[],
    accountMap: Map<string, Account>,
  ): Promise<void> {
    const accountIds = [...new Set(lines.map((line) => line.accountId))];
    if (accountIds.length === 0) return;

    const rules = await manager.find(DimensionRule, {
      where: { accountId: In(accountIds), isRequired: true },
      relations: ['dimension'],
    });
    if (rules.length === 0) return;

    const byAccount = new Map<string, DimensionRule[]>();
    for (const rule of rules) {
      const bucket = byAccount.get(rule.accountId);
      if (bucket) bucket.push(rule);
      else byAccount.set(rule.accountId, [rule]);
    }

    for (const line of lines) {
      for (const rule of byAccount.get(line.accountId) ?? []) {
        const dimensionKey = rule.dimension.name;
        if (!line.dimensions?.[dimensionKey]) {
          const account = accountMap.get(line.accountId);
          throw new BadRequestError(
            'journal_entries.account_code_p2_requires_mandatory_dimension',
            {
              code: account?.code,
              p2: account ? accountLabel(account) : undefined,
              dimensionKey,
            },
          );
        }
      }
    }
  }
}

/** A line entity's description and the narrative it was written from. */
function narratedLine(text: LedgerText): { description: string; descriptionKey: string; descriptionParams: NarrativeRef['params'] } {
  return { description: text.text, descriptionKey: text.ref.key, descriptionParams: text.ref.params };
}
