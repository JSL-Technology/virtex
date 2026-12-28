import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AppLinkPipe } from '../../../../core/tenancy/app-link.pipe';
import { CommonModule } from '@angular/common';
import { LucideAngularModule, AlertTriangle, Calendar, CheckCircle2, FileDown, RefreshCw } from 'lucide-angular';

import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { StatementExportService } from '../../../../core/export/statement-export.service';
import {
  FinancialReportingService,
  TrialBalanceReport,
} from '../../../../core/api/financial-reporting.service';
import { defaultPeriod } from '../report-period';
import { VxAmountComponent } from '../../../../shared/components/amount';
import { ACCOUNTING_PRESETS, DateRangeValue, VxDateRangeComponent, completeRange } from '../../../../shared/components/date';
import { VX_SORT, sortable } from '../../../../shared/components/sort';
import { ExportLanguagePreference } from '../../../../core/export/export-language';
import { VxExportLanguageComponent } from '../../../../shared/components/export-language';
import { NotificationService } from '../../../../core/services/notification';
import { PageShellComponent } from '../../../../shared/components/gestures';
import { VxEmptyStateComponent } from '../../../../shared/components/feedback';

/**
 * The balanza de comprobación.
 *
 * The report an accountant opens before any other: opening balance, movement and closing balance
 * for every account that moved, with six columns that must agree in pairs. `getTrialBalance` was
 * written on the server, exposed by no route, and rendered by no page — so the product could
 * produce a balance sheet but not the working paper that proves it.
 *
 * The totals row and the agreement check come from the server. A page that summed its own columns
 * would agree with itself and prove nothing.
 */
@Component({
  selector: 'app-trial-balance-page',
  standalone: true,
  imports: [PageShellComponent, VxEmptyStateComponent, VxExportLanguageComponent, ...VX_SORT, AppLinkPipe, RouterLink, CommonModule, LucideAngularModule, TranslateModule, ...FORMAT_PIPES, VxAmountComponent, VxDateRangeComponent],
  templateUrl: './trial-balance.page.html',
  styleUrls: ['./trial-balance.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TrialBalancePage {
  /** Sortable by its headers (QA B-01). */
  readonly table = sortable(() => this.report()?.rows);
  private readonly reports = inject(FinancialReportingService);
  private readonly exporter = inject(StatementExportService);
  /** The language this person exports statements in: theirs, the books', or both. */
  protected readonly exportLanguage = inject(ExportLanguagePreference);
  private readonly exportFailed = inject(NotificationService);

  protected readonly CalendarIcon = Calendar;
  protected readonly ExportIcon = FileDown;
  protected readonly RefreshIcon = RefreshCw;
  protected readonly WarningIcon = AlertTriangle;
  protected readonly OkIcon = CheckCircle2;

  readonly startDate = signal(defaultPeriod().startDate);
  readonly endDate = signal(defaultPeriod().endDate);

  /** The account's ledger over the same period: what a balance is made of (QA R3-B02). */
  ledgerLink(accountId: string): string {
    const query = new URLSearchParams({ accountId, from: this.startDate(), to: this.endDate() });
    return `/accounting/general-ledger?${query.toString()}`;
  }
  readonly report = signal<TrialBalanceReport | null>(null);
  readonly loading = signal(true);
  readonly failed = signal(false);

  constructor() {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.reports.trialBalance(this.startDate(), this.endDate()).subscribe({
      next: (report) => {
        this.report.set(report);
        this.loading.set(false);
      },
      error: () => {
        this.report.set(null);
        this.failed.set(true);
        this.loading.set(false);
      },
    });
  }

  /** The accounting periods offered beside the calendar; the year to date is the one it opens on. */
  protected readonly periodPresets = ACCOUNTING_PRESETS;

  /**
   * The period chosen in the picker, once per change. Half a period or an inverted one keeps the
   * report on the last whole period: the field is already saying what is missing or wrong.
   */
  onPeriodChange(range: DateRangeValue): void {
    const period = completeRange(range);
    if (!period) return;
    this.startDate.set(period.from);
    this.endDate.set(period.to);
    this.load();
  }
  /**
   * The statement on screen, as a file.
   *
   * Disabled until there is one, because exporting an empty report produces a file that looks like
   * a company with no balances rather than a report that never loaded.
   */
  exportCsv(): void {
    const data = this.report();
    if (!data) return;
    this.exporter.exportTrialBalance(data, this.exportLanguage.language())
      // An export that could not be prepared — the books language's words did not load — says so.
      .catch(() => this.exportFailed.showError('reports.export.failed'));
  }
}
