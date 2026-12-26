import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { LucideAngularModule, AlertTriangle, Calendar, FileDown, RefreshCw } from 'lucide-angular';

import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { StatementExportService } from '../../../../core/export/statement-export.service';
import {
  CashFlowStatementReport,
  FinancialReportingService,
} from '../../../../core/api/financial-reporting.service';
import { defaultPeriod } from '../report-period';
import { VxAmountComponent } from '../../../../shared/components/amount';
import { ACCOUNTING_PRESETS, DateRangeValue, VxDateRangeComponent, completeRange } from '../../../../shared/components/date';
import { ExportLanguagePreference } from '../../../../core/export/export-language';
import { VxExportLanguageComponent } from '../../../../shared/components/export-language';
import { NotificationService } from '../../../../core/services/notification';
import { PageShellComponent } from '../../../../shared/components/gestures';

/**
 * The statement of cash flows.
 *
 * Built by the indirect method on the server: the result of the period, adjusted for the movements
 * that did not touch cash, split into operating, investing and financing. It ties to the change in
 * the cash accounts by construction — the statement is derived from those movements rather than
 * assembled beside them — so `unexplainedDifference` is zero, and a non-zero value would mean the
 * derivation itself is wrong. It is shown for exactly that reason.
 */
@Component({
  selector: 'app-cash-flow-page',
  standalone: true,
  imports: [PageShellComponent, VxExportLanguageComponent, CommonModule, LucideAngularModule, TranslateModule, ...FORMAT_PIPES, VxAmountComponent, VxDateRangeComponent],
  templateUrl: './cash-flow.page.html',
  styleUrls: ['../balance-sheet/balance-sheet.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CashFlowPage {
  private readonly reports = inject(FinancialReportingService);
  private readonly exporter = inject(StatementExportService);
  /** The language this person exports statements in: theirs, the books', or both. */
  protected readonly exportLanguage = inject(ExportLanguagePreference);
  private readonly exportFailed = inject(NotificationService);

  protected readonly CalendarIcon = Calendar;
  protected readonly ExportIcon = FileDown;
  protected readonly RefreshIcon = RefreshCw;
  protected readonly WarningIcon = AlertTriangle;

  readonly startDate = signal(defaultPeriod().startDate);
  readonly endDate = signal(defaultPeriod().endDate);
  readonly report = signal<CashFlowStatementReport | null>(null);
  readonly loading = signal(true);
  readonly failed = signal(false);

  constructor() {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.reports.cashFlowStatement(this.startDate(), this.endDate()).subscribe({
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
    this.exporter.exportCashFlow(data, this.exportLanguage.language())
      // An export that could not be prepared — the books language's words did not load — says so.
      .catch(() => this.exportFailed.showError('reports.export.failed'));
  }
}
