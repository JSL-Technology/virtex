import { Injectable, Logger, Optional } from '@nestjs/common';
import { Between, EntityManager, FindOptionsOrder, FindOptionsWhere, ILike, In, LessThanOrEqual, MoreThanOrEqual, QueryRunner, Repository } from 'typeorm';
import {
  JournalEntry,
  JournalEntryStatus,
} from './entities/journal-entry.entity';
import { JournalEntryLine } from './entities/journal-entry-line.entity';
import { JournalEntryType } from './entities/journal-entry.entity';
import {
  CreateJournalEntryDto,
  CreateJournalEntryLineDto,
} from './dto/create-journal-entry.dto';
import { Account, AccountType } from '../chart-of-accounts/entities/account.entity';
import {
  UpdateJournalEntryDto,
  ReverseJournalEntryDto,
} from './dto/journal-entry-actions.dto';
import { StorageService } from '../storage/storage.service';
import { StorageReclaimer } from '../storage/storage-reclaimer.service';
import { JournalEntryAttachment } from './entities/journal-entry-attachment.entity';
import { ModuleSlug } from './accounting-posting.port';
import { resolvePostingPeriod } from '../accounting/period-status';
import { toIsoDate } from '../common/dates';
import { Page, resolvePaging, toPage } from '../common/pagination';
import { AccountPeriodLock } from '../accounting/entities/account-period-lock.entity';
import { Ledger } from '../accounting/entities/ledger.entity';
import { WorkflowsService } from '../workflows/workflows.service';
import { DocumentTypeForApproval } from '../workflows/entities/approval-policy.entity';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Readable } from 'stream';
import { DimensionRule } from '../dimensions/entities/dimension-rule.entity';
import { normaliseDimensionTags } from '../dimensions/dimension-tags';
import { findOrganizationBaseCurrency, organizationBaseCurrency } from '../organizations/contracts/base-currency.contract';
import { determineAccounts } from '../chart-of-accounts/services/account-determination.service';
import { AccountRole } from '../contracts/accounting/account-role.contract';
import { updateInPlace } from '../shared/database/update-in-place';
import { defaultLedgerOf, journalsOf, mappingRulesOf } from './books-of-company';
import { JournalEntryLineValuation } from './entities/journal-entry-line-valuation.entity';
import { LedgerMappingRule } from '../accounting/entities/ledger-mapping-rule.entity';
import { SaasService } from '../saas/saas.service';
import { SaasResource } from '../saas/enums/saas-resource.enum';
import type { InspectedFile } from '../common/uploads/upload-inspector';
import { BadRequestError, ConflictError, NotFoundError, UnprocessableEntityError } from '../i18n/localized.exception';
import {
  MoneyError,
  convert,
  requireFiniteAmount,
  roundAmount,
  toCents,
} from '../common/money';
import { JournalEntryNumberingService } from './journal-entry-numbering.service';
import { ChangeAuditPort, TransactionalChange } from '../contracts/audit/access-audit.contract';
import { ExchangeRates, type ResolvedRate } from '../contracts/exchange-rates/exchange-rates.contract';
import { LedgerNarrativeService } from './ledger-narrative.service';
import { I18nService } from '../i18n/i18n.service';

import { PostingContext } from './accounting-posting.port';
import { JOURNAL_ENTRY_LIST_SORT, JournalEntryListSort } from './dto/journal-entry-list-query.dto';
import { describeEntryOrigin } from './entry-origin';
import { BudgetControlRegistry, budgetLimitsPosting } from '../contracts/budget-control/budget-control.contract';
import { LedgerText, narrated, NarrativeRef } from '../contracts/ledger-posting/ledger-text';
import { InjectTenantRepository, TenantUnitOfWork } from '../shared/tenancy/tenant-unit-of-work';
export { PostingContext } from './accounting-posting.port';

const SYSTEM: PostingContext = { actorUserId: null, systemReason: 'system' };

@Injectable()
export class JournalEntriesService {
  private readonly logger = new Logger(JournalEntriesService.name);

  constructor(
    @InjectTenantRepository(JournalEntry)
    private readonly journalEntryRepository: Repository<JournalEntry>,
    @InjectTenantRepository(JournalEntryAttachment)
    private readonly attachmentRepository: Repository<JournalEntryAttachment>,
    private readonly db: TenantUnitOfWork,
    private readonly storageService: StorageService,
    private readonly reclaimer: StorageReclaimer,
    private readonly workflowsService: WorkflowsService,
    private readonly eventEmitter: EventEmitter2,
    private readonly saasService: SaasService,
    private readonly numbering: JournalEntryNumberingService,
    private readonly changeAudit: ChangeAuditPort,
    private readonly rates: ExchangeRates,
    /**
     * Optional so the cycle stays broken and so a caller constructing this service directly — the
     * integration suites do — is not forced to supply a control it is not exercising. When it is
     * absent the budget is simply not consulted, which is the behaviour every path had before.
     */
    @Optional()
    private readonly budgetControl?: BudgetControlRegistry,
    /**
     * The narrative on a system-generated entry, in the tenant's books language.
     *
     * Defaulted rather than optional: the integration suites construct this service directly, and
     * a narrative that silently fell back to Spanish literals would defeat the point. The default
     * is the real service — it depends on nothing but the catalogue — so a direct construction
     * behaves exactly as the injected one does.
     */
    private readonly narrative: LedgerNarrativeService = new LedgerNarrativeService(
      new I18nService(),
    ),
  ) {}

  // ───────────────────────────────────────────────────────────────────────────
  // Creating and posting
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * Record an entry, then either post it or send it for approval.
   *
   * ## What changed
   *
   * This used to write a draft, ask the workflow engine whether approval was needed, and — when it
   * was not — build a *second, different* entry, post that, and delete the draft. The posted entry
   * therefore had a different id from the one the approval request, and anything else that had
   * seen the draft, referred to. Worse, the draft was written before any validation ran, so an
   * unbalanced entry, an entry against a closed period, or one touching a blocked account was
   * happily persisted and only rejected later, at approval time, by which point the approver had
   * already signed off on it.
   *
   * One row now. It is validated before it is written, and it changes status in place.
   */
  async create(
    createDto: CreateJournalEntryDto,
    organizationId: string,
    context: PostingContext,
  ): Promise<JournalEntry> {
    // Announced once the entry has committed: its approvers are told about a request that exists.
    let raisedRequestId: string | null = null;
    const created = await this.db.transaction(async (manager) => {
      const replayed = await this.findByIdempotencyKey(manager, organizationId, context);
      if (replayed) return replayed;

      // Metered inside the transaction that writes the entry, so a rolled-back post does not
      // consume quota and concurrent posts cannot all read the same pre-increment total.
      await this.saasService.enforceLimit(
        manager,
        organizationId,
        SaasResource.JOURNAL_ENTRIES,
      );

      const prepared = await this.prepare(manager, createDto, organizationId, context);

      const approvalRequest = await this.workflowsService.startApprovalProcess(
        organizationId,
        prepared.entry.id,
        DocumentTypeForApproval.JOURNAL_ENTRY,
        prepared.totalDebit,
        // Who raised it, so the approver cannot be the same person. Without this there is no
        // segregation of duties at all: the request recorded no submitter, so nothing could compare.
        context.actorUserId,
        manager,
      );

      if (!approvalRequest) {
        return this.markPosted(manager, prepared.entry, organizationId, context);
      }

      raisedRequestId = approvalRequest.id;
      prepared.entry.status = JournalEntryStatus.PENDING_APPROVAL;
      await manager.save(prepared.entry);
      await this.recordAudit(
        manager,
        prepared.entry,
        organizationId,
        context,
        'CREATE',
        'submitted-for-approval',
      );
      this.logger.log(`Asiento ${prepared.entry.id} enviado para aprobación.`);
      return prepared.entry;
    });
    if (raisedRequestId) await this.workflowsService.announcePending(organizationId, raisedRequestId);
    return created;
  }

  /** Post on a caller-supplied manager, inside the caller's transaction. */
  public async createWithManager(
    manager: EntityManager,
    createDto: CreateJournalEntryDto,
    organizationId: string,
    context: PostingContext = SYSTEM,
  ): Promise<JournalEntry> {
    const replayed = await this.findByIdempotencyKey(manager, organizationId, context);
    if (replayed) return replayed;

    const prepared = await this.prepare(manager, createDto, organizationId, context);
    return this.markPosted(manager, prepared.entry, organizationId, context, { periodHeld: true });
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
   * Post on a caller-supplied `QueryRunner`.
   *
   * Kept because several subledgers hold a runner rather than a manager. It is the same path;
   * `createWithManager` is the one to prefer in new code.
   */
  public async createWithQueryRunner(
    queryRunner: QueryRunner,
    createDto: CreateJournalEntryDto,
    organizationId: string,
    context: PostingContext = SYSTEM,
  ): Promise<JournalEntry> {
    return this.createWithManager(
      queryRunner.manager,
      createDto,
      organizationId,
      context,
    );
  }

  /**
   * Validate a proposed entry completely and write it as a draft.
   *
   * Everything that can reject the entry happens here, before a row exists: the amounts are real
   * numbers, the entry balances exactly, the period is open for the posting module, every account
   * exists in this tenant and accepts postings, required dimensions are present, and a foreign
   * currency entry carries a usable rate.
   */
  private async prepare(
    manager: EntityManager,
    createDto: CreateJournalEntryDto,
    organizationId: string,
    context: PostingContext,
  ): Promise<{ entry: JournalEntry; totalDebit: number }> {
    const { lines, date, journalId, currencyCode, exchangeRate, ledgerId: requestedLedgerId, narrative, ...entryData } =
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

    const defaultLedger = await defaultLedgerOf(manager, organizationId);
    if (!defaultLedger) {
      throw new BadRequestError(
        'journal_entries.no_default_ledger_has_configured_organization',
      );
    }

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
      const baseForLedger =
        (await findOrganizationBaseCurrency(manager, organizationId)) ?? defaultLedger.currency;
      if (requested.currency && baseForLedger && requested.currency !== baseForLedger) {
        throw new BadRequestError('journal_entries.secondary_ledger_currency_differs', {
          ledger: requested.name,
          currency: requested.currency,
          base: baseForLedger,
        });
      }
      postingLedger = requested;
    }

    const journal = (await journalsOf(manager, organizationId)).find(({ id }) => id === journalId);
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
      const debit = this.amount(line.debit, `lines[${index}].debit`);
      const credit = this.amount(line.credit, `lines[${index}].credit`);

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
    // An audit adjustment is the one entry that may land in a closed period: correcting a year
    // that has already been closed is what an external audit does. See `resolvePostingPeriod`.
    const period = await resolvePostingPeriod(
      manager,
      organizationId,
      entryDate,
      context.module ?? ModuleSlug.GL,
      {
        allowClosedPeriod:
          entryData.entryType === JournalEntryType.AUDIT_ADJUSTMENT ||
          context.allowClosedPeriod === true,
        // A posting into a year nobody has opened yet (next year's first entry, a backlog from a
        // prior one) opens that year instead of dead-ending. An audit adjustment is exempt: it
        // targets a closed year whose periods already exist, so there is nothing to create.
        createIfMissing: entryData.entryType !== JournalEntryType.AUDIT_ADJUSTMENT,
      },
    );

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

    for (const account of accounts) {
      if (!account.isPostable) {
        throw new BadRequestError(
          'journal_entries.account_code_p2_does_not_accept',
          { code: account.code, p2: this.accountLabel(account) },
        );
      }
      if (account.isBlockedForPosting) {
        throw new ConflictError(
          'journal_entries.account_code_p2_locked_new_transactions',
          { code: account.code, p2: this.accountLabel(account) },
        );
      }
    }

    // ── Account locks for this period ────────────────────────────────────────
    //
    // Inside the transaction, on the accounts the entry actually resolved to.
    //
    // This was enforced only by `PeriodLockGuard`, which reads `body.lines[].accountId`. Two
    // consequences: every internal posting path — an invoice, a supplier bill, a collection,
    // depreciation, revaluation, the close, an intercompany transfer — bypassed it entirely,
    // because none of them arrives through an HTTP body with lines; and a document whose accounts
    // are derived server-side has no `lines[].accountId` in its body at all, so the guard found
    // nothing to check and returned true. An accountant who locked the cash account for March to
    // stop it moving during a reconciliation could still have it moved by every automatic posting
    // in the product.
    const locked = await manager
      .createQueryBuilder(AccountPeriodLock, 'lock')
      .innerJoinAndSelect('lock.account', 'account')
      .where('lock.organizationId = :organizationId', { organizationId })
      .andWhere('lock.periodId = :periodId', { periodId: period.id })
      .andWhere('lock.accountId IN (:...accountIds)', { accountIds })
      .andWhere('lock.isLocked = true')
      .getOne();

    if (locked) {
      throw new ConflictError('accounting.account_code_locked_transactions_period_name', {
        code: locked.account?.code ?? locked.accountId,
        name: period.name,
      });
    }

    // Dimension tags name an active dimension and one of its active values. Tags copied from the
    // ledger are carried as they are (`PostingContext.tagsFromLedger`, where the rule is written).
    if (!context.tagsFromLedger) {
      const tags = await normaliseDimensionTags(manager, organizationId, normalizedLines);
      normalizedLines.forEach((line, index) => {
        line.dimensions = tags[index];
      });
      await this.validateDimensionRules(manager, normalizedLines, accountMap);
    }

    await this.enforceBudget(manager, organizationId, toIsoDate(entryDate), normalizedLines, accountMap, {
      ...context,
      entryType: entryData.entryType,
    });

    // ── Currency ──────────────────────────────────────────────────────────────
    //
    // The rate is resolved by the server from `exchange_rates`, not taken from the request. It
    // used to be read straight off the DTO with `rate > 0` as the only check, so anyone who could
    // post an entry could also choose the rate it was booked at and manufacture an exchange gain
    // or loss at will — and in every jurisdiction that publishes an obligatory rate (DGII, DOF,
    // TRM, BNA) that is also a filing defect. A caller-supplied rate is now only accepted inside a
    // tolerance band around the resolved one, and what it was resolved from is recorded.
    const baseCurrency = await organizationBaseCurrency(manager, organizationId);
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
        exchangeRate === undefined || exchangeRate === null ? null : this.rate(exchangeRate),
      );
      rate = resolvedRate.rate;
    }

    const entry = manager.create(JournalEntry, {
      ...entryData,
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
      // An entry the system posted for a subledger is SYSTEM_GENERATED unless its caller names a
      // type. They all arrived as MANUAL — a till sale, a receipt, depreciation — so the ledger
      // could not tell what a person wrote from what a document produced (found re-verifying the
      // POS posting, QA R3-C02).
      entryType: entryData.entryType ?? (context.systemReason ? JournalEntryType.SYSTEM_GENERATED : JournalEntryType.MANUAL),
      ledgerId: postingLedger.id,
      status: JournalEntryStatus.DRAFT,
      entryNumber: null,
      postedByUserId: null,
      postedAt: null,
      lines: [],
    });
    const savedEntry = await manager.save(entry);

    const mappingRules = await this.mappingRulesBySource(manager, organizationId);

    const finalLines: JournalEntryLine[] = [];
    const lineRateChecks = new Map<string, Promise<ResolvedRate>>();
    let convertedDebitCents = 0;
    let convertedCreditCents = 0;

    for (const lineDto of normalizedLines) {
      const line = manager.create(JournalEntryLine, {
        accountId: lineDto.accountId,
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
        const checked = await this.checkLineCurrency(manager, organizationId, baseCurrency, toIsoDate(entryDate), lineDto, {
          system: Boolean(context.systemReason),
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
          account: this.accountLabel(account),
          accountCurrency: account.currency.toUpperCase(),
          lineCurrency,
        });
      }

      convertedDebitCents += toCents(line.debit);
      convertedCreditCents += toCents(line.credit);

      line.valuations = this.buildValuations(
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
      // By the one posting rule (ARQ-02): the column a person set, else the chart's role.
      const roundingAccountId = (await determineAccounts(manager, organizationId, [AccountRole.FOREX_GAIN_LOSS]))[
        AccountRole.FOREX_GAIN_LOSS
      ];
      if (!roundingAccountId) {
        throw new BadRequestError(
          'journal_entries.currency_conversion_left_rounding_difference_no',
        );
      }
      const differenceCents = convertedDebitCents - convertedCreditCents;
      const amount = roundAmount(Math.abs(differenceCents) / 100);
      const roundingLine = manager.create(JournalEntryLine, {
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
    this.assertValuationsBalance(finalLines, postingLedger.id);

    savedEntry.lines = await manager.save(finalLines);
    return { entry: savedEntry, totalDebit: roundAmount(totalDebitCents / 100) };
  }

  /**
   * Every ledger touched by the entry balances to the cent, or nothing is written.
   *
   * The default ledger is checked even when no line names it, because an entry that reaches the
   * journal without a primary valuation contributes to no balance at all — it is invisible to
   * every report while still being a posted row in the book.
   */
  private assertValuationsBalance(
    lines: readonly JournalEntryLine[],
    defaultLedgerId: string,
  ): void {
    const byLedger = new Map<string, { debit: number; credit: number }>();
    byLedger.set(defaultLedgerId, { debit: 0, credit: 0 });

    for (const line of lines) {
      for (const valuation of line.valuations ?? []) {
        const bucket = byLedger.get(valuation.ledgerId) ?? { debit: 0, credit: 0 };
        bucket.debit += toCents(valuation.debit);
        bucket.credit += toCents(valuation.credit);
        byLedger.set(valuation.ledgerId, bucket);
      }
    }

    for (const [ledgerId, totals] of byLedger) {
      if (totals.debit === totals.credit) continue;
      // A secondary ledger out of balance is almost always an incomplete set of mapping rules:
      // rules are keyed by (ledger, account), so a rule on some of the entry's accounts and not
      // the rest derives a partial entry into the target book. Naming the ledger and the gap is
      // what makes that diagnosable instead of mysterious.
      throw new BadRequestError('journal_entries.entry_does_not_balance_ledger_ledger', {
        ledgerId,
        difference: roundAmount((totals.debit - totals.credit) / 100),
      });
    }
  }

  /**
   * Move a prepared entry to POSTED: give it its place in the journal's series, stamp who and
   * when, and write the audit row — all inside the caller's transaction.
   */
  private async markPosted(
    manager: EntityManager,
    entry: JournalEntry,
    organizationId: string,
    context: PostingContext,
    /**
     * `periodHeld`: `prepare` resolved the period on this same transaction a moment ago, and its row is
     * still locked, so nobody can have closed it since. Never for an entry prepared in another.
     * The rest is the entry this one undoes or replaces.
     */
    {
      periodHeld = false,
      ...from
    }: { periodHeld?: boolean } & Partial<Pick<JournalEntry, 'reversesEntryId' | 'modifiedFromEntryId' | 'modificationReason'>> = {},
  ): Promise<JournalEntry> {
    // The period is checked again HERE, not only in `prepare`.
    //
    // An entry sent for approval is validated when it is composed and posted when somebody
    // approves it, and those are different moments — days apart in a tenant with a real approval
    // chain. If the period closed in between, `prepare`'s check is stale and the entry would land
    // in a month the taxpayer has already declared. This is the only place every posting passes
    // through, so it is where the check has to be: only who has just made it may say so.
    if (!periodHeld) {
      await resolvePostingPeriod(
        manager,
        organizationId,
        entry.date,
        context.module ?? ModuleSlug.GL,
        {
          allowClosedPeriod:
            entry.entryType === JournalEntryType.AUDIT_ADJUSTMENT ||
            context.allowClosedPeriod === true,
          createIfMissing: entry.entryType !== JournalEntryType.AUDIT_ADJUSTMENT,
        },
      );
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
      ...from,
    });

    await this.recordAudit(
      manager,
      posted,
      organizationId,
      context,
      'CREATE',
      'posted',
    );

    this.logger.log(
      `Asiento ${posted.entryNumber} contabilizado por ${context.actorUserId ?? 'el sistema'}.`,
    );
    return posted;
  }

  /**
   * Audit rows for accounting events are written *in the transaction*, not fired and forgotten.
   *
   * A trail row written outside the posting's transaction can be lost while the posting commits —
   * the book then has an entry nobody is accountable for — or survive a posting that rolled back.
   * Through `ChangeAuditPort.recordChangesWithin` the row and the entry commit together or not at
   * all, and a row that cannot be written fails the posting.
   */
  private async recordAudit(
    manager: EntityManager,
    entry: JournalEntry,
    organizationId: string,
    context: PostingContext,
    action: TransactionalChange['action'],
    event: string,
  ): Promise<void> {
    await this.changeAudit.recordChangesWithin(manager, [{
      userId: context.actorUserId ?? null,
      organizationId,
      entity: 'journal_entries',
      entityId: entry.id,
      action,
      after: {
        event,
        entryNumber: entry.entryNumber,
        status: entry.status,
        date: entry.date,
        journalId: entry.journalId,
        description: entry.description,
        systemReason: context.systemReason ?? null,
      },
      before: null,
    }]);
  }

  /**
   * A stated exchange rate, at the six decimals the `exchange_rate` columns keep. It used to go
   * through `amount()`, which rounds to cents: 58.4567 became 58.46, the tolerance check then
   * compared the wrong number, and a rate below 0.005 (JPY→USD, COP→USD) rounded to 0 and was
   * refused as non-positive (audit 2026-11-07, XF-09).
   */
  /**
   * A line that states its own currency (FIN-JE-01). `debit`/`credit` are the ledger amounts and
   * stay the caller's — only it knows at which of several rates a cross-currency transfer settled —
   * but what the line says about the document is held to them:
   *
   *  - the document amount is on the same side as the ledger amount, and not negative;
   *  - ledger = document × rate, to the cent; with no rate stated, the rate IS ledger ÷ document;
   *  - a rate a person typed is within the tenant's tolerance of the published quote for the day,
   *    exactly as the entry-level rate is. A system posting brings a rate the resolver already gave it;
   *  - a line in the books' own currency carries the same amount at rate 1;
   *  - a ledger amount with no document amount is a translation adjustment, which only the
   *    revaluation writes: a person cannot post one.
   */
  private async checkLineCurrency(
    manager: EntityManager,
    organizationId: string,
    baseCurrency: string,
    date: string,
    lineDto: CreateJournalEntryLineDto,
    options: { system: boolean; rateCache: Map<string, Promise<ResolvedRate>> },
  ): Promise<{ currencyCode: string; foreignDebit: number; foreignCredit: number; rate: number | null }> {
    const currencyCode = (lineDto.currencyCode as string).toUpperCase();
    const debitCents = toCents(lineDto.debit ?? 0);
    const creditCents = toCents(lineDto.credit ?? 0);
    const foreignDebit = lineDto.foreignCurrencyDebit ?? 0;
    const foreignCredit = lineDto.foreignCurrencyCredit ?? 0;
    const foreignCents = toCents(foreignDebit) + toCents(foreignCredit);
    const ledgerCents = debitCents + creditCents;

    if ((toCents(foreignDebit) > 0 && debitCents === 0) || (toCents(foreignCredit) > 0 && creditCents === 0)) {
      throw new BadRequestError('journal_entries.line_currency_side_mismatch', { currency: currencyCode });
    }

    if (currencyCode === baseCurrency.toUpperCase()) {
      if (toCents(foreignDebit) !== debitCents || toCents(foreignCredit) !== creditCents) {
        throw new BadRequestError('journal_entries.line_currency_base_amount_mismatch', { currency: currencyCode });
      }
      return { currencyCode, foreignDebit, foreignCredit, rate: 1 };
    }

    if (foreignCents === 0) {
      if (ledgerCents > 0 && !options.system) {
        throw new BadRequestError('journal_entries.line_currency_amount_required', { currency: currencyCode });
      }
      const rate = lineDto.exchangeRate;
      if (rate !== undefined && rate !== null && !(rate > 0)) {
        throw new BadRequestError('journal_entries.positive_exchange_rate_required_foreign_currency');
      }
      return { currencyCode, foreignDebit: 0, foreignCredit: 0, rate: rate ?? null };
    }

    const stated = lineDto.exchangeRate;
    const rate = stated !== undefined && stated !== null ? Number(stated) : ledgerCents / foreignCents;
    if (!(rate > 0) || !Number.isFinite(rate)) {
      throw new BadRequestError('journal_entries.positive_exchange_rate_required_foreign_currency');
    }
    // One cent of slack per side: the caller rounded the conversion to the minor unit.
    const expectedDebit = toCents(convert(foreignDebit, rate));
    const expectedCredit = toCents(convert(foreignCredit, rate));
    if (Math.abs(expectedDebit - debitCents) > 1 || Math.abs(expectedCredit - creditCents) > 1) {
      throw new BadRequestError('journal_entries.line_currency_amount_inconsistent', {
        currency: currencyCode,
        foreign: roundAmount(foreignCents / 100),
        rate: roundAmount(rate, 6),
        expected: roundAmount((expectedDebit + expectedCredit) / 100),
        ledger: roundAmount(ledgerCents / 100),
      });
    }

    if (!options.system) {
      // Each distinct rate is checked once per entry, against the quote for the entry's date.
      const key = `${currencyCode}:${roundAmount(rate, 6)}`;
      let check = options.rateCache.get(key);
      if (!check) {
        check = this.rates.resolveForPosting(manager, organizationId, currencyCode, baseCurrency, date, roundAmount(rate, 6));
        options.rateCache.set(key, check);
      }
      await check;
    }
    return { currencyCode, foreignDebit, foreignCredit, rate: roundAmount(rate, 6) };
  }

  private rate(value: unknown): number {
    try {
      return roundAmount(requireFiniteAmount(value, 'exchangeRate'), 6);
    } catch (error) {
      if (error instanceof MoneyError) {
        throw new BadRequestError('journal_entries.amount_field_not_valid_number', { field: 'exchangeRate', detail: error.message });
      }
      throw error;
    }
  }

  private amount(value: unknown, field: string): number {
    try {
      return roundAmount(requireFiniteAmount(value, field));
    } catch (error) {
      if (error instanceof MoneyError) {
        throw new BadRequestError('journal_entries.amount_field_not_valid_number', {
          field,
          detail: error.message,
        });
      }
      throw error;
    }
  }

  private accountLabel(account: Account): string {
    const name = account.name as Record<string, string> | string | undefined;
    if (typeof name === 'string') return name;
    if (!name) return account.code;
    return name['es'] ?? Object.values(name)[0] ?? account.code;
  }

  private async mappingRulesBySource(
    manager: EntityManager,
    organizationId: string,
  ): Promise<Map<string, LedgerMappingRule[]>> {
    const rules = await mappingRulesOf(manager, organizationId);
    const bySource = new Map<string, LedgerMappingRule[]>();
    for (const rule of rules) {
      const key = `${rule.sourceLedgerId}-${rule.sourceAccountId}`;
      const bucket = bySource.get(key);
      if (bucket) bucket.push(rule);
      else bySource.set(key, [rule]);
    }
    return bySource;
  }

  /**
   * The per-ledger amounts for one line.
   *
   * ## The contract, stated once
   *
   * **A valuation is always expressed in the currency of the ledger it belongs to.** It is what
   * that book records for this line; there is no other sensible reading of the field.
   *
   * From which follows the rule this method enforces: the **default ledger's valuation is derived,
   * never supplied**. `line.debit`/`line.credit` are already the amount in the default ledger's
   * currency — `prepare` converted them — so a caller has nothing to add and no way to be right
   * that the line is not already right about. Any valuation a caller sends for the default ledger
   * is discarded.
   *
   * That is what closes the defect this method used to have. The old code applied the entry's
   * exchange rate to whatever valuations the caller sent, which made the contract "valuations in
   * document currency" — and the two biggest callers disagreed about it. Accounts payable sent
   * document amounts (correct under that reading); `InvoicePostingService` sent amounts it had
   * already multiplied by the rate. The engine multiplied those a second time, so every
   * foreign-currency sales invoice contributed `amount × rate²` to the general ledger. Line and
   * valuation both balanced, so nothing caught it; only the currency of the ledger was wrong, by a
   * factor of the exchange rate. With the default ledger derived, both callers are now correct and
   * neither can express the mistake.
   *
   * Explicit valuations are for **other** ledgers — the multi-GAAP mechanism — where the amount
   * genuinely differs from the primary book (a different depreciation basis, a different
   * revaluation model) and only the caller knows it. Those are taken verbatim, in that ledger's own
   * currency, and never converted here.
   *
   * Mapping rules then derive further ledgers from the ones present; a target that already carries
   * an explicit valuation is left alone rather than overwritten.
   */
  private buildValuations(
    manager: EntityManager,
    lineDto: CreateJournalEntryLineDto,
    line: JournalEntryLine,
    defaultLedgerId: string,
    mappingRules: Map<string, LedgerMappingRule[]>,
  ): JournalEntryLineValuation[] {
    const source: { ledgerId: string; debit: number; credit: number }[] = [
      { ledgerId: defaultLedgerId, debit: line.debit, credit: line.credit },
    ];

    for (const valuation of lineDto.valuations ?? []) {
      // Silently, and deliberately: every subledger in the product sends one of these for the
      // default ledger, and all of them are redundant rather than wrong. Rejecting would break
      // every posting path to make a point the derivation already makes.
      if (valuation.ledgerId === defaultLedgerId) continue;
      source.push({
        ledgerId: valuation.ledgerId,
        debit: this.amount(valuation.debit, 'valuation.debit'),
        credit: this.amount(valuation.credit, 'valuation.credit'),
      });
    }

    const byLedger = new Map<string, JournalEntryLineValuation>();
    for (const valuation of source) {
      byLedger.set(
        valuation.ledgerId,
        manager.create(JournalEntryLineValuation, {
          ledgerId: valuation.ledgerId,
          debit: valuation.debit,
          credit: valuation.credit,
        }),
      );

      for (const rule of mappingRules.get(`${valuation.ledgerId}-${line.accountId}`) ?? []) {
        if (byLedger.has(rule.targetLedgerId)) continue;
        byLedger.set(
          rule.targetLedgerId,
          manager.create(JournalEntryLineValuation, {
            ledgerId: rule.targetLedgerId,
            debit: roundAmount(valuation.debit * Number(rule.multiplier)),
            credit: roundAmount(valuation.credit * Number(rule.multiplier)),
          }),
        );
      }
    }

    return [...byLedger.values()];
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
   * Only entries a person composed. A reversal *releases* budget rather than consuming it; a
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
    context: PostingContext & { entryType?: JournalEntryType },
  ): Promise<void> {
    if (!this.budgetControl) return;
    if (context.systemReason) return;
    if (context.entryType && context.entryType !== JournalEntryType.MANUAL) return;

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
              p2: account ? this.accountLabel(account) : undefined,
              dimensionKey,
            },
          );
        }
      }
    }
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Approval
  // ───────────────────────────────────────────────────────────────────────────

  async submitForApproval(
    journalEntryId: string,
    organizationId: string,
    context: PostingContext,
  ): Promise<JournalEntry> {
    let raisedRequestId: string | null = null;
    const submitted = await this.db.transaction(async (manager) => {
      const entry = await manager.findOne(JournalEntry, {
        where: { id: journalEntryId, organizationId },
        relations: ['lines'],
      });
      if (!entry) throw new NotFoundError('journal_entries.entry_not_found');
      if (entry.status !== JournalEntryStatus.DRAFT) {
        throw new BadRequestError(
          'journal_entries.only_draft_entries_can_submitted_approval',
        );
      }

      const totalDebit = roundAmount(
        entry.lines.reduce((total, line) => total + Number(line.debit), 0),
      );
      const approvalRequest = await this.workflowsService.startApprovalProcess(
        organizationId,
        entry.id,
        DocumentTypeForApproval.JOURNAL_ENTRY,
        totalDebit,
        context.actorUserId,
        manager,
      );

      if (!approvalRequest) {
        return this.markPosted(manager, entry, organizationId, context);
      }

      raisedRequestId = approvalRequest.id;
      entry.status = JournalEntryStatus.PENDING_APPROVAL;
      return manager.save(entry);
    });
    if (raisedRequestId) await this.workflowsService.announcePending(organizationId, raisedRequestId);
    return submitted;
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
    const posted = await this.markPosted(manager, entry, organizationId, {
      actorUserId: approvedByUserId,
      systemReason: 'approval-granted',
    });

    this.eventEmitter.emit('journal-entry.posted', {
      entryId: posted.id,
      organizationId,
    });
    return posted;
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Reversal and modification
  // ───────────────────────────────────────────────────────────────────────────

  async reverse(
    id: string,
    organizationId: string,
    reverseDto: ReverseJournalEntryDto,
    context: PostingContext,
  ): Promise<JournalEntry> {
    return this.db.transaction(async (manager) => {
      // A person reverses entries a person wrote. An entry a document posted — an invoice, a till
      // sale, a receipt — is reversed by voiding that document, which reverses it and puts the
      // document's own state right; reversed here, the ledger would say «void» while the invoice
      // still said «pending» (found when the reversal was offered from the entry's menu, QA R3-B08).
      const original = await manager.findOne(JournalEntry, {
        where: { id, organizationId },
        select: { id: true, systemReason: true, entryNumber: true },
      });
      if (original?.systemReason) {
        throw new BadRequestError('journal_entries.document_entry_reverse_through_document', {
          number: original.entryNumber ?? '',
        });
      }
      await assertNotCapitalizationSource(manager, organizationId, id);
      return this.reverseWithin(id, organizationId, reverseDto, manager, context);
    });
  }

  /** Reverse on the caller's transaction — used by the close and by subledger voids. */
  async createSystemReversal(
    journalEntryId: string,
    organizationId: string,
    options: { reversalDate: string; reason: string },
    manager: EntityManager,
    context: PostingContext = SYSTEM,
  ): Promise<JournalEntry> {
    return this.reverseWithin(
      journalEntryId,
      organizationId,
      { reversalDate: options.reversalDate, reason: options.reason },
      manager,
      context,
    );
  }

  /**
   * The mirror image of an entry, posted as its own entry and linked back to the original.
   *
   * The reversal is built from the stored lines and their per-ledger valuations, so a multi-GAAP
   * entry reverses in every ledger it touched, not just the default one.
   */
  private async reverseWithin(
    id: string,
    organizationId: string,
    reverseDto: ReverseJournalEntryDto,
    manager: EntityManager,
    context: PostingContext,
  ): Promise<JournalEntry> {
    const original = await manager.findOne(JournalEntry, {
      where: { id, organizationId },
      relations: ['lines', 'lines.valuations'],
    });
    if (!original) {
      throw new NotFoundError('journal_entries.entry_reverse_not_found');
    }
    if (original.status !== JournalEntryStatus.POSTED) {
      throw new BadRequestError('journal_entries.only_posted_entries_can_reversed');
    }
    if (original.isReversed) {
      throw new BadRequestError('journal_entries.entry_has_already_reversed');
    }
    if (original.lines.some((line) => line.isReconciled)) {
      throw new ConflictError(
        'journal_entries.entry_containing_reconciled_lines_cannot_reversed',
      );
    }

    //  El relato en el idioma en que se llevan los libros del inquilino.
    const reversalWords = await this.narrative.describeAll(manager, organizationId, {
      entry: {
        key: 'ledger.reversal.entry',
        params: {
          number: original.entryNumber ?? original.id.slice(0, 8),
          reason: reverseDto.reason,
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
      date: reverseDto.reversalDate,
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
      lines: original.lines.map((line) => ({
        accountId: line.accountId,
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

    const prepared = await this.prepare(
      manager,
      reversalDto,
      organizationId,
      // A reversal carries the original's tags as they were.
      { ...context, systemReason: context.systemReason ?? 'reversal', tagsFromLedger: true },
    );
    const reversal = await this.markPosted(manager, prepared.entry, organizationId, context, { reversesEntryId: original.id });

    // Targeted UPDATE rather than `save` on a stale in-memory copy. Saving the entity that was
    // loaded before the reversal ran writes back every column it holds, which is how `isReversed`
    // used to be reset to false by a later save in the same transaction.
    await manager.update(
      JournalEntry,
      { id: original.id, organizationId },
      { isReversed: true },
    );

    await this.recordAudit(
      manager,
      original,
      organizationId,
      context,
      'UPDATE',
      `reversed-by:${reversal.entryNumber}`,
    );
    return reversal;
  }

  /**
   * Reverse an accrual into the following period.
   *
   * Only entries explicitly flagged `reversesNextPeriod` qualify; the reversal is dated the first
   * day of the month after the entry, which is what "reverses next period" means on an accrual.
   */
  async createReversalEntry(
    id: string,
    organizationId: string,
    context: PostingContext = SYSTEM,
  ): Promise<JournalEntry> {
    const original = await this.journalEntryRepository.findOne({
      where: { id, organizationId },
    });
    if (!original) throw new NotFoundError('journal_entries.entry_not_found');
    if (!original.reversesNextPeriod) {
      throw new BadRequestError(
        'journal_entries.entry_not_marked_automatic_reversal',
      );
    }

    const originalDate = new Date(
      `${String(original.date).slice(0, 10)}T00:00:00.000Z`,
    );
    const reversalDate = new Date(
      Date.UTC(originalDate.getUTCFullYear(), originalDate.getUTCMonth() + 1, 1),
    );

    return this.reverse(
      id,
      organizationId,
      {
        reversalDate: reversalDate.toISOString().slice(0, 10),
        reason: 'Reversión automática de ajuste de fin de período.',
      },
      { ...context, systemReason: 'scheduled-accrual-reversal' },
    );
  }

  /**
   * Correct a posted entry by reversing it and posting a replacement.
   *
   * A posted entry is never edited in place — the reversal and the replacement are both permanent
   * rows, and the original is marked MODIFIED and linked forward, so the correction is legible in
   * the book rather than hidden.
   */
  /** The original's own date while its period is open; otherwise the correction's date. */
  private async modificationReversalDate(
    manager: EntityManager,
    organizationId: string,
    original: JournalEntry,
    correctedDate: string,
  ): Promise<string> {
    const originalDate =
      typeof original.date === 'string' ? (original.date as string).slice(0, 10) : new Date(original.date).toISOString().slice(0, 10);
    try {
      await resolvePostingPeriod(manager, organizationId, originalDate);
      return originalDate;
    } catch {
      return correctedDate;
    }
  }

  async update(
    id: string,
    organizationId: string,
    updateDto: UpdateJournalEntryDto,
    context: PostingContext,
  ): Promise<JournalEntry> {
    return this.db.transaction(async (manager) => {
      const original = await manager.findOne(JournalEntry, {
        where: { id, organizationId },
        relations: ['lines'],
      });
      if (!original) {
        throw new NotFoundError('journal_entries.original_entry_not_found');
      }
      if (original.status !== JournalEntryStatus.POSTED) {
        throw new BadRequestError(
          'journal_entries.only_posted_entries_can_modified',
        );
      }
      // The accounting of a document is corrected from the document (see `entry-origin.ts`).
      const origin = describeEntryOrigin(original);
      if (origin.locked) {
        throw new ConflictError('journal_entries.generated_entry_correct_from_source', {
          reason: origin.reason,
        });
      }
      if (original.lines.some((line) => line.isReconciled)) {
        throw new ConflictError(
          'journal_entries.entry_containing_reconciled_lines_cannot_modified',
        );
      }
      await assertNotCapitalizationSource(manager, organizationId, id);

      // The reversal undoes the original where the original lives: on its own date, in its own
      // period. It used to take the corrected date, so moving an entry from 2031 to 2026 left the
      // original in 2031 and put its reversal beside the replacement in 2026, where the two
      // cancelled out — the correction corrected nothing (QA R3-A02). Only when the original's
      // period is already closed does the reversal fall on the correction's date, as an
      // adjustment in the open book rather than a change to a sealed one.
      const reversalDate = await this.modificationReversalDate(manager, organizationId, original, updateDto.date);
      await this.reverseWithin(
        id,
        organizationId,
        {
          reversalDate,
          reason: `Modificación: ${updateDto.modificationReason}`,
        },
        manager,
        { ...context, systemReason: 'modification-reversal' },
      );

      const prepared = await this.prepare(manager, updateDto, organizationId, context);
      const replacement = await this.markPosted(manager, prepared.entry, organizationId, context, {
        modifiedFromEntryId: original.id,
        modificationReason: updateDto.modificationReason,
      });

      await manager.update(
        JournalEntry,
        { id: original.id, organizationId },
        {
          status: JournalEntryStatus.MODIFIED,
          modifiedToEntryId: replacement.id,
          modificationReason: updateDto.modificationReason,
        },
      );

      this.logger.log(
        `Asiento ${original.entryNumber} modificado; reemplazado por ${replacement.entryNumber}.`,
      );
      return replacement;
    });
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Reads
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * A page of entries, newest first.
   *
   * It returned every entry the tenant had ever posted — with `lines`, `journal` and `ledger` all
   * eagerly attached, so an established tenant's whole general ledger arrived in one response on an
   * ordinary screen load. The lines still come with each entry, because the list shows each
   * entry's debit and credit totals; what changed is that the number of entries is bounded.
   */
  async findAll(
    organizationId: string,
    query: {
      page?: number;
      pageSize?: number;
      sort?: JournalEntryListSort;
      direction?: 'asc' | 'desc';
      from?: string;
      to?: string;
      status?: JournalEntryStatus;
      search?: string;
    } = {},
  ): Promise<Page<JournalEntry>> {
    const paging = resolvePaging(query.page, query.pageSize);
    // The chosen column first; the default order breaks ties, so a page boundary never splits
    // equal values differently on the next request.
    const direction = query.direction === 'desc' ? 'DESC' : 'ASC';
    const fallback: Record<string, 'ASC' | 'DESC'> = { date: 'DESC', entryNumber: 'DESC', createdAt: 'DESC', id: 'ASC' };
    const sort = query.sort && JOURNAL_ENTRY_LIST_SORT.includes(query.sort) ? query.sort : null;
    const order = (
      sort
        ? {
            [sort]: { direction, nulls: 'LAST' },
            ...Object.fromEntries(Object.entries(fallback).filter(([column]) => column !== sort)),
          }
        : fallback
    ) as FindOptionsOrder<JournalEntry>;
    const base: FindOptionsWhere<JournalEntry> = { organizationId };
    if (query.from && query.to) base.date = Between(query.from, query.to) as never;
    else if (query.from) base.date = MoreThanOrEqual(query.from) as never;
    else if (query.to) base.date = LessThanOrEqual(query.to) as never;
    if (query.status) base.status = query.status;
    const term = query.search?.trim();
    // An OR across two columns is two `where` objects sharing the same filters.
    const where = term
      ? [
          { ...base, entryNumber: ILike(`%${escapeLike(term)}%`) },
          { ...base, description: ILike(`%${escapeLike(term)}%`) },
        ]
      : base;
    const [rows, total] = await this.journalEntryRepository.findAndCount({
      where,
      order,
      skip: paging.skip,
      take: paging.take,
    });
    return toPage(rows, total, paging);
  }

  async findOne(id: string, organizationId: string): Promise<JournalEntry> {
    const entry = await this.journalEntryRepository.findOne({
      where: { id, organizationId },
      relations: [
        'lines',
        'lines.account',
        'reversesEntry',
        'reversedByEntry',
        'modifiedToEntry',
        'modifiedFromEntry',
        'attachments',
        'journal',
        'ledger',
      ],
    });
    if (!entry) {
      throw new NotFoundError('journal_entries.journal_entry_id_not_found', {
        id,
      });
    }
    // Where it came from travels with it, so the screen can open it read-only and link to the
    // document instead of offering an edit the server will refuse.
    return Object.assign(entry, { origin: describeEntryOrigin(entry) });
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Attachments
  // ───────────────────────────────────────────────────────────────────────────

  async addAttachment(
    journalEntryId: string,
    file: InspectedFile<'journalAttachment'>,
    organizationId: string,
    uploadedByUserId: string,
  ): Promise<JournalEntryAttachment> {
    await this.findOne(journalEntryId, organizationId);

    const storedFile = await this.storageService.upload(file, organizationId);

    // The type recorded is what the bytes are, not what the browser declared: it is the type the
    // attachment is served back with.
    const attachment = this.attachmentRepository.create({
      journalEntryId,
      organizationId,
      fileName: file.fileName,
      fileType: storedFile.mimeType,
      fileSize: storedFile.fileSize,
      storageKey: storedFile.storageKey,
      uploadedByUserId,
    });

    return this.attachmentRepository.save(attachment);
  }

  async getAttachment(
    attachmentId: string,
    organizationId: string,
  ): Promise<{
    metadata: JournalEntryAttachment;
    streamable: { stream: Readable; mimeType: string; fileSize: number };
  }> {
    const attachment = await this.attachmentRepository.findOneBy({
      id: attachmentId,
      organizationId,
    });
    if (!attachment) throw new NotFoundError('journal_entries.attachment_not_found');

    const { stream, fileSize, mimeType } = await this.storageService.getStream(
      attachment.storageKey,
    );
    return { metadata: attachment, streamable: { stream, mimeType, fileSize } };
  }

  async deleteAttachment(
    attachmentId: string,
    organizationId: string,
  ): Promise<void> {
    const attachment = await this.attachmentRepository.findOneBy({
      id: attachmentId,
      organizationId,
    });
    if (!attachment) throw new NotFoundError('journal_entries.attachment_not_found');

    // Supporting evidence is append-only once the entry has reached the books. It could be deleted
    // from a posted — or voided — entry, which is exactly what an auditor must be able to rule out:
    // the tax code keeps supporting records for ten years, and "the invoice was attached, then
    // removed" is indistinguishable from "there never was one". While the entry is still a draft,
    // pending or rejected, a wrong file is simply replaced.
    const [entry] = await this.db.query(
      `SELECT status FROM journal_entries WHERE id = $1 AND organization_id = $2`,
      [attachment.journalEntryId, organizationId],
    );
    const editable = [JournalEntryStatus.DRAFT, JournalEntryStatus.PENDING_APPROVAL, JournalEntryStatus.REJECTED];
    if (entry && !editable.includes(entry.status)) {
      throw new ConflictError('journal_entries.attachment_of_posted_entry_is_evidence');
    }

    // The row first, then the bytes. The other order left a row pointing at a file that was already
    // gone whenever the delete of the row failed; this one, at worst, leaves an orphaned object.
    await this.attachmentRepository.remove(attachment);
    await this.reclaimer.release([attachment.storageKey], 'journal_entries.attachment_removed');
  }
}

/** Escapes LIKE wildcards so a search for «50%» matches the text, not everything. */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/** A line entity's description and the narrative it was written from. */
function narratedLine(text: LedgerText): { description: string; descriptionKey: string; descriptionParams: NarrativeRef['params'] } {
  return { description: text.text, descriptionKey: text.ref.key, descriptionParams: text.ref.params };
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
