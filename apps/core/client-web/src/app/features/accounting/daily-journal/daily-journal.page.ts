import { TranslateModule, FORMAT_PIPES, LocaleStore } from '@virtex/shared/ui-i18n';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { LucideAngularModule, FileDown } from 'lucide-angular';
import { RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { DateRangeValue, VxDateRangeComponent, orderedRange } from '../../../shared/components/date';

import { JournalEntriesApiService, JournalEntry } from '../../../core/api/journal-entries.service';
import { ChartOfAccountsApiService } from '../../../core/api/chart-of-accounts.service';
import { ListShellComponent } from '../../../shared/components/gestures';
import { VxBooksViewToggleComponent } from '../../../shared/components/books-view';
import { VxPagerComponent } from '../../../shared/components/pager';
import { DatasetExportService } from '../../../core/export/dataset-export';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { VxEmptyStateComponent } from '../../../shared/components/feedback';

/**
 * The journal, entry by entry, with every line shown.
 *
 * ## What this page used to be
 *
 * Two hardcoded entries dated "Jul 28, 2025" against accounts named in English ("Accounts
 * Receivable - Local", "Sales Revenue - Products"), and a period button that said "Jul 2025"
 * whatever the date. The endpoint it needed is the one the journal-entries list already uses:
 * `GET /journal-entries` returns each entry with its lines eagerly loaded.
 *
 * ## Why the account name is resolved here
 *
 * A line carries `accountId`, not a name. The chart of accounts is fetched once and indexed, so
 * the grid renders `1200-01 — Cuentas por cobrar` without a request per row, and the name is the
 * tenant's own — the one they typed into their chart, in the language of their books.
 */
/** Entries per page. The daybook is read a day at a time; fifty rows covers a busy day. */
const PAGE_SIZE = 50;

@Component({
  selector: 'app-daily-journal-page',
  standalone: true,
  imports: [VxEmptyStateComponent, CommonModule, FormsModule, ...VX_FORM_A11Y, LucideAngularModule, RouterLink, TranslateModule, ...FORMAT_PIPES, ListShellComponent, VxPagerComponent, VxDateRangeComponent, VxBooksViewToggleComponent],
  templateUrl: './daily-journal.page.html',
  styleUrls: ['./daily-journal.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DailyJournalPage {
  /** Names kept in several languages, in the language the company's data is shown in. */
  protected readonly locale = inject(LocaleStore);
  private readonly entriesApi = inject(JournalEntriesApiService);
  private readonly accountsApi = inject(ChartOfAccountsApiService);
  /** «Exportar» — every line of every entry, not the fifty on this page (QA A-13). */
  protected readonly exports = inject(DatasetExportService);

  protected readonly ExportIcon = FileDown;

  readonly journalEntries = signal<JournalEntry[]>([]);
  readonly loading = signal(true);
  readonly failed = signal(false);

  /** `accountId` → `code — name`, so a line renders without another request. */
  private readonly accountLabels = signal<Map<string, string>>(new Map());

  readonly isEmpty = computed(
    () => !this.loading() && !this.failed() && this.journalEntries().length === 0,
  );

  /**
   * The filters a daybook is read with (QA M-21): a date range, the entry's state and a search on
   * its number or description. The page had none, so last March meant paging back from today.
   */
  readonly from = signal<string | null>(null);
  readonly to = signal<string | null>(null);
  readonly status = signal<string>('');
  readonly search = signal('');
  readonly hasFilters = computed(() => !!(this.from() || this.to() || this.status() || this.search().trim()));
  readonly STATUSES = [
    { value: 'Draft', key: 'accounting.journal_entries.status_draft' },
    { value: 'Pending Approval', key: 'accounting.journal_entries.status_pending_approval' },
    { value: 'Posted', key: 'accounting.journal_entries.status_posted' },
    { value: 'Void', key: 'accounting.journal_entries.status_void' },
  ] as const;
  private searchTimer?: ReturnType<typeof setTimeout>;

  /**
   * The period, once per change — both ends are already in `from` and `to`, bound two ways so that
   * «clear filters» always empties the field too. An inverted period is not asked for.
   */
  onRangeChange(range: DateRangeValue): void {
    if (!orderedRange(range)) return;
    this.page.set(1);
    this.load();
  }

  setStatus(status: string): void {
    this.status.set(status);
    this.page.set(1);
    this.load();
  }

  /** Typed search waits for a pause, so each keystroke is not a request. */
  setSearch(term: string): void {
    this.search.set(term);
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => {
      this.page.set(1);
      this.load();
    }, 300);
  }

  clearFilters(): void {
    this.from.set(null);
    this.to.set(null);
    this.status.set('');
    this.search.set('');
    this.page.set(1);
    this.load();
  }

  /** Why «Exportar» is unavailable, said on the button instead of a silent grey. */
  readonly exportHint = computed(() =>
    this.isEmpty() ? 'accounting.daily_journal.export_nothing' : 'accounting.daily_journal.export_hint',
  );

  /** The window the list is showing. The route is bounded now, so the page has to be able to move. */
  readonly page = signal(1);
  readonly total = signal(0);
  readonly hasMore = signal(false);

  constructor() {
    this.load();
  }

  /** El tamaño de página, ahora elegible por el lector en vez de fijado por una constante. */
  pageSize = PAGE_SIZE;

  goToPage(page: number): void {
    if (page < 1) return;
    this.page.set(page);
    this.load();
  }

  changePageSize(size: number): void {
    this.pageSize = size;
    this.page.set(1);
    this.load();
  }

  load(): void {
    //  An inverted period matches nothing: the field says so, and the list stays as it was rather
    //  than turning into an empty page that reads as «no entries» — whichever filter asked.
    if (!orderedRange({ from: this.from(), to: this.to() })) return;
    this.loading.set(true);
    this.failed.set(false);

    this.accountsApi.getAccounts().subscribe({
      next: (accounts) => {
        this.accountLabels.set(
          // `accountNameOf`, not `account.name`. The server sends the name as a translation map,
          // so interpolating it directly rendered `1101 — [object Object]`.
          new Map(
            accounts.map((account) => [
              account.id,
              `${account.code} — ${this.locale.nameOf(account.name)}`,
            ]),
          ),
        );
      },
      // A missing chart is not a reason to hide the journal: the code falls back to the id.
      error: () => this.accountLabels.set(new Map()),
    });

    this.entriesApi.list({
      page: this.page(),
      pageSize: this.pageSize,
      from: this.from(),
      to: this.to(),
      status: this.status() || null,
      search: this.search(),
    }).subscribe({
      next: (page) => {
        this.journalEntries.set(page.rows);
        this.total.set(page.total);
        this.hasMore.set(page.hasMore);
        this.loading.set(false);
      },
      error: () => {
        this.failed.set(true);
        this.loading.set(false);
      },
    });
  }

  accountLabel(accountId: string): string {
    return this.accountLabels().get(accountId) ?? accountId;
  }
}
