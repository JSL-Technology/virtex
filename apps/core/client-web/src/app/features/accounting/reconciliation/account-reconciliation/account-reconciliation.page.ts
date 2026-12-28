import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import {
  LucideAngularModule,
  AlertCircle,
  CheckCircle,
  Clock,
  Link2,
  ShieldCheck,
  Sparkles,
  Undo2,
  Upload,
  Wand2,
  XCircle,
} from 'lucide-angular';

import { TranslateModule, FORMAT_PIPES, FormatService } from '@virtex/shared/ui-i18n';
import { BankAccount, TreasuryService } from '../../../../core/api/treasury.service';
import {
  AccountReconciliationSettings,
  AmbiguityResolution,
  BankStatement,
  CategorySuggestion,
  MatchCandidateGroup,
  ReconciliationApiService,
  ReconciliationSettings,
  ReconciliationSummary,
  SuggestionConfidence,
  TransactionSuggestion,
} from '../../data/reconciliation.service';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { VxBadgeComponent, VxTone } from '../../../../shared/components/badge';
import { VxAmountComponent } from '../../../../shared/components/amount';
import { ConsequencesService } from '../../../../core/consequences/consequences.service';
import { NotificationService } from '../../../../core/services/notification';
import { MenuBlock, MenuItem } from '../../../../shared/components/context-menu';
import { ActionBarComponent } from '../../../../shared/components/action-bar';
import { EditOnlyDirective } from '../../../../shared/directives/edit-only.directive';
import { injectScreenAccess } from '../../../../core/modules/screen-access';
import { roundTyped } from '@virtex/shared/money';
import { PageShellComponent } from '../../../../shared/components/gestures';
import { VxEmptyStateComponent } from '../../../../shared/components/feedback';

/**
 * The bank reconciliation workbench.
 *
 * ## What this page was
 *
 * A table of "accounts to reconcile" driven by `accountsToReconcile = signal([])` — a signal
 * nothing ever wrote to. It rendered an empty table with a disabled filter button, for every
 * tenant, always. There was no statement, no matching, no proof and no way to reach the endpoints
 * that would have provided them, because most of them did not exist either.
 *
 * What a reconciliation actually needs, and what this now does: pick the bank account, open a
 * statement, see the two adjusted balances and the difference between them, work through the
 * unmatched bank movements against the ledger lines the server proposes, and close the statement
 * only when the difference is zero.
 *
 * Nothing here computes a balance. Every figure on the screen is the server's, including the proof,
 * because a reconciliation whose arithmetic lives in the browser proves nothing about the ledger.
 *
 * ## Assisted matching
 *
 * Each suggestion arrives with its confidence and the reasons behind each candidate's score (same
 * amount, same day, a shared reference, what this company matched before). The `safe` ones — one
 * clear candidate above the company's threshold — can be confirmed together, or on import when the
 * company turns that on; every such match is undone the same way as a manual one. For a movement
 * the score cannot settle, the assistant can be asked which candidate it is: its answer ticks that
 * line and says why, and the person still confirms.
 */
@Component({
  selector: 'app-account-reconciliation-page',
  standalone: true,
  imports: [
    PageShellComponent,
    VxEmptyStateComponent,
    EditOnlyDirective,
    ActionBarComponent,
    CommonModule,
    FormsModule,
    LucideAngularModule,
    TranslateModule,
    ...FORMAT_PIPES,
    ...VX_FORM_A11Y, VxBadgeComponent, VxAmountComponent],
  templateUrl: './account-reconciliation.page.html',
  styleUrls: ['./account-reconciliation.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AccountReconciliationPage {
  protected readonly access = injectScreenAccess();
  /** Turns the API's error contract (`code`, `messageKey`, `params`) into the reader's sentence. */
  private readonly consequences = inject(ConsequencesService);
  private readonly format = inject(FormatService);
  private readonly errorText = inject(NotificationService);
  private readonly treasury = inject(TreasuryService);
  private readonly api = inject(ReconciliationApiService);

  private readonly router = inject(Router);
  protected readonly ReconciledIcon = CheckCircle;
  protected readonly PendingIcon = Clock;
  protected readonly DifferencesIcon = AlertCircle;
  protected readonly MatchIcon = Link2;
  protected readonly UndoIcon = Undo2;
  protected readonly RulesIcon = Wand2;
  protected readonly ExcludeIcon = XCircle;
  protected readonly ImportIcon = Upload;
  protected readonly SafeIcon = ShieldCheck;
  protected readonly AiIcon = Sparkles;

  readonly settings = signal<ReconciliationSettings | null>(null);
  /** The selected account's settings in effect: calibrated threshold, paused or not. */
  readonly accountSettings = signal<AccountReconciliationSettings | null>(null);
  /** Suggested accounts for lines with nothing to match, by movement. */
  readonly categories = signal<Map<string, CategorySuggestion>>(new Map());
  readonly lastUndone = signal<number | null>(null);
  /** The assistant's answer for a movement, kept until the movement is matched or reloaded. */
  readonly resolutions = signal<Map<string, AmbiguityResolution>>(new Map());
  readonly resolvingId = signal<string | null>(null);

  /** Suggestions by movement, so the table can show each one's confidence without a search. */
  readonly suggestionByTransaction = computed(
    () => new Map(this.suggestions().map((suggestion) => [suggestion.bankTransactionId, suggestion])),
  );
  readonly safeCount = computed(
    () => this.suggestions().filter((suggestion) => suggestion.confidence === 'safe').length,
  );

  readonly bankAccounts = signal<BankAccount[]>([]);
  readonly selectedBankAccountId = signal<string | null>(null);
  readonly statements = signal<BankStatement[]>([]);
  readonly selectedStatementId = signal<string | null>(null);

  readonly statement = signal<BankStatement | null>(null);
  readonly summary = signal<ReconciliationSummary | null>(null);
  readonly suggestions = signal<TransactionSuggestion[]>([]);

  readonly loading = signal(true);
  readonly working = signal(false);
  readonly failed = signal(false);
  readonly errorMessage = signal<string | null>(null);

  /** What can be done with the statement on screen. The bar decides what to show, and to whom. */
  protected readonly actions = computed<MenuItem[]>(() => {
    const statement = this.statement();
    const chosen = this.selectedStatementId() !== null;
    const reconciled = statement?.status === 'RECONCILED';
    const match = 'reconciliation:match';
    const whileOpen = (): MenuBlock | null => (reconciled ? { key: 'accounting.reconciliation.blocked_reconciled' } : null);
    return [
      {
        id: 'import',
        label: 'accounting.reconciliation.import_statement',
        icon: this.ImportIcon,
        permission: 'reconciliation:import',
        primary: !chosen || reconciled,
        run: () => void this.router.navigate(['/accounting/reconciliation/import']),
      },
      {
        id: 'apply-safe',
        label: () => ({ key: 'accounting.reconciliation.apply_safe', params: { count: this.safeCount() } }),
        icon: this.SafeIcon,
        permission: match,
        visible: () => chosen && !reconciled && this.safeCount() > 0,
        run: () => this.applySafe(),
      },
      {
        id: 'undo-automatic',
        label: 'accounting.reconciliation.undo_automatic',
        hint: 'accounting.reconciliation.undo_automatic_hint',
        icon: this.UndoIcon,
        permission: match,
        visible: () => chosen,
        blocked: whileOpen,
        run: () => this.undoAutomatic(),
      },
      {
        id: 'apply-rules',
        label: 'accounting.reconciliation.apply_rules',
        icon: this.RulesIcon,
        permission: match,
        visible: () => chosen,
        blocked: whileOpen,
        run: () => this.applyRules(),
      },
      {
        id: 'reopen',
        label: 'accounting.reconciliation.reopen',
        icon: this.UndoIcon,
        permission: match,
        visible: () => chosen && reconciled,
        run: () => this.reopen(),
      },
      {
        id: 'close',
        label: 'accounting.reconciliation.close_reconciliation',
        icon: this.ReconciledIcon,
        permission: match,
        primary: true,
        visible: () => chosen && !reconciled,
        blocked: () => this.closingBlock(),
        run: () => this.close(),
      },
    ];
  });

  /** What is still missing before the statement can be closed: the first thing, which is what to do next. */
  private closingBlock(): MenuBlock | null {
    if (this.canClose()) return null;
    const summary = this.summary();
    if (!summary) return { key: 'accounting.reconciliation.close_needs_summary' };
    if (!summary.statementIsInternallyConsistent) return { key: 'accounting.reconciliation.close_needs_consistent' };
    if (summary.unrecordedStatementCount > 0) {
      return { key: 'accounting.reconciliation.close_needs_matches', params: { count: summary.unrecordedStatementCount } };
    }
    return { key: 'accounting.reconciliation.close_needs_balance' };
  }

  /** Which ledger lines the user has ticked for the movement they are working on. */
  readonly selectedLineIds = signal<Set<string>>(new Set());
  readonly openTransactionId = signal<string | null>(null);

  readonly currency = computed(
    () =>
      this.bankAccounts().find(
        (account) => account.id === this.selectedBankAccountId(),
      )?.currencyCode ?? '',
  );

  readonly canClose = computed(() => {
    const summary = this.summary();
    return (
      summary !== null &&
      summary.status === 'IMPORTED' &&
      summary.isReconciled &&
      summary.statementIsInternallyConsistent &&
      summary.unrecordedStatementCount === 0
    );
  });

  constructor() {
    this.loadBankAccounts();
    this.api.settings().subscribe({
      next: (settings) => this.settings.set(settings),
      // Without the settings the toggle is hidden; matching works the same.
      error: () => this.settings.set(null),
    });
  }

  // ── loading ────────────────────────────────────────────────────────────────

  loadBankAccounts(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.treasury.listBankAccounts().subscribe({
      next: (accounts) => {
        this.bankAccounts.set(accounts);
        this.loading.set(false);
        const first = accounts[0];
        if (first) this.selectBankAccount(first.id);
      },
      error: () => {
        this.failed.set(true);
        this.loading.set(false);
      },
    });
  }

  selectBankAccount(bankAccountId: string): void {
    this.selectedBankAccountId.set(bankAccountId);
    this.accountSettings.set(null);
    this.api.accountSettings(bankAccountId).subscribe({
      next: (settings) => this.accountSettings.set(settings),
      error: () => this.accountSettings.set(null),
    });
    this.selectedStatementId.set(null);
    this.statement.set(null);
    this.summary.set(null);
    this.suggestions.set([]);

    this.api.listStatements(bankAccountId).subscribe({
      next: (statements) => {
        this.statements.set(statements);
        const openOne = statements.find((candidate) => candidate.status === 'IMPORTED');
        const target = openOne ?? statements[0];
        if (target) this.selectStatement(target.id);
      },
      error: () => this.failed.set(true),
    });
  }

  selectStatement(statementId: string): void {
    this.selectedStatementId.set(statementId);
    this.lastUndone.set(null);
    this.openTransactionId.set(null);
    this.selectedLineIds.set(new Set());
    this.resolutions.set(new Map());
    this.refreshStatement();
  }

  private refreshStatement(): void {
    const statementId = this.selectedStatementId();
    if (!statementId) return;

    this.working.set(true);
    this.api.findStatement(statementId).subscribe({
      next: (statement) => this.statement.set(statement),
      error: () => this.failed.set(true),
    });
    this.api.summary(statementId).subscribe({
      next: (summary) => this.summary.set(summary),
      error: () => this.failed.set(true),
    });
    this.api.categories(statementId).subscribe({
      next: (list) => this.categories.set(new Map(list.map((item) => [item.bankTransactionId, item]))),
      // Without them the line is matched by hand as before.
      error: () => this.categories.set(new Map()),
    });
    this.api.suggestions(statementId).subscribe({
      next: (suggestions) => {
        this.suggestions.set(suggestions);
        this.working.set(false);
      },
      error: () => {
        this.failed.set(true);
        this.working.set(false);
      },
    });
  }

  // ── matching ───────────────────────────────────────────────────────────────

  openTransaction(bankTransactionId: string): void {
    const current = this.openTransactionId();
    this.openTransactionId.set(current === bankTransactionId ? null : bankTransactionId);
    this.selectedLineIds.set(new Set());
  }

  toggleLine(journalEntryLineId: string): void {
    const next = new Set(this.selectedLineIds());
    if (next.has(journalEntryLineId)) next.delete(journalEntryLineId);
    else next.add(journalEntryLineId);
    this.selectedLineIds.set(next);
  }

  selectGroup(group: MatchCandidateGroup): void {
    this.selectedLineIds.set(new Set(group.journalEntryLineIds));
  }

  isLineSelected(journalEntryLineId: string): boolean {
    return this.selectedLineIds().has(journalEntryLineId);
  }

  /**
   * What the ticked lines add up to, so the user can see the two sides agree before confirming.
   *
   * The server rejects a match whose sides differ, so this is a courtesy rather than the check —
   * but a button that fails on click without saying why is worse than one that is disabled.
   */
  selectedTotal(suggestion: TransactionSuggestion): number {
    const selected = this.selectedLineIds();
    const fromCandidates = suggestion.candidates
      .filter((candidate) => selected.has(candidate.journalEntryLineId))
      .reduce((sum, candidate) => sum + candidate.amount, 0);
    return roundTyped(fromCandidates);
  }

  canConfirm(suggestion: TransactionSuggestion): boolean {
    if (this.selectedLineIds().size === 0) return false;
    // A group chosen wholesale is trusted: its lines may sit outside the candidate list.
    const fromGroup = suggestion.candidateGroups.some(
      (group) =>
        group.journalEntryLineIds.length === this.selectedLineIds().size &&
        group.journalEntryLineIds.every((id) => this.selectedLineIds().has(id)),
    );
    if (fromGroup) return true;
    return this.selectedTotal(suggestion) === roundTyped(suggestion.amount);
  }

  confirmMatch(suggestion: TransactionSuggestion): void {
    const statementId = this.selectedStatementId();
    if (!statementId) return;

    this.working.set(true);
    this.errorMessage.set(null);
    this.api
      .confirmMatch({
        statementId,
        bankTransactionIds: [suggestion.bankTransactionId],
        journalEntryLineIds: [...this.selectedLineIds()],
      })
      .subscribe({
        next: () => {
          this.openTransactionId.set(null);
          this.selectedLineIds.set(new Set());
          this.refreshStatement();
        },
        error: (error) => this.reportFailure(error),
      });
  }

  async unmatch(matchId: string): Promise<void> {
    const consent = await this.consequences.ask('unmatch_transaction');
    if (!consent) return;
    this.working.set(true);
    this.errorMessage.set(null);
    this.api.unmatch(matchId, consent).subscribe({
      next: () => this.refreshStatement(),
      error: (error) => this.reportFailure(error),
    });
  }

  exclude(bankTransactionId: string, reason: string): void {
    if (!reason || reason.trim().length < 5) return;
    this.working.set(true);
    this.errorMessage.set(null);
    this.api.exclude(bankTransactionId, reason.trim()).subscribe({
      next: () => this.refreshStatement(),
      error: (error) => this.reportFailure(error),
    });
  }

  /** Confirm every suggestion the server calls safe. Each one is undone like any other match. */
  async applySafe(): Promise<void> {
    const statementId = this.selectedStatementId();
    if (!statementId) return;
    this.working.set(true);
    this.errorMessage.set(null);
    const done = await this.consequences.undoable('match_safe_suggestions', {
      run: (consent) => this.api.applySafe(statementId, consent),
      undo: ({ matchIds }) => this.api.unmatchMany(statementId, matchIds),
      says: ({ applied }) => ({ count: applied }),
      changed: () => this.matchesChanged(statementId),
      failed: 'errors.unexpected',
    });
    // Done, the statement being read again says when it is over.
    if (!done) this.working.set(false);
  }

  /** Undo every match the system confirmed on its own in this statement; the account learns from it. */
  async undoAutomatic(): Promise<void> {
    const statementId = this.selectedStatementId();
    if (!statementId) return;
    const consent = await this.consequences.ask('undo_automatic_matches');
    if (!consent) return;
    this.working.set(true);
    this.errorMessage.set(null);
    this.api.undoAutomatic(statementId, consent).subscribe({
      next: ({ undone }) => {
        this.lastUndone.set(undone);
        this.reloadAccountSettings();
        this.refreshStatement();
      },
      error: (error) => this.reportFailure(error),
    });
  }

  /** This account only: confirm on its own (true), never (false), or as the company says (null). */
  setAccountAutoConfirm(value: string): void {
    const bankAccountId = this.selectedBankAccountId();
    if (!bankAccountId) return;
    const autoConfirm = value === 'on' ? true : value === 'off' ? false : null;
    this.api.updateAccountSettings(bankAccountId, { autoConfirm }).subscribe({
      next: (settings) => this.accountSettings.set(settings),
      error: (error) => this.reportFailure(error),
    });
  }

  resumeAccount(): void {
    const bankAccountId = this.selectedBankAccountId();
    if (!bankAccountId) return;
    this.api.updateAccountSettings(bankAccountId, { resume: true }).subscribe({
      next: (settings) => this.accountSettings.set(settings),
      error: (error) => this.reportFailure(error),
    });
  }

  /** Book the line to the suggested account and match it. */
  applyCategory(category: CategorySuggestion): void {
    const statementId = this.selectedStatementId();
    if (!statementId) return;
    this.working.set(true);
    this.errorMessage.set(null);
    this.api.categorize(statementId, category.bankTransactionId, category.accountId).subscribe({
      next: () => this.refreshStatement(),
      error: (error) => this.reportFailure(error),
    });
  }

  private reloadAccountSettings(): void {
    const bankAccountId = this.selectedBankAccountId();
    if (bankAccountId) this.api.accountSettings(bankAccountId).subscribe({ next: (settings) => this.accountSettings.set(settings), error: () => undefined });
  }

  toggleAutoConfirm(autoConfirm: boolean): void {
    this.errorMessage.set(null);
    this.api.updateSettings({ autoConfirm }).subscribe({
      next: (settings) => this.settings.set(settings),
      error: (error) => this.reportFailure(error),
    });
  }

  /** Several candidates the score cannot separate: ask the assistant, and tick what it chose. */
  askAssistant(suggestion: TransactionSuggestion): void {
    const statementId = this.selectedStatementId();
    if (!statementId) return;
    this.resolvingId.set(suggestion.bankTransactionId);
    this.errorMessage.set(null);
    this.api.resolve(statementId, suggestion.bankTransactionId).subscribe({
      next: (resolution) => {
        this.resolvingId.set(null);
        const next = new Map(this.resolutions());
        next.set(suggestion.bankTransactionId, resolution);
        this.resolutions.set(next);
        if (resolution.chosenId && this.openTransactionId() === suggestion.bankTransactionId) {
          this.selectedLineIds.set(new Set([resolution.chosenId]));
        }
      },
      error: (error) => {
        this.resolvingId.set(null);
        this.reportFailure(error);
      },
    });
  }

  canAskAssistant(suggestion: TransactionSuggestion): boolean {
    return suggestion.confidence === 'review' && suggestion.candidates.length >= 2;
  }

  async applyRules(): Promise<void> {
    const statementId = this.selectedStatementId();
    if (!statementId) return;
    this.working.set(true);
    this.errorMessage.set(null);
    const done = await this.consequences.undoable('apply_reconciliation_rules', {
      run: (consent) => this.api.applyRules(statementId, consent),
      undo: ({ matchIds }) => this.api.unmatchMany(statementId, matchIds),
      says: ({ matched, created }) => ({ count: matched + created }),
      changed: () => this.matchesChanged(statementId),
      failed: 'errors.unexpected',
    });
    // Done, the statement being read again says when it is over.
    if (!done) this.working.set(false);
  }

  /** The notice outlives the screen: by the time it is undone they may be on another statement. */
  private matchesChanged(statementId: string): void {
    if (this.selectedStatementId() !== statementId) return;
    this.reloadAccountSettings();
    this.refreshStatement();
  }

  async close(): Promise<void> {
    const statementId = this.selectedStatementId();
    const statement = this.statement();
    if (!statementId || !statement) return;
    const consent = await this.consequences.ask('close_reconciliation', { from: this.format.date(statement.startDate), to: this.format.date(statement.endDate) });
    if (!consent) return;
    this.working.set(true);
    this.errorMessage.set(null);
    this.api.close(statementId, consent).subscribe({
      next: () => {
        this.reloadStatements();
        this.refreshStatement();
      },
      error: (error) => this.reportFailure(error),
    });
  }

  async reopen(): Promise<void> {
    const statementId = this.selectedStatementId();
    if (!statementId) return;
    const consent = await this.consequences.ask('reopen_reconciliation');
    if (!consent) return;
    this.working.set(true);
    this.errorMessage.set(null);
    this.api.reopen(statementId, consent).subscribe({
      next: () => {
        this.reloadStatements();
        this.refreshStatement();
      },
      error: (error) => this.reportFailure(error),
    });
  }

  // ── presentation ───────────────────────────────────────────────────────────

  statusKey(status: BankStatement['status']): string {
    return `accounting.reconciliation.status.${status}`;
  }

  statusTone(status: BankStatement['status']): VxTone {
    if (status === 'RECONCILED') return 'ok';
    if (status === 'FAILED') return 'danger';
    return 'warning';
  }

  /**
   * El tono de una línea del extracto.
   *
   * Vivía dentro de la plantilla, como un ternario anidado sobre nombres de clase. Un movimiento
   * excluido no es «con diferencias»: es uno que alguien decidió dejar fuera, y llamarlo por el
   * nombre de la clase que casualmente lo pintaba igual es cómo se pierde esa distinción.
   */
  movementTone(status: string): VxTone {
    if (status === 'MATCHED') return 'ok';
    if (status === 'EXCLUDED') return 'neutral';
    return 'warning';
  }

  confidenceTone(confidence: SuggestionConfidence): VxTone {
    if (confidence === 'safe') return 'ok';
    if (confidence === 'review') return 'warning';
    return 'neutral';
  }

  statusIcon(status: BankStatement['status']) {
    if (status === 'RECONCILED') return this.ReconciledIcon;
    if (status === 'FAILED') return this.DifferencesIcon;
    return this.PendingIcon;
  }

  /** Positive into the account, negative out of it — the same sense the server uses. */
  signedAmount(transaction: { debit: number; credit: number }): number {
    return roundTyped(transaction.debit - transaction.credit);
  }

  private reloadStatements(): void {
    const bankAccountId = this.selectedBankAccountId();
    if (!bankAccountId) return;
    this.api.listStatements(bankAccountId).subscribe({
      next: (statements) => this.statements.set(statements),
    });
  }

  /**
   * The server's own message, when it sent one.
   *
   * These errors are the point — "the two sides do not agree", "movements are still unmatched" —
   * so swallowing them into a generic failure would hide the reason the operation was refused.
   */
  private reportFailure(error: unknown): void {
    this.errorMessage.set(this.errorText.httpErrorMessage(error, 'errors.unexpected'));
    this.working.set(false);
  }
}
