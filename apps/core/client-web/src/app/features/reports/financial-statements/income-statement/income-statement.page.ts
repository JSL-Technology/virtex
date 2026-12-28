import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { LucideAngularModule, Calendar, FileDown, RefreshCw } from 'lucide-angular';

import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { StatementExportService } from '../../../../core/export/statement-export.service';
import {
  FinancialReportingService,
  IncomeStatementReport,
  StatementBlock,
} from '../../../../core/api/financial-reporting.service';
import { defaultPeriod } from '../report-period';
import { VxAmountComponent } from '../../../../shared/components/amount';
import { VxDimensionFilterComponent } from '../../../accounting/dimensions/dimension-filter.component';
import { ACCOUNTING_PRESETS, DateRangeValue, VxDateRangeComponent, completeRange } from '../../../../shared/components/date';
import { ExportLanguagePreference } from '../../../../core/export/export-language';
import { VxExportLanguageComponent } from '../../../../shared/components/export-language';
import { NotificationService } from '../../../../core/services/notification';
import { PageShellComponent } from '../../../../shared/components/gestures';

/**
 * The income statement.
 *
 * There was no page for it. `getIncomeStatement` had been on the server the whole time, computing
 * revenue, cost of sales, gross profit, operating expenses and the net result from posted entries,
 * and the only financial statement the product rendered was a balance sheet made of invented
 * numbers.
 *
 * Gross margin is the one figure derived here, because it is a ratio of two figures the server
 * already sent rather than a re-addition of the ledger.
 */
@Component({
  selector: 'app-income-statement-page',
  standalone: true,
  imports: [PageShellComponent, VxExportLanguageComponent, CommonModule, LucideAngularModule, TranslateModule, ...FORMAT_PIPES, VxAmountComponent, VxDimensionFilterComponent, VxDateRangeComponent],
  templateUrl: './income-statement.page.html',
  styleUrls: ['../balance-sheet/balance-sheet.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IncomeStatementPage {
  private readonly reports = inject(FinancialReportingService);
  private readonly exporter = inject(StatementExportService);
  /** The language this person exports statements in: theirs, the books', or both. */
  protected readonly exportLanguage = inject(ExportLanguagePreference);
  private readonly exportFailed = inject(NotificationService);

  protected readonly CalendarIcon = Calendar;
  protected readonly ExportIcon = FileDown;
  protected readonly RefreshIcon = RefreshCw;

  readonly startDate = signal(defaultPeriod().startDate);
  readonly endDate = signal(defaultPeriod().endDate);
  readonly report = signal<IncomeStatementReport | null>(null);
  readonly loading = signal(true);
  /** The analytic filter, `{}` for the whole company. */
  readonly dimensions = signal<Record<string, string>>({});
  readonly failed = signal(false);

  /** Null rather than zero when there is no revenue: a margin on nothing is not 0 %, it is absent. */
  readonly grossMargin = computed(() => {
    const report = this.report();
    if (!report || report.revenue.total === 0) return null;
    return report.grossProfit / report.revenue.total;
  });

  constructor() {
    this.load();
  }

  /** Income and expenses outside the operation: each under its own title, and only if there are any. */
  protected afterOperations(report: IncomeStatementReport): Array<StatementBlock & { titleKey: string }> {
    return [
      { titleKey: 'accounting.categories.non_operating_revenue', ...report.nonOperating.income },
      { titleKey: 'accounting.categories.non_operating_expense', ...report.nonOperating.expenses },
    ].filter((block) => block.accounts.length > 0);
  }

  onDimensionFilter(filter: Record<string, string>): void {
    this.dimensions.set(filter);
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.reports.incomeStatement(this.startDate(), this.endDate(), { dimensions: this.dimensions() }).subscribe({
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
    this.exporter.exportIncomeStatement(data, this.exportLanguage.language())
      // An export that could not be prepared — the books language's words did not load — says so.
      .catch(() => this.exportFailed.showError('reports.export.failed'));
  }
}
