import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, IsNull, Repository } from 'typeorm';
import { createHash } from 'crypto';
import { addDays, subDays } from 'date-fns';
import { BankStatement, StatementStatus } from './entities/bank-statement.entity';
import { BankTransaction, TransactionStatus } from './entities/bank-transaction.entity';
import {
  ReconciliationMatch,
  MatchOrigin,
} from './entities/reconciliation-match.entity';
import { ReconciliationMatchLine } from './entities/reconciliation-match-line.entity';
import {
  ReconciliationRule,
  RuleAction,
  RuleConditionField,
  RuleConditionOperator,
  RuleDirection,
} from './entities/reconciliation-rule.entity';
import { CsvParserService, CsvParseError } from './parsers/csv-parser.service';
import {
  BankFileParseError,
  ParsedBankFile,
  detectFormat,
  parseCamt053,
  parseOfx,
} from './parsers/bank-file-parsers';
import { UploadStatementDto } from './dto/upload-statement.dto';
import { ConfirmMatchDto } from './dto/confirm-match.dto';
import { ExcludeTransactionDto } from './dto/exclude-transaction.dto';
import {
  CreateReconciliationRuleDto,
  UpdateReconciliationRuleDto,
} from './dto/reconciliation-rule.dto';
import { BankAccount } from '../treasury/entities/bank-account.entity';
import { Account } from '../chart-of-accounts/entities/account.entity';
import { Ledger } from '../accounting/entities/ledger.entity';
import { Journal } from '../journal-entries/entities/journal.entity';
import { AccountingPostingPort, ModuleSlug } from '../journal-entries/accounting-posting.port';
import { JournalQueryService } from '../journal-entries/services/journal-query.service';
import { CreateJournalEntryDto } from '../journal-entries/dto/create-journal-entry.dto';
import { LedgerNarrativeService } from '../journal-entries/ledger-narrative.service';
import { I18nService } from '../i18n/i18n.service';
import { AccountBalancesService, toIsoDate } from '../chart-of-accounts/account-balances.service';
import {
  roundAmount,
  sumAmounts,
  sumInCurrency,
  toCents,
  toMinorUnits,
} from '../common/money';
import type { InspectedFile } from '../common/uploads/upload-inspector';
import { BadRequestError, NotFoundError } from '../i18n/localized.exception';
import { recordAiProvenance } from '../contracts/ai/provenance.contract';
import { ReconciliationAccountSettings } from './entities/reconciliation-account-settings.entity';
import { ReconciliationAutoOutcome } from './entities/reconciliation-auto-outcome.entity';
import { CALIBRATION_DAYS, calibrate } from './autopilot';
import { predictBankLine, trainBankLineModel } from './bank-line-classifier';
import { SYSTEM_JOURNALS } from '../contracts/ledger-posting/system-journals';
import { described, NarrativeInput } from '../contracts/ledger-posting/ledger-text';

/** A ledger line offered as a counterpart, with why it was offered. */
export interface MatchCandidate {
  journalEntryLineId: string;
  journalEntryId: string;
  entryNumber: string | null;
  date: string;
  /** The line's narrative as the books record it: what the scoring compares with the bank's text. */
  description: string | null;
  /** The message it was written from, when the system wrote it: rendered for a reader in another language. */
  descriptionKey: string | null;
  descriptionParams: Record<string, unknown> | null;
  /** Positive into the account, negative out of it. */
  amount: number;
  /** 0-100. Amount and proximity in time, plus any overlap in wording. */
  score: number;
  /** Why it scored: `amount`, `same_day`/`near_date`, `reference`, `words`, `learned`. */
  reasons: MatchReason[];
}

export type MatchReason = 'amount' | 'same_day' | 'near_date' | 'reference' | 'words' | 'learned';

/** Several ledger lines that together explain one statement line. */
export interface MatchCandidateGroup {
  journalEntryLineIds: string[];
  amount: number;
  score: number;
}

export interface TransactionSuggestion {
  bankTransactionId: string;
  date: string;
  description: string;
  amount: number;
  candidates: MatchCandidate[];
  /**
   * Combinations that add up to the statement line when no single ledger line does — the deposit
   * slip covering several cheques, which one-to-one matching could never express.
   */
  candidateGroups: MatchCandidateGroup[];
  /** A rule fired and the transaction has no ledger counterpart to match. */
  suggestedRuleId: string | null;
  /**
   * `safe`: one candidate, clearly ahead of any other and claimed by no other statement line —
   * what "apply all safe matches" and the opt-in automatic confirmation act on. `review`: a person
   * should choose (several candidates close together: the AI can be asked to break the tie).
   */
  confidence: 'safe' | 'review' | 'none';
}

/** How far ahead of the runner-up a candidate must be to count as unambiguous. */
const SAFE_MARGIN = 15;

/**
 * The bank reconciliation proof.
 *
 * Two adjusted balances that must meet. Everything unmatched on one side is an item the other side
 * has not seen yet, which is exactly what a reconciliation is for.
 */
export interface ReconciliationSummary {
  statementId: string;
  bankAccountId: string;
  startDate: string;
  endDate: string;
  status: StatementStatus;

  /** What the statement says the account held at `endDate`. */
  statementEndingBalance: number;
  /** What the books say, from posted entries only, on the control account. */
  bookBalance: number;

  /** The currency every figure in this proof is stated in: the bank account's own. */
  currencyCode: string;
  /** The books' currency, when it differs — the two are reconciled separately. */
  baseCurrency: string;

  /** In the books, not yet on the statement: deposits in transit, uncashed cheques. */
  outstandingLedgerAmount: number;
  outstandingLedgerCount: number;
  /**
   * Ledger lines on this account whose amount in the account's currency is not recorded.
   *
   * They cannot be matched and they are not silently dropped: a reconciliation that quietly omits
   * what it could not read is not a proof. Correcting them means restating the posting with its
   * document-currency amount.
   */
  unreadableLedgerCount: number;
  /** On the statement, not yet in the books: charges, interest, direct debits. */
  unrecordedStatementAmount: number;
  unrecordedStatementCount: number;

  adjustedBankBalance: number;
  adjustedBookBalance: number;
  /** Zero, or the statement cannot be closed. */
  difference: number;
  isReconciled: boolean;

  /** The statement's own arithmetic: opening + movements should be its closing balance. */
  statementIsInternallyConsistent: boolean;
  statementInternalDifference: number;
}

/** A ledger line still to be cleared, stated in both currencies that matter. */
export interface OutstandingLedgerLine {
  id: string;
  journalEntryId: string;
  entryNumber: string | null;
  date: string;
  description: string | null;
  descriptionKey: string | null;
  descriptionParams: Record<string, unknown> | null;
  /** In the bank account's currency — what the statement is measured in. */
  amount: number;
  /** The same movement in the books' currency. */
  amountInBaseCurrency: number;
  /**
   * True when the posting recorded no document-currency amount, so the account-currency figure
   * cannot be stated. Such a line cannot be matched and says so, rather than being dropped.
   */
  amountUnavailable: boolean;
}

const CANDIDATE_WINDOW_DAYS = 45;
/**
 * Cap on the subset search for "one deposit, several receipts".
 *
 * A deposit slip covering several cheques is one statement line against several ledger lines, and
 * no single-line candidate will ever explain it. Searching every subset is exponential, so the
 * search is bounded to the same-day lines whose amount could contribute, at most this many of them.
 */
const SUBSET_SEARCH_LIMIT = 8;
const SUBSET_MAX_SUGGESTIONS = 3;

/**
 * Bank reconciliation.
 *
 * ## What this module did
 *
 * `autoReconcileStatement` matched a statement line against a rule and then **posted a brand-new
 * journal entry** for it — debiting the bank account and crediting the rule's target — before
 * marking the statement line reconciled against the line it had just created. Every customer
 * receipt and supplier payment that appeared on a statement would have been recorded twice: once
 * when it happened, again when the bank confirmed it. Cash, revenue and expense all overstated,
 * with a clean-looking reconciliation on top. It never fired only because no endpoint could create
 * a rule, and because the loop crashed on `transaction.date.toISOString()` — `date` is a `date`
 * column, which TypeORM hands back as a string — inside a `catch` that logged and returned.
 *
 * Reconciliation does not create accounting. It **finds** the ledger line a statement line already
 * corresponds to and clears both. The one exception is a movement the bank itself originated and
 * nobody recorded — a maintenance charge, interest credited — and that is a rule action a tenant
 * has to choose, applied only when no candidate ledger line exists.
 *
 * The rest of what was missing: matching was one-to-one when the everyday cases are not; the
 * statement's opening and closing balances were stored and never read, so nothing could say whether
 * the account reconciled; `matchTransactions` loaded a `JournalEntryLine` by id with no tenant
 * scoping and set `isReconciled` on it, which let any tenant write to any other tenant's ledger;
 * and the route that would have reached it was never registered on the controller.
 */
@Injectable()
export class ReconciliationService {
  private readonly logger = new Logger(ReconciliationService.name);

  constructor(
    @InjectRepository(BankStatement)
    private readonly statements: Repository<BankStatement>,
    @InjectRepository(BankTransaction)
    private readonly transactions: Repository<BankTransaction>,
    @InjectRepository(ReconciliationRule)
    private readonly rules: Repository<ReconciliationRule>,
    private readonly csvParser: CsvParserService,
    private readonly posting: AccountingPostingPort,
    private readonly balances: AccountBalancesService,
    private readonly journalQuery: JournalQueryService,
    private readonly dataSource: DataSource,
    /** Narratives in the tenant's books language; see `LedgerNarrativeService`. */
    private readonly narrative: LedgerNarrativeService = new LedgerNarrativeService(
      new I18nService(),
    ),
  ) {}

  // ───────────────────────────────────────────────────────────────────────────
  // Import
  // ───────────────────────────────────────────────────────────────────────────

  async importStatement(
    file: InspectedFile<'statementImport'>,
    dto: UploadStatementDto,
    organizationId: string,
    actorUserId: string,
  ): Promise<BankStatement> {
    const bankAccount = await this.dataSource.manager.findOneBy(BankAccount, {
      id: dto.bankAccountId,
      organizationId,
    });
    if (!bankAccount) {
      throw new BadRequestError('reconciliation.specified_bank_account_not_valid');
    }

    const bytes = file.buffer;
    const fileHash = createHash('sha256').update(bytes).digest('hex');

    // OFX and camt.053 carry their own dates, signs, references and usually balances; a CSV
    // carries rows and nothing else, so for it the mapping and the period are the caller's.
    const format = detectFormat(bytes);
    let structured: ParsedBankFile | null = null;
    if (format !== 'csv') {
      try {
        structured = format === 'ofx' ? parseOfx(bytes) : parseCamt053(bytes);
      } catch (error) {
        throw new BadRequestError('reconciliation.bank_file_unreadable', {
          detail: error instanceof BankFileParseError ? `${error.reason}: ${JSON.stringify(error.detail)}` : 'MALFORMED',
        });
      }
    } else if (!dto.dateColumn || !dto.descriptionColumn || !dto.dateFormat) {
      throw new BadRequestError('reconciliation.csv_mapping_required');
    }
    const period = statementPeriod(dto, structured);
    if (period.startDate > period.endDate) {
      throw new BadRequestError('reconciliation.statement_start_date_after_end_date');
    }

    // The same file twice used to load every transaction a second time, and the duplicates were
    // matchable against ledger lines the first upload had already cleared.
    const duplicate = await this.statements.findOne({
      where: { organizationId, bankAccountId: bankAccount.id, fileHash },
    });
    if (duplicate && duplicate.status !== StatementStatus.FAILED) {
      throw new BadRequestError('reconciliation.file_has_already_imported_account_file', {
        statementId: duplicate.id,
        fileName: duplicate.fileName,
      });
    }

    const statement = await this.statements.save(
      this.statements.create({
        organizationId,
        bankAccountId: bankAccount.id,
        // The account's currency, stamped on the statement: its figures are in it, and an account
        // re-declared later must not retroactively change what a past statement said.
        currencyCode: bankAccount.currencyCode,
        fileName: file.fileName,
        fileHash,
        startDate: period.startDate,
        endDate: period.endDate,
        startingBalance: period.startingBalance,
        endingBalance: period.endingBalance,
        status: StatementStatus.IMPORTING,
        createdByUserId: actorUserId,
      }),
    );

    try {
      const parsed = structured ? structured.transactions : await this.csvParser.parse(bytes, {
        date: dto.dateColumn as string,
        description: dto.descriptionColumn as string,
        reference: dto.referenceColumn,
        debit: dto.debitColumn,
        credit: dto.creditColumn,
        amount: dto.amountColumn,
        dateFormat: dto.dateFormat as string,
        decimalSeparator: dto.decimalSeparator ?? '.',
        positiveAmountIsMoneyIn: dto.positiveAmountIsMoneyIn ?? true,
      });

      const outsideRange = parsed.filter(
        (row) => row.date < period.startDate || row.date > period.endDate,
      );
      if (outsideRange.length > 0) {
        throw new CsvParseError('INVALID_DATE', {
          reason: 'OUTSIDE_STATEMENT_RANGE',
          rows: outsideRange.slice(0, 5).map((row) => ({ row: row.sourceRow, date: row.date })),
        });
      }

      await this.transactions.save(
        parsed.map((row) =>
          this.transactions.create({
            statementId: statement.id,
            date: row.date,
            description: row.description,
            reference: row.reference,
            debit: row.debit,
            credit: row.credit,
            sourceRow: row.sourceRow,
            status: TransactionStatus.UNMATCHED,
          }),
        ),
      );

      statement.status = StatementStatus.IMPORTED;
      statement.importError = null;
      await this.statements.save(statement);
    } catch (error) {
      // Recorded on the statement, not only in the log: the uploader has to be able to see which
      // row of their file the import stopped on.
      statement.status = StatementStatus.FAILED;
      statement.importError =
        error instanceof CsvParseError
          ? `${error.reason}: ${JSON.stringify(error.detail)}`
          : (error as Error).message;
      await this.statements.save(statement);
      this.logger.warn(
        `Importación del estado de cuenta ${statement.id} fallida: ${statement.importError}`,
      );
      throw new BadRequestError('reconciliation.csv_file_malformed_corrupt_column_mapping', {
        detail: statement.importError,
      });
    }

    // Synchronous, and inside the request: the old code kicked auto-reconciliation off with a
    // detached promise and a `.catch(log)`, so the caller saw "completed" whatever happened.
    await this.applyRules(statement.id, organizationId, actorUserId);
    // Opt-in, per company: confirm on import what is unambiguous. Undone like any match.
    const effective = await this.effectiveSettings(organizationId, statement.bankAccountId);
    if (effective.autoConfirm && !effective.paused) {
      await this.applySafeMatches(statement.id, organizationId, null, MatchOrigin.AUTOMATIC);
    }

    return this.findStatement(statement.id, organizationId);
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Reading
  // ───────────────────────────────────────────────────────────────────────────

  listStatements(organizationId: string, bankAccountId?: string): Promise<BankStatement[]> {
    return this.statements.find({
      where: bankAccountId ? { organizationId, bankAccountId } : { organizationId },
      order: { endDate: 'DESC', createdAt: 'DESC' },
    });
  }

  async findStatement(id: string, organizationId: string): Promise<BankStatement> {
    const statement = await this.statements.findOne({
      where: { id, organizationId },
      relations: ['transactions', 'bankAccount'],
    });
    if (!statement) throw new NotFoundError('reconciliation.statement_not_found');
    statement.transactions.sort((a, b) =>
      a.date === b.date ? (a.sourceRow ?? 0) - (b.sourceRow ?? 0) : a.date < b.date ? -1 : 1,
    );
    return statement;
  }

  /**
   * Statement lines with the ledger lines that could be their counterpart.
   *
   * Candidates come from **posted** entries on the bank account's control account. The old view
   * placed no status filter at all, so a draft entry — one that is not in the ledger and may never
   * be — could be reconciled against a real bank movement.
   */
  async suggestMatches(
    statementId: string,
    organizationId: string,
  ): Promise<TransactionSuggestion[]> {
    const statement = await this.findStatement(statementId, organizationId);
    const bankAccount = await this.dataSource.manager.findOneByOrFail(BankAccount, {
      id: statement.bankAccountId,
    });

    const unmatched = statement.transactions.filter(
      (transaction) => transaction.status === TransactionStatus.UNMATCHED,
    );
    if (unmatched.length === 0) return [];

    const ledger = await this.dataSource.manager.findOneByOrFail(Ledger, {
      organizationId,
      isDefault: true,
    });
    const candidates = (
      await this.availableLedgerLines(
        this.dataSource.manager,
        organizationId,
        bankAccount.glAccountId,
        statement.startDate,
        statement.endDate,
        {
          // In the account's currency: a dollar statement line has to be scored against the dollar
          // amount of the ledger line, not against its peso valuation.
          accountCurrency: statement.currencyCode || bankAccount.currencyCode,
          baseCurrency: ledger.currency,
        },
      )
    ).filter((line) => !line.amountUnavailable);
    const rules = await this.activeRules(this.dataSource.manager, organizationId);
    // The account's threshold, calibrated by what people kept of the matches confirmed on their own.
    const settings = await this.effectiveSettings(organizationId, statement.bankAccountId);
    const learned = await this.learnedCounterparts(organizationId);
    const counterparts = await this.entryCounterparts(
      organizationId,
      [...new Set(candidates.map((line) => line.journalEntryId))],
      bankAccount.glAccountId,
    );

    const suggestions: TransactionSuggestion[] = unmatched.map((transaction) => {
      const amount = signedAmount(transaction);
      const expected = learned.get(descriptionSignature(transaction.description)) ?? null;
      const scored = candidates
        .map((line) => {
          const { score, reasons } = scoreCandidate(transaction, amount, line, {
            learnedAccounts: expected,
            entryAccounts: counterparts.get(line.journalEntryId) ?? null,
          });
          return {
            journalEntryLineId: line.id,
            journalEntryId: line.journalEntryId,
            entryNumber: line.entryNumber,
            date: line.date,
            description: line.description,
            descriptionKey: line.descriptionKey,
            descriptionParams: line.descriptionParams,
            amount: line.amount,
            score,
            reasons,
          };
        })
        .filter((candidate) => candidate.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 10);

      const groups =
        scored.length === 0 ? findSubsetsSummingTo(candidates, amount, transaction.date) : [];

      const rule = rules.find((candidate) => this.ruleMatches(candidate, transaction));

      const [top, runnerUp] = scored;
      const clear = !!top && top.score >= settings.minScore && (!runnerUp || top.score - runnerUp.score >= SAFE_MARGIN);
      return {
        bankTransactionId: transaction.id,
        date: transaction.date,
        description: transaction.description,
        amount,
        candidates: scored,
        candidateGroups: groups,
        suggestedRuleId:
          scored.length === 0 && groups.length === 0 && rule ? rule.id : null,
        confidence: clear ? 'safe' : scored.length || groups.length ? 'review' : 'none',
      };
    });

    // A ledger line that is the clear choice of two statement lines is the clear choice of
    // neither: which of the two it belongs to is a person's call.
    const claimed = new Map<string, number>();
    for (const suggestion of suggestions) {
      if (suggestion.confidence !== 'safe') continue;
      const id = suggestion.candidates[0].journalEntryLineId;
      claimed.set(id, (claimed.get(id) ?? 0) + 1);
    }
    for (const suggestion of suggestions) {
      if (suggestion.confidence === 'safe' && (claimed.get(suggestion.candidates[0].journalEntryLineId) ?? 0) > 1) {
        suggestion.confidence = 'review';
      }
    }
    return suggestions;
  }

  /**
   * Confirm every safe suggestion of a statement: one candidate, clearly ahead, claimed by no other
   * line. `MANUAL` when a person pressed the button; `AUTOMATIC` when the tenant opted in to
   * confirmation on import. Either way each one is an ordinary match, undone by `unmatch`.
   */
  async applySafeMatches(
    statementId: string,
    organizationId: string,
    actorUserId: string | null,
    origin: MatchOrigin.MANUAL | MatchOrigin.AUTOMATIC,
  ): Promise<{ applied: number; matchIds: string[] }> {
    const suggestions = await this.suggestMatches(statementId, organizationId);
    const safe = suggestions.filter((suggestion) => suggestion.confidence === 'safe');
    const matchIds: string[] = [];
    for (const suggestion of safe) {
      await this.dataSource.transaction(async (manager) => {
        await this.lockStatement(manager, statementId, organizationId);
        const statement = await manager.findOne(BankStatement, { where: { id: statementId, organizationId } });
        if (!statement || statement.status === StatementStatus.RECONCILED) return;
        const match = await this.writeMatch(manager, {
          statement,
          organizationId,
          bankTransactionIds: [suggestion.bankTransactionId],
          journalEntryLineIds: [suggestion.candidates[0].journalEntryLineId],
          origin,
          ruleId: null,
          actorUserId,
          notes: null,
        });
        if (origin === MatchOrigin.AUTOMATIC) {
          await this.recordAutomatic(manager, organizationId, statement, match.id, suggestion.candidates[0].score, suggestion.bankTransactionId, suggestion.candidates[0].reasons);
        }
        matchIds.push(match.id);
      });
    }
    return { applied: matchIds.length, matchIds };
  }

  async settings(organizationId: string): Promise<{ autoConfirm: boolean; minScore: number }> {
    const [row]: Array<{ auto_confirm: boolean; min_score: number }> = await this.dataSource.query(
      `SELECT auto_confirm, min_score FROM reconciliation_settings WHERE organization_id = $1`,
      [organizationId],
    );
    return { autoConfirm: row?.auto_confirm ?? false, minScore: row?.min_score ?? DEFAULT_SAFE_SCORE };
  }

  async updateSettings(organizationId: string, changes: { autoConfirm?: boolean; minScore?: number }) {
    const current = await this.settings(organizationId);
    const next = {
      autoConfirm: changes.autoConfirm ?? current.autoConfirm,
      // Never below what "exact amount, same day" alone reaches: confirming on less is guessing.
      minScore: Math.min(100, Math.max(DEFAULT_SAFE_SCORE - 5, Math.round(changes.minScore ?? current.minScore))),
    };
    await this.dataSource.query(
      `INSERT INTO reconciliation_settings (organization_id, auto_confirm, min_score, updated_at)
       VALUES ($1, $2, $3, now())
       ON CONFLICT (organization_id) DO UPDATE SET auto_confirm = EXCLUDED.auto_confirm, min_score = EXCLUDED.min_score, updated_at = now()`,
      [organizationId, next.autoConfirm, next.minScore],
    );
    return next;
  }

  /**
   * A match confirmed without a person: kept to learn from (if a person undoes it, the account's
   * threshold rises — see autopilot.ts) and labelled as the matcher's on the record.
   */
  private async recordAutomatic(
    manager: EntityManager,
    organizationId: string,
    statement: BankStatement,
    matchId: string,
    score: number,
    bankTransactionId: string,
    reasons: MatchReason[] = ['amount'],
  ): Promise<void> {
    await manager.save(
      manager.create(ReconciliationAutoOutcome, {
        organizationId,
        matchId,
        bankAccountId: statement.bankAccountId,
        statementId: statement.id,
        score: Math.round(score),
      }),
    );
    await recordAiProvenance(manager, {
      organizationId,
      entityType: 'reconciliation_match',
      entityId: matchId,
      source: 'AI_RECONCILIATION',
      detail: { score, reasons, bankTransactionId },
    });
  }

  /**
   * The settings in effect for one bank account: its own over the company's, and the threshold
   * calibrated from what people kept of the matches confirmed without them.
   */
  async effectiveSettings(organizationId: string, bankAccountId: string) {
    const company = await this.settings(organizationId);
    const account = await this.dataSource.manager.findOne(ReconciliationAccountSettings, { where: { organizationId, bankAccountId } });
    const configuredMin = account?.minScore ?? company.minScore;
    const rows: Array<{ score: number; undone: boolean }> = await this.dataSource.query(
      `SELECT "score", ("undone_at" IS NOT NULL) AS "undone" FROM "reconciliation_auto_outcomes"
        WHERE "organization_id" = $1 AND "bank_account_id" = $2 AND "created_at" >= now() - ($3::int * interval '1 day')`,
      [organizationId, bankAccountId, CALIBRATION_DAYS],
    );
    const calibration = calibrate(rows.map((row) => ({ score: Number(row.score), undone: !!row.undone })), configuredMin);
    return {
      bankAccountId,
      autoConfirm: account?.autoConfirm ?? company.autoConfirm,
      configuredMinScore: configuredMin,
      minScore: calibration.minScore,
      precision: calibration.precision,
      samples: calibration.samples,
      paused: !!account?.pausedAt,
      pausedAt: account?.pausedAt ?? null,
      pausedReason: account?.pausedReason ?? null,
      inherits: { autoConfirm: account?.autoConfirm == null, minScore: account?.minScore == null },
    };
  }

  /** Set one account's own settings (`null` inherits the company's), or resume it after a pause. */
  async updateAccountSettings(
    organizationId: string,
    bankAccountId: string,
    change: { autoConfirm?: boolean | null; minScore?: number | null; resume?: boolean },
    actorUserId: string,
  ) {
    const account = await this.dataSource.manager.findOne(BankAccount, { where: { id: bankAccountId, organizationId } });
    if (!account) throw new NotFoundError('reconciliation.bank_account_not_found');
    const current = await this.dataSource.manager.findOne(ReconciliationAccountSettings, { where: { organizationId, bankAccountId } });
    const minScore = change.minScore === undefined ? current?.minScore ?? null : change.minScore;
    if (minScore !== null && (minScore < DEFAULT_SAFE_SCORE - 5 || minScore > 100)) throw new BadRequestError('reconciliation.min_score_out_of_range');
    await this.dataSource.manager.save(
      this.dataSource.manager.create(ReconciliationAccountSettings, {
        organizationId,
        bankAccountId,
        autoConfirm: change.autoConfirm === undefined ? current?.autoConfirm ?? null : change.autoConfirm,
        minScore,
        pausedAt: change.resume ? null : current?.pausedAt ?? null,
        pausedReason: change.resume ? null : current?.pausedReason ?? null,
        updatedByUserId: actorUserId,
      }),
    );
    return this.effectiveSettings(organizationId, bankAccountId);
  }

  /**
   * Undo every match of a statement that was confirmed without a person. Each counts as undone,
   * so the account's threshold learns from it.
   */
  async undoAutomatic(statementId: string, organizationId: string, actorUserId: string): Promise<{ undone: number }> {
    const statement = await this.findStatement(statementId, organizationId);
    const outcomes = await this.dataSource.manager.find(ReconciliationAutoOutcome, {
      where: { organizationId, statementId: statement.id, undoneAt: IsNull() },
    });
    return this.unmatchMany(statement.id, outcomes.map((outcome) => outcome.matchId), organizationId, actorUserId);
  }

  /**
   * The account each unexplained bank line most likely belongs to, learned from how this company
   * booked the same kind of line before (see `bank-line-classifier.ts`). Only for lines with no
   * ledger line to match: those need an entry, and this says which account it would hit.
   */
  async categorySuggestions(statementId: string, organizationId: string) {
    const statement = await this.findStatement(statementId, organizationId);
    const suggestions = await this.suggestMatches(statementId, organizationId);
    const unexplained = new Set(suggestions.filter((suggestion) => suggestion.confidence === 'none').map((suggestion) => suggestion.bankTransactionId));
    if (!unexplained.size) return [];
    const bankAccount = await this.dataSource.manager.findOneByOrFail(BankAccount, { id: statement.bankAccountId });
    const history: Array<{ description: string; amount: string; account_id: string }> = await this.dataSource.query(
      `SELECT bt.description, (bt.credit - bt.debit) AS amount, other.account_id
         FROM reconciliation_matches m
         JOIN bank_transactions bt ON bt.match_id = m.id
         JOIN reconciliation_match_lines ml ON ml.match_id = m.id
         JOIN journal_entry_lines line ON line.id = ml.journal_entry_line_id
         JOIN journal_entries je ON je.id = line.journal_entry_id AND je.organization_id = m.organization_id
         JOIN journal_entry_lines other ON other.journal_entry_id = line.journal_entry_id AND other.id <> line.id
        WHERE m.organization_id = $1 AND m.origin IN ('MANUAL', 'RULE') AND other.account_id <> $2
        ORDER BY m.created_at DESC
        LIMIT 5000`,
      [organizationId, bankAccount.glAccountId],
    );
    const model = trainBankLineModel(history.map((row) => ({ description: row.description, amount: Number(row.amount), label: row.account_id })));
    const accounts = new Map(
      (
        await this.dataSource.manager.find(Account, {
          where: { organizationId, id: In([...new Set(history.map((row) => row.account_id))]) },
        })
      ).map((account) => [account.id, account]),
    );
    const out = [];
    for (const transaction of statement.transactions) {
      if (!unexplained.has(transaction.id)) continue;
      const [best] = predictBankLine(model, transaction.description, signedAmount(transaction));
      if (!best || best.probability < MIN_CATEGORY_PROBABILITY || best.support < MIN_CATEGORY_SUPPORT) continue;
      const account = accounts.get(best.label);
      if (!account) continue;
      out.push({
        bankTransactionId: transaction.id,
        accountId: account.id,
        accountCode: account.code,
        accountName: account.name,
        probability: Math.round(best.probability * 1000) / 1000,
        support: best.support,
        evidence: best.evidence,
      });
    }
    return out;
  }

  /**
   * Book an unexplained bank line to an account a person chose (usually the suggested one): the
   * entry the books were missing, matched to the line at once. Recorded as the person's decision,
   * with where the suggestion came from.
   */
  async applyCategory(
    statementId: string,
    transactionId: string,
    accountId: string,
    organizationId: string,
    actorUserId: string,
    suggested: { probability: number; suggestedAccountId: string } | null,
  ) {
    return this.dataSource.transaction(async (manager) => {
      await this.lockStatement(manager, statementId, organizationId);
      const statement = await manager.findOne(BankStatement, { where: { id: statementId, organizationId } });
      if (!statement) throw new NotFoundError('reconciliation.statement_not_found');
      if (statement.status === StatementStatus.RECONCILED) {
        throw new BadRequestError('reconciliation.statement_already_reconciled_reopen_before_changing');
      }
      const transaction = await manager.findOne(BankTransaction, { where: { id: transactionId, statementId: statement.id } });
      if (!transaction || transaction.status !== TransactionStatus.UNMATCHED) throw new BadRequestError('reconciliation.transaction_not_unmatched');
      const account = await manager.findOne(Account, { where: { id: accountId, organizationId } });
      if (!account) throw new NotFoundError('reconciliation.account_not_found');
      const bankAccount = await manager.findOneByOrFail(BankAccount, { id: statement.bankAccountId });
      if (account.id === bankAccount.glAccountId) throw new BadRequestError('reconciliation.category_is_bank_account');
      const line = await this.postMissingEntry(manager, statement, bankAccount, transaction, {
        targetAccountId: account.id,
        lineNarrative: { key: 'ledger.reconciliation.category_line', params: { account: account.name } },
        idempotencyKey: await this.generationKey(manager, `bank-category:${transaction.id}`, organizationId),
      }, organizationId, actorUserId);
      const match = await this.writeMatch(manager, {
        statement,
        organizationId,
        bankTransactionIds: [transaction.id],
        journalEntryLineIds: [line.id],
        origin: MatchOrigin.MANUAL,
        ruleId: null,
        actorUserId,
        notes: null,
      });
      if (suggested) {
        await recordAiProvenance(manager, {
          organizationId,
          entityType: 'reconciliation_match',
          entityId: match.id,
          source: 'AI_RECONCILIATION',
          userId: actorUserId,
          fields: suggested.suggestedAccountId === account.id ? { accepted: ['accountId'], edited: [] } : { accepted: [], edited: ['accountId'] },
          detail: { categorized: true, probability: suggested.probability, suggestedAccountId: suggested.suggestedAccountId },
        });
      }
      return { matchId: match.id };
    });
  }

  /**
   * What this company's people have matched before: the shape of a bank description (its words,
   * without amounts or numbers) → the accounts on the other side of the entries it was cleared
   * against. "TRANSFERENCIA CLARO" matched to telephone expense last month makes the entry that
   * hits telephone expense the likelier one this month.
   */
  private async learnedCounterparts(organizationId: string): Promise<Map<string, Set<string>>> {
    const rows: Array<{ description: string; account_id: string }> = await this.dataSource.query(
      `SELECT bt.description, other.account_id
         FROM reconciliation_matches m
         JOIN bank_transactions bt ON bt.match_id = m.id
         JOIN reconciliation_match_lines ml ON ml.match_id = m.id
         JOIN journal_entry_lines line ON line.id = ml.journal_entry_line_id
         JOIN journal_entries je ON je.id = line.journal_entry_id AND je.organization_id = m.organization_id
         JOIN journal_entry_lines other ON other.journal_entry_id = line.journal_entry_id AND other.id <> line.id
        WHERE m.organization_id = $1 AND m.origin IN ('MANUAL', 'RULE')
        ORDER BY m.created_at DESC
        LIMIT 5000`,
      [organizationId],
    );
    const learned = new Map<string, Set<string>>();
    for (const row of rows) {
      const signature = descriptionSignature(row.description);
      if (!signature) continue;
      if (!learned.has(signature)) learned.set(signature, new Set());
      learned.get(signature)!.add(row.account_id);
    }
    return learned;
  }

  /** For each candidate entry, the accounts on its other lines (the non-bank side). */
  private async entryCounterparts(organizationId: string, entryIds: string[], bankGlAccountId: string): Promise<Map<string, Set<string>>> {
    const map = new Map<string, Set<string>>();
    if (!entryIds.length) return map;
    const rows: Array<{ journal_entry_id: string; account_id: string }> = await this.dataSource.query(
      `SELECT line.journal_entry_id, line.account_id
         FROM journal_entry_lines line
         JOIN journal_entries je ON je.id = line.journal_entry_id
        WHERE je.organization_id = $1 AND line.journal_entry_id = ANY($2::uuid[]) AND line.account_id <> $3`,
      [organizationId, entryIds, bankGlAccountId],
    );
    for (const row of rows) {
      if (!map.has(row.journal_entry_id)) map.set(row.journal_entry_id, new Set());
      map.get(row.journal_entry_id)!.add(row.account_id);
    }
    return map;
  }

  /**
   * The proof.
   *
   * `starting_balance` and `ending_balance` were columns nothing read. Without them a reconciliation
   * is a list of matches with no statement to answer to: it can be entirely "done" while the
   * account is out by a movement neither side ever saw.
   */
  async summary(statementId: string, organizationId: string): Promise<ReconciliationSummary> {
    const statement = await this.findStatement(statementId, organizationId);
    const bankAccount = await this.dataSource.manager.findOneByOrFail(BankAccount, {
      id: statement.bankAccountId,
    });
    const ledger = await this.dataSource.manager.findOneBy(Ledger, {
      organizationId,
      isDefault: true,
    });
    if (!ledger) {
      throw new BadRequestError('reconciliation.no_default_ledger_has_configured_organization');
    }

    // Everything in this proof is in the ACCOUNT's currency, because that is what the statement is
    // in. The book balance therefore comes from the document-currency column for a foreign account
    // — `balanceOf` returns the books' currency, and subtracting a peso balance from a dollar
    // statement is what made a foreign account impossible to reconcile.
    const accountCurrency = statement.currencyCode || bankAccount.currencyCode;
    const isForeign = accountCurrency !== ledger.currency;

    const bookBalance = isForeign
      ? (
          await this.balances.foreignCurrencyBalancesAsOf({
            organizationId,
            ledgerId: ledger.id,
            accountIds: [bankAccount.glAccountId],
            asOf: statement.endDate,
            currencyCode: accountCurrency,
          })
        ).get(bankAccount.glAccountId) ?? 0
      : await this.balances.balanceOf(bankAccount.glAccountId, {
          organizationId,
          ledgerId: ledger.id,
          asOf: statement.endDate,
        });

    // In the books but not on the statement, up to the statement's closing date.
    const outstanding = await this.availableLedgerLines(
      this.dataSource.manager,
      organizationId,
      bankAccount.glAccountId,
      statement.startDate,
      statement.endDate,
      {
        onlyUpToEndDate: true,
        accountCurrency,
        baseCurrency: ledger.currency,
      },
    );
    const readable = outstanding.filter((line) => !line.amountUnavailable);
    const outstandingLedgerAmount = sumAmounts(readable.map((line) => line.amount));

    // On the statement but not in the books.
    const unrecorded = statement.transactions.filter(
      (transaction) => transaction.status === TransactionStatus.UNMATCHED,
    );
    const unrecordedStatementAmount = sumAmounts(unrecorded.map(signedAmount));

    const adjustedBankBalance = roundAmount(statement.endingBalance + outstandingLedgerAmount);
    const adjustedBookBalance = roundAmount(bookBalance + unrecordedStatementAmount);
    const difference = roundAmount(adjustedBookBalance - adjustedBankBalance);

    const movements = sumAmounts(
      statement.transactions
        .filter((transaction) => transaction.status !== TransactionStatus.EXCLUDED)
        .map(signedAmount),
    );
    const statementInternalDifference = roundAmount(
      statement.startingBalance + movements - statement.endingBalance,
    );

    return {
      statementId: statement.id,
      bankAccountId: statement.bankAccountId,
      startDate: statement.startDate,
      endDate: statement.endDate,
      status: statement.status,
      currencyCode: accountCurrency,
      baseCurrency: ledger.currency,
      statementEndingBalance: statement.endingBalance,
      bookBalance: roundAmount(bookBalance),
      outstandingLedgerAmount,
      outstandingLedgerCount: readable.length,
      unreadableLedgerCount: outstanding.length - readable.length,
      unrecordedStatementAmount,
      unrecordedStatementCount: unrecorded.length,
      adjustedBankBalance,
      adjustedBookBalance,
      difference,
      isReconciled: toCents(difference) === 0,
      statementIsInternallyConsistent: toCents(statementInternalDifference) === 0,
      statementInternalDifference,
    };
  }

  listMatches(statementId: string, organizationId: string): Promise<ReconciliationMatch[]> {
    return this.dataSource.manager.find(ReconciliationMatch, {
      where: { statementId, organizationId },
      relations: ['transactions', 'lines'],
      order: { createdAt: 'ASC' },
    });
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Matching
  // ───────────────────────────────────────────────────────────────────────────

  /**
   * Clear a group of statement lines against a group of ledger lines.
   *
   * Every id is re-read under the tenant before anything is written. The old implementation loaded
   * the ledger line by id alone and set `isReconciled` on it, so a caller from one tenant could
   * mark another tenant's ledger line reconciled by guessing — or enumerating — a uuid.
   */
  async confirmMatch(
    dto: ConfirmMatchDto,
    organizationId: string,
    actorUserId: string,
  ): Promise<ReconciliationMatch> {
    return this.dataSource.transaction(async (manager) => {
      await this.lockStatement(manager, dto.statementId, organizationId);
      const statement = await manager.findOne(BankStatement, {
        where: { id: dto.statementId, organizationId },
      });
      if (!statement) throw new NotFoundError('reconciliation.statement_not_found');
      if (statement.status === StatementStatus.RECONCILED) {
        throw new BadRequestError('reconciliation.statement_already_reconciled_reopen_before_changing');
      }

      return this.writeMatch(manager, {
        statement,
        organizationId,
        bankTransactionIds: dto.bankTransactionIds,
        journalEntryLineIds: dto.journalEntryLineIds,
        origin: MatchOrigin.MANUAL,
        ruleId: null,
        actorUserId,
        notes: dto.notes ?? null,
      });
    });
  }

  /** Undo a match. Both sides go back to being outstanding items. */
  async unmatch(matchId: string, organizationId: string, actorUserId: string | null = null): Promise<void> {
    const owner = await this.dataSource.manager.findOne(ReconciliationMatch, { where: { id: matchId, organizationId }, select: ['id', 'statementId'] });
    const { undone } = owner ? await this.unmatchMany(owner.statementId, [matchId], organizationId, actorUserId) : { undone: 0 };
    if (!undone) throw new NotFoundError('reconciliation.match_does_not_exist_does_not');
  }

  /**
   * Undo these matches of a statement, all of them or none: what one action made, taken back by the
   * notice that announced it. «Undo what was automatic» was the only way back, and it is another
   * thing: it leaves what a person confirmed together, and takes what an earlier import had matched
   * (auditoría V-31). One already undone on its own is not an obstacle to undoing the rest.
   */
  async unmatchMany(statementId: string, matchIds: string[], organizationId: string, actorUserId: string | null): Promise<{ undone: number }> {
    return this.dataSource.transaction(async (manager) => {
      await this.lockStatement(manager, statementId, organizationId);
      const statement = await manager.findOne(BankStatement, { where: { id: statementId, organizationId } });
      if (!statement) throw new NotFoundError('reconciliation.statement_not_found');
      if (statement.status === StatementStatus.RECONCILED) {
        throw new BadRequestError('reconciliation.statement_already_reconciled_reopen_before_changing');
      }
      const matches = matchIds.length
        ? await manager.find(ReconciliationMatch, { where: { id: In(matchIds), statementId, organizationId }, relations: ['lines'] })
        : [];
      for (const match of matches) await this.unmatchIn(manager, match, organizationId, actorUserId);
      return { undone: matches.length };
    });
  }

  private async unmatchIn(manager: EntityManager, match: ReconciliationMatch, organizationId: string, actorUserId: string | null): Promise<void> {
    const lineIds = match.lines.map((line) => line.journalEntryLineId);
    await this.journalQuery.unmarkLinesReconciled(lineIds, manager);

    // A match created by categorising a bank line (or by a rule) POSTED its own entry — the bank
    // fee, the interest. Undoing the match without undoing that entry left the expense booked
    // with nothing behind it; categorising again booked it twice (audit 2026-10-31, REC-05).
    // The entries this reconciliation generated are reversed with the match.
    const generated: Array<{ id: string }> = lineIds.length
      ? await manager.query(
          `SELECT DISTINCT e."id"
             FROM "journal_entry_lines" l
             JOIN "journal_entries" e ON e."id" = l."journal_entry_id"
            WHERE l."id" = ANY($1::uuid[])
              AND e."organization_id" = $2
              AND e."system_reason" LIKE 'bank-reconciliation:%'
              AND e."status" = 'Posted'
              AND NOT e."is_reversed"`,
          [lineIds, organizationId],
        )
      : [];
    for (const entry of generated) {
      await this.posting.createSystemReversal(
        entry.id,
        organizationId,
        {
          reversalDate: toIsoDate(new Date()),
          reason: 'Conciliación deshecha: se revierte el asiento que generó',
        },
        manager,
        { actorUserId, module: ModuleSlug.GL, systemReason: 'bank-reconciliation-undo' },
      );
    }
    await manager.update(
      BankTransaction,
      { matchId: match.id },
      { status: TransactionStatus.UNMATCHED, matchId: null },
    );
    await manager.delete(ReconciliationMatchLine, { matchId: match.id });
    await manager.delete(ReconciliationMatch, { id: match.id });

    // A match confirmed without a person and undone by one: the account learns from it, and
    // stops confirming on its own if that keeps happening.
    const outcome = await manager.findOne(ReconciliationAutoOutcome, { where: { organizationId, matchId: match.id } });
    if (outcome && !outcome.undoneAt) {
      outcome.undoneAt = new Date();
      outcome.undoneByUserId = actorUserId;
      await manager.save(outcome);
      const rows: Array<{ score: number; undone: boolean }> = await manager.query(
        `SELECT "score", ("undone_at" IS NOT NULL) AS "undone" FROM "reconciliation_auto_outcomes"
          WHERE "organization_id" = $1 AND "bank_account_id" = $2 AND "created_at" >= now() - ($3::int * interval '1 day')`,
        [organizationId, outcome.bankAccountId, CALIBRATION_DAYS],
      );
      if (calibrate(rows.map((row) => ({ score: Number(row.score), undone: !!row.undone })), DEFAULT_SAFE_SCORE).pause) {
        await manager.query(
          `INSERT INTO "reconciliation_account_settings" ("organization_id", "bank_account_id", "paused_at", "paused_reason", "updated_at")
           VALUES ($1, $2, now(), 'undo_rate', now())
           ON CONFLICT ("organization_id", "bank_account_id")
           DO UPDATE SET "paused_at" = COALESCE("reconciliation_account_settings"."paused_at", now()), "paused_reason" = 'undo_rate', "updated_at" = now()`,
          [organizationId, outcome.bankAccountId],
        );
      }
    }
  }

  /**
   * Set a statement line aside.
   *
   * A reason is required: a closed statement whose proof depends on a line somebody dropped has to
   * say who dropped it and why.
   */
  async excludeTransaction(
    transactionId: string,
    dto: ExcludeTransactionDto,
    organizationId: string,
  ): Promise<BankTransaction> {
    return this.dataSource.transaction(async (manager) => {
      const [owner] = await manager.query(
        `SELECT t."statement_id" FROM "bank_transactions" t
           JOIN "bank_statements" s ON s."id" = t."statement_id"
          WHERE t."id" = $1 AND s."organization_id" = $2`,
        [transactionId, organizationId],
      );
      if (owner?.statement_id) await this.lockStatement(manager, owner.statement_id, organizationId);
      const transaction = await manager.findOne(BankTransaction, {
        where: { id: transactionId, statement: { organizationId } },
        relations: ['statement'],
      });
      if (!transaction) {
        throw new NotFoundError('reconciliation.bank_movement_does_not_exist_does');
      }
      if (transaction.statement.status === StatementStatus.RECONCILED) {
        throw new BadRequestError('reconciliation.statement_already_reconciled_reopen_before_changing');
      }
      if (transaction.status === TransactionStatus.MATCHED) {
        throw new BadRequestError('reconciliation.bank_movement_id_already_matched_set', { id: transaction.id });
      }

      transaction.status = TransactionStatus.EXCLUDED;
      transaction.exclusionReason = dto.reason;
      return manager.save(transaction);
    });
  }

  /**
   * Close the statement.
   *
   * Only from a difference of zero. This is the step the module never had: matches could be
   * recorded indefinitely and nothing ever asserted that the account agreed with the bank.
   */
  async closeStatement(
    statementId: string,
    organizationId: string,
    actorUserId: string,
  ): Promise<BankStatement> {
    // Closing is a decision about a state: the statement is locked for the whole decision, and
    // every change to its matches takes the same lock (lockStatement), so an unmatch or a new
    // match cannot land between the proof and the seal (audit 2026-10-31, REC-04).
    return this.dataSource.transaction(async (manager) => {
      await this.lockStatement(manager, statementId, organizationId);
      return this.closeLocked(manager, statementId, organizationId, actorUserId);
    });
  }

  private async closeLocked(
    manager: EntityManager,
    statementId: string,
    organizationId: string,
    actorUserId: string,
  ): Promise<BankStatement> {
    const summary = await this.summary(statementId, organizationId);
    if (summary.status === StatementStatus.RECONCILED) {
      throw new BadRequestError('reconciliation.statement_already_reconciled_reopen_before_changing');
    }
    if (summary.status !== StatementStatus.IMPORTED) {
      throw new BadRequestError('reconciliation.statement_did_not_import_successfully_cannot');
    }
    if (!summary.statementIsInternallyConsistent) {
      throw new BadRequestError('reconciliation.statement_does_not_add_up_opening', {
        difference: summary.statementInternalDifference,
      });
    }
    if (summary.unrecordedStatementCount > 0) {
      throw new BadRequestError('reconciliation.count_bank_movements_still_neither_matched', {
        count: summary.unrecordedStatementCount,
      });
    }
    if (!summary.isReconciled) {
      throw new BadRequestError('reconciliation.reconciliation_does_not_balance_difference_remains', {
        difference: summary.difference,
      });
    }

    const statement = await manager.findOneByOrFail(BankStatement, {
      id: statementId,
      organizationId,
    });
    statement.status = StatementStatus.RECONCILED;
    statement.reconciledAt = new Date();
    statement.reconciledByUserId = actorUserId;
    return manager.save(statement);
  }

  /**
   * Serialises every change to one statement's reconciliation: matching, unmatching, categorising,
   * excluding, applying rules, closing and reopening all take this row lock first.
   */
  private async lockStatement(manager: EntityManager, statementId: string, organizationId: string): Promise<void> {
    await manager.query(
      `SELECT "id" FROM "bank_statements" WHERE "id" = $1 AND "organization_id" = $2 FOR UPDATE`,
      [statementId, organizationId],
    );
  }

  /**
   * Reopen a reconciled statement.
   *
   * ## What this used to erase
   *
   * It set `reconciledAt` and `reconciledByUserId` back to null. Those two columns were the entire
   * record that the statement had ever been reconciled and who signed it off — and no audit row
   * was written anywhere either, so reopening a closed reconciliation left no trace of the closing
   * or of the reopening. Undoing a control by deleting the evidence that the control was ever
   * applied is precisely the pattern an external auditor tests for.
   *
   * The closing details now stay. The reopening is recorded beside them, with its author, its time
   * and its reason, and the reason is required: reversing a control without stating why is not a
   * decision anybody can review later.
   */
  async reopenStatement(
    statementId: string,
    organizationId: string,
    actorUserId: string,
    reason: string,
  ): Promise<BankStatement> {
    const statement = await this.statements.findOne({
      where: { id: statementId, organizationId },
    });
    if (!statement) throw new NotFoundError('reconciliation.statement_not_found');
    if (statement.status !== StatementStatus.RECONCILED) {
      throw new BadRequestError('reconciliation.statement_not_reconciled');
    }
    if (!reason?.trim()) {
      throw new BadRequestError('reconciliation.reopening_closed_reconciliation_requires_stated_reason');
    }

    statement.status = StatementStatus.IMPORTED;
    statement.reopenedAt = new Date();
    statement.reopenedByUserId = actorUserId;
    statement.reopenReason = reason.trim();
    return this.statements.save(statement);
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Rules
  // ───────────────────────────────────────────────────────────────────────────

  listRules(organizationId: string): Promise<ReconciliationRule[]> {
    return this.rules.find({
      where: { organizationId },
      order: { priority: 'ASC', createdAt: 'ASC' },
    });
  }

  async createRule(
    dto: CreateReconciliationRuleDto,
    organizationId: string,
  ): Promise<ReconciliationRule> {
    await this.validateRule(dto, organizationId);
    return this.rules.save(
      this.rules.create({
        organizationId,
        name: dto.name,
        conditionField: dto.conditionField,
        conditionOperator: dto.conditionOperator,
        conditionValue: dto.conditionValue,
        direction: dto.direction ?? RuleDirection.ANY,
        amountMin: dto.amountMin ?? null,
        amountMax: dto.amountMax ?? null,
        action: dto.action ?? RuleAction.MATCH_EXISTING,
        targetAccountId: dto.targetAccountId ?? null,
        priority: dto.priority ?? 100,
        isActive: dto.isActive ?? true,
      }),
    );
  }

  async updateRule(
    id: string,
    dto: UpdateReconciliationRuleDto,
    organizationId: string,
  ): Promise<ReconciliationRule> {
    const rule = await this.rules.findOne({ where: { id, organizationId } });
    if (!rule) throw new NotFoundError('reconciliation.reconciliation_rule_does_not_exist_does');

    const merged = { ...rule, ...dto };
    await this.validateRule(merged, organizationId);

    if (dto.name !== undefined) rule.name = dto.name;
    if (dto.conditionField !== undefined) rule.conditionField = dto.conditionField;
    if (dto.conditionOperator !== undefined) rule.conditionOperator = dto.conditionOperator;
    if (dto.conditionValue !== undefined) rule.conditionValue = dto.conditionValue;
    if (dto.direction !== undefined) rule.direction = dto.direction;
    if (dto.amountMin !== undefined) rule.amountMin = dto.amountMin;
    if (dto.amountMax !== undefined) rule.amountMax = dto.amountMax;
    if (dto.action !== undefined) rule.action = dto.action;
    if (dto.targetAccountId !== undefined) rule.targetAccountId = dto.targetAccountId;
    if (dto.priority !== undefined) rule.priority = dto.priority;
    if (dto.isActive !== undefined) rule.isActive = dto.isActive;

    return this.rules.save(rule);
  }

  async deleteRule(id: string, organizationId: string): Promise<void> {
    const result = await this.rules.delete({ id, organizationId });
    if (!result.affected) throw new NotFoundError('reconciliation.reconciliation_rule_does_not_exist_does');
  }

  /**
   * Run the tenant's rules over a statement.
   *
   * A `MATCH_EXISTING` rule clears against a ledger line that already exists — never by posting
   * one. A `CREATE_ENTRY` rule posts the entry the books are missing, and **only** when the matcher
   * found no candidate at all: that is what keeps a rule from duplicating a movement the ledger
   * already carries, which is precisely what the previous implementation did on every match.
   */
  async applyRules(
    statementId: string,
    organizationId: string,
    actorUserId: string,
  ): Promise<{ matched: number; created: number; matchIds: string[] }> {
    return this.dataSource.transaction(async (manager) => {
      await this.lockStatement(manager, statementId, organizationId);
      const statement = await manager.findOne(BankStatement, {
        where: { id: statementId, organizationId },
        relations: ['transactions'],
      });
      if (!statement) throw new NotFoundError('reconciliation.statement_not_found');
      if (statement.status === StatementStatus.RECONCILED) {
        throw new BadRequestError('reconciliation.statement_already_reconciled_reopen_before_changing');
      }

      const bankAccount = await manager.findOneByOrFail(BankAccount, {
        id: statement.bankAccountId,
      });
      const rules = await this.activeRules(manager, organizationId);
      // An account people paused (they kept undoing what was matched without them) gets no
      // matching on its own here either: everything waits for a person.
      const paused = !!(await manager.findOne(ReconciliationAccountSettings, { where: { organizationId, bankAccountId: statement.bankAccountId } }))?.pausedAt;

      let matched = 0;
      let created = 0;
      const matchIds: string[] = [];

      for (const transaction of statement.transactions) {
        if (transaction.status !== TransactionStatus.UNMATCHED) continue;

        const amount = signedAmount(transaction);
        const available = await this.availableLedgerLines(
          manager,
          organizationId,
          bankAccount.glAccountId,
          statement.startDate,
          statement.endDate,
        );

        // A single unambiguous counterpart: same amount, inside the window, one candidate only.
        // Anything less certain is left for a person, which is why `suggestMatches` exists.
        const exact = available.filter((line) => toCents(line.amount) === toCents(amount));
        if (exact.length === 1 && !paused) {
          const match = await this.writeMatch(manager, {
            statement,
            organizationId,
            bankTransactionIds: [transaction.id],
            journalEntryLineIds: [exact[0].id],
            origin: MatchOrigin.AUTOMATIC,
            ruleId: null,
            actorUserId,
            notes: null,
          });
          await this.recordAutomatic(manager, organizationId, statement, match.id, 100, transaction.id);
          matchIds.push(match.id);
          matched += 1;
          continue;
        }

        const rule = rules.find((candidate) => this.ruleMatches(candidate, transaction));
        if (!rule) continue;

        if (rule.action === RuleAction.MATCH_EXISTING) {
          const byRule = exact.length === 1 ? exact : [];
          if (byRule.length === 1) {
            const match = await this.writeMatch(manager, {
              statement,
              organizationId,
              bankTransactionIds: [transaction.id],
              journalEntryLineIds: [byRule[0].id],
              origin: MatchOrigin.RULE,
              ruleId: rule.id,
              actorUserId,
              notes: null,
            });
            matchIds.push(match.id);
            matched += 1;
          }
          continue;
        }

        // CREATE_ENTRY, and only with nothing to match: the books really are missing this.
        if (available.some((line) => toCents(line.amount) === toCents(amount))) continue;
        if (!rule.targetAccountId) continue;

        const line = await this.postMissingEntry(
          manager,
          statement,
          bankAccount,
          transaction,
          {
            targetAccountId: rule.targetAccountId,
            lineNarrative: { key: 'ledger.reconciliation.rule_line', params: { rule: rule.name } },
            // One rule-created entry per statement line, however many times the rules are re-run.
            idempotencyKey: await this.generationKey(manager, `bank-rule:${transaction.id}`, organizationId),
          },
          organizationId,
          actorUserId,
        );
        const match = await this.writeMatch(manager, {
          statement,
          organizationId,
          bankTransactionIds: [transaction.id],
          journalEntryLineIds: [line.id],
          origin: MatchOrigin.RULE,
          ruleId: rule.id,
          actorUserId,
          notes: null,
        });
        matchIds.push(match.id);
        created += 1;
      }

      return { matched, created, matchIds };
    });
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Internals
  // ───────────────────────────────────────────────────────────────────────────

  private async writeMatch(
    manager: EntityManager,
    input: {
      statement: BankStatement;
      organizationId: string;
      bankTransactionIds: string[];
      journalEntryLineIds: string[];
      origin: MatchOrigin;
      ruleId: string | null;
      /** Null for a match the system confirmed on its own (`AUTOMATIC`). */
      actorUserId: string | null;
      notes: string | null;
    },
  ): Promise<ReconciliationMatch> {
    const {
      statement,
      organizationId,
      bankTransactionIds,
      journalEntryLineIds,
      origin,
      ruleId,
      actorUserId,
      notes,
    } = input;

    if (bankTransactionIds.length === 0 || journalEntryLineIds.length === 0) {
      throw new BadRequestError('reconciliation.match_needs_least_one_bank_movement');
    }
    if (new Set(bankTransactionIds).size !== bankTransactionIds.length) {
      throw new BadRequestError('reconciliation.bank_movement_appears_twice_same_match');
    }
    if (new Set(journalEntryLineIds).size !== journalEntryLineIds.length) {
      throw new BadRequestError('reconciliation.ledger_line_appears_twice_same_match');
    }

    // Statement lines: they must belong to this statement, which belongs to this tenant.
    const transactions = await manager.find(BankTransaction, {
      where: { id: In(bankTransactionIds), statementId: statement.id },
    });
    if (transactions.length !== bankTransactionIds.length) {
      throw new BadRequestError('reconciliation.bank_movement_does_not_exist_does');
    }
    const alreadyUsed = transactions.find(
      (transaction) => transaction.status !== TransactionStatus.UNMATCHED,
    );
    if (alreadyUsed) {
      throw new BadRequestError('reconciliation.bank_movement_id_already_matched_set', {
        id: alreadyUsed.id,
      });
    }

    const bankAccount = await manager.findOneByOrFail(BankAccount, {
      id: statement.bankAccountId,
    });

    // Ledger lines: scoped by tenant through the entry, restricted to the account this statement
    // belongs to, and to entries that are actually in the ledger.
    const lineRows = await this.journalQuery.getEntryLinesForMatching({
      lineIds: journalEntryLineIds,
      organizationId,
      glAccountId: bankAccount.glAccountId,
      manager,
    });

    if (lineRows.length !== journalEntryLineIds.length) {
      throw new BadRequestError('reconciliation.ledger_line_does_not_exist_not');
    }
    const alreadyReconciled = lineRows.find((line) => line.isReconciled);
    if (alreadyReconciled) {
      throw new BadRequestError('reconciliation.ledger_line_id_already_reconciled', {
        id: alreadyReconciled.id,
      });
    }

    // ── The two sides, in the same currency ─────────────────────────────────
    //
    // Both in the BANK ACCOUNT's currency. This compared `signedAmount(transaction)` — the
    // statement, in the account's currency — against `line.debit − line.credit`, which is the
    // LEDGER's. On a domestic account the two coincide and nothing was visibly wrong; on a foreign
    // one no match could ever balance, so `closeStatement` was unreachable and the account could
    // not be reconciled at all.
    const ledger = await manager.findOneByOrFail(Ledger, { organizationId, isDefault: true });
    const accountCurrency = statement.currencyCode || bankAccount.currencyCode;
    const isForeign = accountCurrency !== ledger.currency;

    const valuationRows = await this.journalQuery.getValuationsForLines(
      journalEntryLineIds,
      ledger.id,
      manager,
    );
    const baseByLine = new Map(
      valuationRows.map((v) => [v.journalEntryLineId, roundAmount(v.debit - v.credit)]),
    );

    const ledgerAmounts = lineRows.map((line) => {
      const base = baseByLine.get(line.id) ?? 0;
      if (!isForeign) return { line, inAccountCurrency: base, inBaseCurrency: base };

      if (
        line.currencyCode !== accountCurrency ||
        (line.foreignCurrencyDebit === null && line.foreignCurrencyCredit === null)
      ) {
        // Refused, not guessed. The posting did not record what the movement was in the account's
        // own currency, and deriving it from today's rate would produce a different answer every
        // day — which is not a reconciliation, it is a coincidence.
        throw new BadRequestError('reconciliation.line_has_no_amount_account_currency', {
          id: line.id,
          currency: accountCurrency,
        });
      }
      return {
        line,
        inAccountCurrency: roundAmount(
          (line.foreignCurrencyDebit ?? 0) - (line.foreignCurrencyCredit ?? 0),
        ),
        inBaseCurrency: base,
      };
    });

    const bankSide = sumInCurrency(transactions.map(signedAmount), accountCurrency);
    const ledgerSide = sumInCurrency(
      ledgerAmounts.map((entry) => entry.inAccountCurrency),
      accountCurrency,
    );
    if (toMinorUnits(bankSide, accountCurrency) !== toMinorUnits(ledgerSide, accountCurrency)) {
      throw new BadRequestError('reconciliation.bank_movements_total_bank_ledger_lines', {
        bank: bankSide,
        ledger: ledgerSide,
        currency: accountCurrency,
      });
    }

    const match = await manager.save(
      manager.create(ReconciliationMatch, {
        organizationId,
        statementId: statement.id,
        amount: bankSide,
        origin,
        ruleId,
        matchedByUserId: actorUserId,
        notes,
      }),
    );

    await manager.save(
      lineRows.map((line) =>
        manager.create(ReconciliationMatchLine, {
          matchId: match.id,
          journalEntryLineId: line.id,
        }),
      ),
    );

    await this.journalQuery.markLinesReconciled(lineRows.map((line) => line.id), manager);
    await manager.update(
      BankTransaction,
      { id: In(transactions.map((transaction) => transaction.id)) },
      { status: TransactionStatus.MATCHED, matchId: match.id },
    );

    return match;
  }

  /** Ledger lines on the account that no match has claimed. */
  /**
   * Ledger lines on the bank's control account that are still outstanding.
   *
   * ## Two currencies, stated explicitly
   *
   * `amount` is in the **bank account's** currency, because that is what the statement is in and
   * what a match has to agree with. `amountInBaseCurrency` is the same movement in the books'
   * currency, which is what a realised exchange difference is measured against.
   *
   * For a domestic account the two are the same number. For a foreign one they are not, and the
   * previous implementation returned only the base-currency figure and compared it directly with
   * the statement: no match on a dollar account in a peso-based tenant could ever balance, so
   * `closeStatement` was unreachable for every such account.
   *
   * ## And one source, not two
   *
   * The base amount comes from the line's **valuation**, not from `line.debit`/`line.credit`.
   * `summary` gets `bookBalance` from `AccountBalancesService`, which sums valuations; this method
   * used to sum the line columns. They are the same number today only because nothing writes them
   * differently — and a multi-GAAP mapping rule does exactly that. Two sources for one figure is
   * how a reconciliation difference becomes impossible to close.
   */
  private async availableLedgerLines(
    manager: EntityManager,
    organizationId: string,
    glAccountId: string,
    startDate: string,
    endDate: string,
    options: { onlyUpToEndDate?: boolean; accountCurrency?: string; baseCurrency?: string } = {},
  ): Promise<OutstandingLedgerLine[]> {
    const from = options.onlyUpToEndDate
      ? null
      : toIsoDate(subDays(new Date(`${startDate}T00:00:00Z`), CANDIDATE_WINDOW_DAYS));
    const to = options.onlyUpToEndDate
      ? endDate
      : toIsoDate(addDays(new Date(`${endDate}T00:00:00Z`), CANDIDATE_WINDOW_DAYS));

    const ledger = await manager.findOneByOrFail(Ledger, { organizationId, isDefault: true });
    const baseCurrency = options.baseCurrency ?? ledger.currency;
    const accountCurrency = options.accountCurrency ?? baseCurrency;
    const isForeign = accountCurrency !== baseCurrency;

    const rows = await this.journalQuery.getOutstandingLedgerLines({
      organizationId,
      glAccountId,
      ledgerId: ledger.id,
      from,
      to,
      manager,
    });

    return rows.map((row) => {
      const amountInBaseCurrency = roundAmount(row.baseDebit - row.baseCredit);

      if (!isForeign) {
        return {
          id: row.id,
          journalEntryId: row.journalEntryId,
          entryNumber: row.entryNumber,
          date: row.date,
          description: row.description,
          descriptionKey: row.descriptionKey,
          descriptionParams: row.descriptionParams,
          amount: amountInBaseCurrency,
          amountInBaseCurrency,
          amountUnavailable: false,
        };
      }

      // A foreign account's movement is only knowable in its own currency if the posting recorded
      // it. Entries made before per-line currency existed did not, and there is nothing to derive
      // it from — dividing the base amount by today's rate would invent a different number every
      // day. Such a line is surfaced as unavailable rather than guessed at, which is what lets the
      // operator see WHY it cannot be matched instead of wondering where it went.
      const hasDocumentAmount =
        row.lineCurrency === accountCurrency &&
        (row.foreignDebit !== null || row.foreignCredit !== null);

      return {
        id: row.id,
        journalEntryId: row.journalEntryId,
        entryNumber: row.entryNumber,
        date: row.date,
        description: row.description,
        descriptionKey: row.descriptionKey,
        descriptionParams: row.descriptionParams,
        amount: hasDocumentAmount
          ? roundAmount((row.foreignDebit ?? 0) - (row.foreignCredit ?? 0))
          : 0,
        amountInBaseCurrency,
        amountUnavailable: !hasDocumentAmount,
      };
    });
  }

  private activeRules(
    manager: EntityManager,
    organizationId: string,
  ): Promise<ReconciliationRule[]> {
    return manager.find(ReconciliationRule, {
      where: { organizationId, isActive: true },
      order: { priority: 'ASC', createdAt: 'ASC' },
    });
  }

  private ruleMatches(rule: ReconciliationRule, transaction: BankTransaction): boolean {
    const amount = signedAmount(transaction);
    const magnitude = Math.abs(amount);

    if (rule.direction === RuleDirection.MONEY_IN && amount <= 0) return false;
    if (rule.direction === RuleDirection.MONEY_OUT && amount >= 0) return false;
    if (rule.amountMin !== null && magnitude < rule.amountMin) return false;
    if (rule.amountMax !== null && magnitude > rule.amountMax) return false;

    const subject =
      rule.conditionField === RuleConditionField.DESCRIPTION
        ? transaction.description
        : rule.conditionField === RuleConditionField.REFERENCE
          ? (transaction.reference ?? '')
          : magnitude.toFixed(2);

    const haystack = subject.toLocaleLowerCase();
    const needle = rule.conditionValue.toLocaleLowerCase();

    switch (rule.conditionOperator) {
      case RuleConditionOperator.CONTAINS:
        return haystack.includes(needle);
      case RuleConditionOperator.EQUALS:
        return haystack === needle;
      case RuleConditionOperator.STARTS_WITH:
        return haystack.startsWith(needle);
      case RuleConditionOperator.ENDS_WITH:
        return haystack.endsWith(needle);
      default:
        return false;
    }
  }

  private async validateRule(
    rule: {
      action?: RuleAction;
      targetAccountId?: string | null;
      amountMin?: number | null;
      amountMax?: number | null;
    },
    organizationId: string,
  ): Promise<void> {
    const action = rule.action ?? RuleAction.MATCH_EXISTING;
    if (action === RuleAction.CREATE_ENTRY) {
      if (!rule.targetAccountId) {
        throw new BadRequestError('reconciliation.rule_creates_entries_must_name_target');
      }
      const account = await this.dataSource.manager.findOneBy(Account, {
        id: rule.targetAccountId,
        organizationId,
      });
      if (!account) throw new BadRequestError('reconciliation.rule_target_account_does_not_exist');
      if (!account.isPostable) {
        throw new BadRequestError('reconciliation.rule_target_account_summary_account_cannot');
      }
    }
    if (
      rule.amountMin !== null &&
      rule.amountMin !== undefined &&
      rule.amountMax !== null &&
      rule.amountMax !== undefined &&
      rule.amountMin > rule.amountMax
    ) {
      throw new BadRequestError('reconciliation.rule_minimum_amount_greater_than_maximum');
    }
  }

  /** The entry the books were missing — a bank charge, interest credited, a transaction tax. */
  private async postMissingEntry(
    manager: EntityManager,
    statement: BankStatement,
    bankAccount: BankAccount,
    transaction: BankTransaction,
    target: { targetAccountId: string; lineNarrative: { key: string; params: Record<string, NarrativeInput> }; idempotencyKey: string },
    organizationId: string,
    actorUserId: string,
  ): Promise<{ id: string }> {
    const ledger = await manager.findOneBy(Ledger, { organizationId, isDefault: true });
    if (!ledger) {
      throw new BadRequestError('reconciliation.no_default_ledger_has_configured_organization');
    }
    const journal = await manager.findOneBy(Journal, { organizationId, code: SYSTEM_JOURNALS.reconciliation.code });
    if (!journal) {
      throw new BadRequestError('reconciliation.reconciliation_journal_concil_not_found');
    }

    const words = await this.narrative.describeAll(manager, organizationId, {
      header: {
        key: 'ledger.reconciliation.entry',
        params: { description: transaction.description },
      },
      rule: target.lineNarrative,
    });

    const entry = await this.posting.createWithManager(
      manager,
      {
        date: transaction.date,
        ...described(words.header),
        journalId: journal.id,
        // The account's own currency when it is not the books': the entry converts at the day's
        // rate and keeps the document amount, so the line can be matched against the statement and
        // revalued at the close. Posting a dollar bank charge as though it were pesos is how a
        // foreign cash account drifts.
        currencyCode: statement.currencyCode || bankAccount.currencyCode,
        lines: [
          {
            accountId: bankAccount.glAccountId,
            debit: transaction.debit,
            credit: transaction.credit,
            description: transaction.description,
          },
          {
            accountId: target.targetAccountId,
            debit: transaction.credit,
            credit: transaction.debit,
            description: words.rule,
          },
        ],
      } as CreateJournalEntryDto,
      organizationId,
      {
        actorUserId,
        systemReason: `bank-reconciliation:${statement.id}`,
        // One entry per statement line, however many times it is asked for (see the caller's key).
        idempotencyKey: target.idempotencyKey,
      },
    );

    const line = entry.lines?.find((candidate) => candidate.accountId === bankAccount.glAccountId);
    if (!line) {
      throw new BadRequestError('reconciliation.entry_rule_generated_does_not_contain');
    }
    return { id: line.id };
  }
  /**
   * An idempotency key for an entry generated from a bank line, aware of earlier generations.
   *
   * The key makes a retried categorisation reuse its entry. After an undo reversed that entry, the
   * same key would hand the reversed entry back; the generation suffix (how many reversed
   * generations exist) makes the next categorisation a new intention.
   */
  private async generationKey(manager: EntityManager, base: string, organizationId: string): Promise<string> {
    const [{ reversed }] = await manager.query(
      `SELECT COUNT(*)::int AS reversed FROM "journal_entries"
        WHERE "organization_id" = $1 AND ("idempotency_key" = $2 OR "idempotency_key" LIKE $2 || ':%')
          AND "is_reversed"`,
      [organizationId, base],
    );
    return reversed > 0 ? `${base}:${reversed}` : base;
  }

}

/**
 * Subsets of ledger lines that add up to one statement line.
 *
 * Bounded twice over: only lines on the same side of the account and within a week of the statement
 * line are considered, and at most `SUBSET_SEARCH_LIMIT` of them, so the enumeration is 2^8 in the
 * worst case rather than 2^n over an account's whole history.
 */
function findSubsetsSummingTo(
  lines: { id: string; date: string; amount: number }[],
  target: number,
  transactionDate: string,
): MatchCandidateGroup[] {
  const targetCents = toCents(target);
  if (targetCents === 0) return [];

  const sameSide = lines
    .filter((line) => {
      const cents = toCents(line.amount);
      if (cents === 0) return false;
      if (Math.sign(cents) !== Math.sign(targetCents)) return false;
      if (Math.abs(cents) > Math.abs(targetCents)) return false;
      const days = Math.abs(
        (Date.parse(`${line.date}T00:00:00Z`) - Date.parse(`${transactionDate}T00:00:00Z`)) /
          86_400_000,
      );
      return days <= 7;
    })
    .sort((a, b) => Math.abs(toCents(b.amount)) - Math.abs(toCents(a.amount)))
    .slice(0, SUBSET_SEARCH_LIMIT);

  const found: MatchCandidateGroup[] = [];
  const total = 1 << sameSide.length;

  for (let mask = 1; mask < total && found.length < SUBSET_MAX_SUGGESTIONS; mask++) {
    // A single line is a plain candidate, not a group; the caller already looked for those.
    if ((mask & (mask - 1)) === 0) continue;

    let sum = 0;
    const ids: string[] = [];
    for (let index = 0; index < sameSide.length; index++) {
      if (mask & (1 << index)) {
        sum += toCents(sameSide[index].amount);
        ids.push(sameSide[index].id);
      }
    }
    if (sum !== targetCents) continue;

    found.push({
      journalEntryLineIds: ids,
      amount: roundAmount(sum / 100),
      // Below any exact single-line match: a person should confirm a grouping.
      score: Math.max(40, 70 - (ids.length - 2) * 10),
    });
  }

  return found;
}

/** Positive into the account, negative out of it. */
/**
 * The statement's period and balances: what the caller sent, else what the file states. A file
 * that states them and a caller who sent different ones disagree about the same document, and the
 * import stops rather than pick one.
 */
function statementPeriod(dto: UploadStatementDto, file: ParsedBankFile | null) {
  const pick = <T>(sent: T | undefined, stated: T | null | undefined, field: string): T => {
    if (sent !== undefined && sent !== null && stated !== undefined && stated !== null && sent !== stated) {
      throw new BadRequestError('reconciliation.statement_disagrees_with_file', { field, sent: String(sent), file: String(stated) });
    }
    const value = sent ?? stated;
    if (value === undefined || value === null) throw new BadRequestError('reconciliation.statement_period_required', { field });
    return value as T;
  };
  const dates = file?.transactions.map((row) => row.date).sort() ?? [];
  return {
    startDate: pick(dto.startDate, file?.startDate ?? dates[0], 'startDate'),
    endDate: pick(dto.endDate, file?.endDate ?? dates[dates.length - 1], 'endDate'),
    startingBalance: pick(
      dto.startingBalance === undefined ? undefined : roundAmount(dto.startingBalance),
      file?.startingBalance,
      'startingBalance',
    ),
    endingBalance: pick(
      dto.endingBalance === undefined ? undefined : roundAmount(dto.endingBalance),
      file?.endingBalance,
      'endingBalance',
    ),
  };
}

function signedAmount(transaction: BankTransaction | { debit: number; credit: number }): number {
  return roundAmount(Number(transaction.debit) - Number(transaction.credit));
}

/** A category is suggested only when the classifier is this sure, from this many past lines. */
const MIN_CATEGORY_PROBABILITY = 0.6;
const MIN_CATEGORY_SUPPORT = 3;

/** The minimum score a "safe" match needs by default: an exact amount plus corroboration. */
export const DEFAULT_SAFE_SCORE = 95;

const STOPWORDS = new Set([
  'pago', 'pagos', 'transferencia', 'transf', 'deposito', 'depósito', 'retiro', 'cheque', 'banco', 'cuenta',
  'para', 'desde', 'del', 'los', 'las', 'por', 'con', 'payment', 'transfer', 'deposit', 'from', 'the', 'and',
]);

/** The meaningful words of a bank description: no stop words, no numbers. */
export function descriptionWords(text: string | null | undefined): Set<string> {
  return new Set(
    (text ?? '')
      .toLocaleLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word.length >= 3 && !STOPWORDS.has(word) && !/^\d+$/.test(word)),
  );
}

/** Document numbers a text cites: invoice and receipt numbers, NCF/e-CF, long numeric references. */
export function documentReferences(text: string | null | undefined): Set<string> {
  const found = new Set<string>();
  const source = (text ?? '').toUpperCase();
  for (const match of source.matchAll(/\b([BE]\d{10}|E\d{12})\b/g)) found.add(match[1]);
  for (const match of source.matchAll(/\b([A-Z]{1,5})[-\s]?(\d{3,})\b/g)) found.add(`${match[1]}-${Number(match[2])}`);
  for (const match of source.matchAll(/\b(\d{6,})\b/g)) found.add(match[1]);
  return found;
}

/** A bank description reduced to its words, for recognising "the same kind of movement" again. */
export function descriptionSignature(text: string | null | undefined): string {
  return [...descriptionWords(text)].sort().slice(0, 4).join(' ');
}

/**
 * How likely a ledger line is to be this statement line, and why.
 *
 * The amount has to be exact — a bank reconciliation that tolerates a near miss on the figure is
 * not a reconciliation. Everything else ranks the exact matches: how close the dates are, a
 * document number both texts cite (an invoice, a receipt, an NCF), the words they share (the
 * counterparty's name), and whether the entry hits the accounts this company cleared the same kind
 * of bank movement against before.
 */
function scoreCandidate(
  transaction: BankTransaction,
  amount: number,
  line: { date: string; description: string | null; amount: number; entryNumber?: string | null },
  context: { learnedAccounts?: Set<string> | null; entryAccounts?: Set<string> | null } = {},
): { score: number; reasons: MatchReason[] } {
  if (toCents(line.amount) !== toCents(amount)) return { score: 0, reasons: [] };
  const reasons: MatchReason[] = ['amount'];

  const days = Math.abs(
    (Date.parse(`${line.date}T00:00:00Z`) - Date.parse(`${transaction.date}T00:00:00Z`)) /
      86_400_000,
  );
  let score = days === 0 ? 90 : days <= 3 ? 80 : days <= 10 ? 70 : days <= 30 ? 60 : 50;
  if (days === 0) reasons.push('same_day');
  else if (days <= 3) reasons.push('near_date');

  const bankText = `${transaction.description ?? ''} ${transaction.reference ?? ''}`;
  const ledgerText = `${line.description ?? ''} ${line.entryNumber ?? ''}`;
  const bankRefs = documentReferences(bankText);
  if (bankRefs.size) {
    const ledgerRefs = documentReferences(ledgerText);
    if ([...bankRefs].some((ref) => ledgerRefs.has(ref))) {
      score += 15;
      reasons.push('reference');
    }
  }

  const bankWords = descriptionWords(bankText);
  const ledgerWords = descriptionWords(ledgerText);
  const shared = [...bankWords].filter((word) => ledgerWords.has(word)).length;
  if (shared) {
    score += Math.min(10, shared * 5);
    reasons.push('words');
  }

  if (context.learnedAccounts?.size && context.entryAccounts?.size) {
    if ([...context.entryAccounts].some((account) => context.learnedAccounts!.has(account))) {
      score += 10;
      reasons.push('learned');
    }
  }

  return { score: Math.min(100, score), reasons };
}

export { signedAmount, scoreCandidate };
