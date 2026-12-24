import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { FORMAT_PIPES, TranslateModule } from '@virtex/shared/ui-i18n';
import { documentRoute } from '@virtex/shared/types';
import { NotificationService } from '../../../core/services/notification';
import { AppLinkPipe } from '../../../core/tenancy/app-link.pipe';
import { ListShellComponent } from '../../../shared/components/gestures';
import { LedgerDiagnostics, LedgerDiagnosticsService, LedgerFinding, LedgerFindingKind } from '../data/ledger-diagnostics.service';

/** What each kind of finding is, and what the accountant does about it. */
const TEXTS: Readonly<Record<LedgerFindingKind, { title: string; remedy: string }>> = {
  YEAR_RESULT_NOT_CLEARED: { title: 'accounting.diagnostics.year_result_not_cleared', remedy: 'accounting.diagnostics.year_result_not_cleared_remedy' },
  ENTRY_MISTYPED: { title: 'accounting.diagnostics.entry_mistyped', remedy: 'accounting.diagnostics.entry_mistyped_remedy' },
  ACCRUAL_NOT_REVERSED: { title: 'accounting.diagnostics.accrual_not_reversed', remedy: 'accounting.diagnostics.accrual_not_reversed_remedy' },
  CONTROL_LINES_WITHOUT_PARTY: { title: 'accounting.diagnostics.control_lines_without_party', remedy: 'accounting.diagnostics.control_lines_without_party_remedy' },
};

/**
 * What is already wrong in the books (audit 2026-12-21, C-01, C-08, C-34 and C-42).
 *
 * The rules refuse a new one and nothing rewrites the posted ones, so without this page a mistyped
 * entry stayed out of the income statement with nobody told. Each finding opens what it is about.
 */
@Component({
  selector: 'app-ledger-diagnostics-page',
  standalone: true,
  imports: [AppLinkPipe, ListShellComponent, RouterLink, TranslateModule, ...FORMAT_PIPES],
  templateUrl: './ledger-diagnostics.page.html',
  styleUrls: ['../../../shared/styles/document-list.scss', './ledger-diagnostics.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LedgerDiagnosticsPage {
  private readonly api = inject(LedgerDiagnosticsService);
  private readonly notifications = inject(NotificationService);

  readonly result = signal<LedgerDiagnostics | null>(null);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly count = computed(() => (this.result()?.findings ?? []).reduce((sum, finding) => sum + finding.count, 0));
  readonly empty = computed(() => !this.loading() && !this.error() && this.result()?.findings.length === 0);
  protected readonly texts = TEXTS;

  constructor() {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.api.run().subscribe({
      next: (result) => {
        this.result.set(result);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.error.set(this.notifications.httpErrorMessage(error, 'accounting.diagnostics.load_failed'));
        this.loading.set(false);
      },
    });
  }

  /** An account opens on its movements, where the lines are; the rest, on their own page. */
  protected linkOf(finding: LedgerFinding): string | null {
    const { type, id } = finding.subject;
    return type === 'ACCOUNT' ? `/accounting/general-ledger/${id}` : documentRoute(type, id);
  }
}
