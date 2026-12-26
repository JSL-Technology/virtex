// app/features/accounting/general-ledger/general-ledger.page.ts
import { Component, ChangeDetectionStrategy, signal, inject, OnInit, computed } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { LucideAngularModule, FileDown } from 'lucide-angular';
import { ActivatedRoute } from '@angular/router';
import { finalize } from 'rxjs/operators';
import { GeneralLedgerLine, GeneralLedger as GeneralLedgerData } from '../../../core/models/general-ledger.model';
import { LedgersService } from '../../../core/api/ledgers.service';
import { NotificationService } from '../../../core/services/notification';
import { Observable } from 'rxjs';
import { TranslateService } from '@ngx-translate/core';
import { TranslateModule, FORMAT_PIPES, LocaleStore, tenantToday } from '@virtex/shared/ui-i18n';
import { ListShellComponent } from '../../../shared/components/gestures';
import { VxBooksViewToggleComponent } from '../../../shared/components/books-view';
import { TAB_CONTEXT } from '../../../core/tabs/tab-context';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { VxAmountComponent } from '../../../shared/components/amount';
import { ACCOUNTING_PRESETS, DateRangeValue, VxDateRangeComponent, completeRange, presetDays } from '../../../shared/components/date';
import { VX_SELECT } from '../../../shared/components/select';
import { AccountingService } from '../../../core/api/accounting.service';
import { Account } from '../../../core/models/account.model';
import { ChartOfAccountsApiService } from '../data/chart-of-accounts.service';
import { StatementExportService } from '../../../core/export/statement-export.service';
import { ExportLanguagePreference } from '../../../core/export/export-language';
import { VxExportLanguageComponent } from '../../../shared/components/export-language';
import { VxEmptyStateComponent } from '../../../shared/components/feedback';

@Component({
  selector: 'app-general-ledger-page',
  standalone: true,
  imports: [VxEmptyStateComponent, VxExportLanguageComponent, LucideAngularModule, FormsModule, TranslateModule, ...FORMAT_PIPES, ListShellComponent, ...VX_FORM_A11Y, VxAmountComponent, VxDateRangeComponent, ...VX_SELECT, VxBooksViewToggleComponent],
  templateUrl: './general-ledger.page.html',
  styleUrls: ['./general-ledger.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GeneralLedgerPage implements OnInit {
  /** Names kept in several languages, in the language the company's data is shown in. */
  protected readonly locale = inject(LocaleStore);
  //  Quedaban aquí nueve iconos de los que la plantilla usaba dos; los otros
  //  siete —UserCog, PowerOff, Ban, Trash2, Edit, Key, Calendar— venían de una
  //  pantalla de usuarios de la que se copió este archivo.
  protected readonly ExportIcon = FileDown;

  private ledgersService = inject(LedgersService);
  private route = inject(ActivatedRoute);
  private notificationService = inject(NotificationService);
  private readonly translate = inject(TranslateService);
  /** Optional: also reachable through the router outlet, where there is no tab to rename. */
  private readonly tab = inject(TAB_CONTEXT, { optional: true });
  private readonly accounting = inject(AccountingService);
  private readonly chartOfAccounts = inject(ChartOfAccountsApiService);
  private readonly exporter = inject(StatementExportService);
  /** The language this person exports statements in: theirs, the books', or both. */
  protected readonly exportLanguage = inject(ExportLanguagePreference);
  private readonly exportFailed = inject(NotificationService);

  /**
   * The account whose ledger is shown (QA A-13).
   *
   * It could only come from the URL, so «Libro Mayor» in the menu opened a page that said "no
   * account was specified" and offered no way to specify one: the ledger was reachable only by
   * clicking an account in the chart of accounts. The account is now chosen here, like the period.
   */
  readonly accountId = signal<string | null>(null);
  private readonly ledger = signal<GeneralLedgerData | null>(null);

  protected readonly searchAccounts = (query: string, limit: number): Observable<Account[]> =>
    this.accounting.searchAccounts(query, limit);
  protected readonly resolveAccount = (id: string): Observable<Account> => this.chartOfAccounts.getAccountById(id);
  protected readonly accountLabel = (account: Account): string => `${account.code} — ${this.locale.nameOf(account.name)}`;
  protected readonly accountValue = (account: Account): string => account.id;

  selectedAccount = signal<{ code: string; name: string } | null>(null);
  ledgerLines = signal<GeneralLedgerLine[]>([]);
  initialBalance = signal(0);
  finalBalance = signal(0);
  loading = signal(false);

  readonly error = signal<string | null>(null);

  /**
   * Totales del periodo, derivados de las líneas.
   *
   * Estaban comentados y la plantilla imprimía el literal `0`, así que la pantalla afirmaba en cada
   * consulta que no había débitos ni créditos mientras dibujaba las líneas debajo. `?? 0` porque las
   * columnas decimales llegan como `null` cuando el movimiento es de un solo lado.
   */
  readonly totalDebits = computed(() =>
    this.ledgerLines().reduce((sum, line) => sum + Number(line.debit ?? 0), 0),
  );
  readonly totalCredits = computed(() =>
    this.ledgerLines().reduce((sum, line) => sum + Number(line.credit ?? 0), 0),
  );
  /** The month the ledger opens on: the company's, not the browser's. */
  private readonly openingMonth = presetDays('this_month', tenantToday());
  startDate = this.openingMonth.start;
  endDate = this.openingMonth.end;
  /** Whether the period in the field is whole: with half of one, or an inverted one, there is nothing to run. */
  readonly periodComplete = signal(true);
  /** The accounting periods offered beside the calendar. */
  protected readonly periodPresets = ACCOUNTING_PRESETS;

  ngOnInit(): void {
    // From the trial balance: the account and the period it was looking at (QA R3-B02).
    const query = this.route.snapshot.queryParamMap;
    this.accountId.set(query.get('accountId') ?? this.route.snapshot.paramMap.get('accountId'));
    const isoDate = /^\d{4}-\d{2}-\d{2}$/;
    if (isoDate.test(query.get('from') ?? '')) this.startDate = query.get('from')!;
    if (isoDate.test(query.get('to') ?? '')) this.endDate = query.get('to')!;
    this.loadLedgerData();
  }

  selectAccount(id: string | null): void {
    this.accountId.set(id);
    this.loadLedgerData();
  }

  /**
   * The period chosen in the picker, once per change. Half a period or an inverted one runs
   * nothing: the field says what is missing, and the ledger on screen stays the one it was.
   */
  onPeriodChange(range: DateRangeValue): void {
    const period = completeRange(range);
    this.periodComplete.set(!!period);
    if (!period) return;
    this.startDate = period.from;
    this.endDate = period.to;
    this.loadLedgerData();
  }

  loadLedgerData(): void {
    const accountId = this.accountId();
    if (!this.periodComplete()) return;
    this.error.set(null);
    if (!accountId) {
      // Nothing chosen yet is a state, not an error: the selector above says what to do.
      this.ledger.set(null);
      this.selectedAccount.set(null);
      this.ledgerLines.set([]);
      this.loading.set(false);
      return;
    }
    this.loading.set(true);
    this.ledgersService
      .getGeneralLedger(accountId, this.startDate, this.endDate)
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (ledgerData: GeneralLedgerData) => {
          if (!ledgerData) return;
          this.ledger.set(ledgerData);
          this.selectedAccount.set(ledgerData.account);
          //  «Mayor · 1140 Inventario», no «Mayor · 3f2a19c4-…». El identificador de la cuenta en
          //  la URL es un UUID; el código y el nombre solo se conocen al responder el servidor.
          this.tab?.setTitle(
            `${this.translate.instant('page_titles.general_ledger')} · ` +
              `${ledgerData.account.code} ${this.locale.nameOf(ledgerData.account.name)}`,
          );
          this.initialBalance.set(ledgerData.initialBalance);
          this.finalBalance.set(ledgerData.finalBalance);
          this.ledgerLines.set(ledgerData.lines);
        },
        // No había rama de error: un fallo del servidor dejaba la tabla vacía, que se lee como
        // «esta cuenta no tuvo movimientos» — la afirmación contraria a la verdad.
        error: (error: unknown) =>
          this.error.set(this.notificationService.httpErrorMessage(error, 'accounting.general_ledger.load_failed')),
      });
  }

  /** The ledger on screen, as a CSV (the button did nothing). */
  export(): void {
    const ledger = this.ledger();
    if (!ledger) return;
    this.exporter.exportGeneralLedger(ledger, this.startDate, this.endDate, this.exportLanguage.language())
      // An export that could not be prepared — the books language's words did not load — says so.
      .catch(() => this.exportFailed.showError('reports.export.failed'));
  }

}