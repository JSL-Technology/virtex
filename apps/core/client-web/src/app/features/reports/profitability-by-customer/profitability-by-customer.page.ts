import { FormsModule } from '@angular/forms';
import { VxBranchPickerComponent } from '../../../shared/components/branch-picker';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { LucideAngularModule, AlertTriangle, Calendar, FileDown, RefreshCw } from 'lucide-angular';

import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import {
  ProfitabilityApiService,
  ProfitabilityReport,
} from '../../../core/api/profitability.service';
import { StatementExportService } from '../../../core/export/statement-export.service';
import { defaultPeriod } from '../financial-statements/report-period';
import { ACCOUNTING_PRESETS, DateRangeValue, VxDateRangeComponent, completeRange } from '../../../shared/components/date';
import { VX_SORT, sortable } from '../../../shared/components/sort';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { ExportLanguagePreference } from '../../../core/export/export-language';
import { VxExportLanguageComponent } from '../../../shared/components/export-language';
import { NotificationService } from '../../../core/services/notification';
import { NonePipe } from '../../../core/http/reads/none.pipe';
import { PageShellComponent } from '../../../shared/components/gestures';

/**
 * Gross margin by customer.
 *
 * Its sibling page's note applies here word for word: three invented rows, no request, no
 * server-side report to make one to. Both now read the same endpoint, which derives the figures
 * from the invoices that were actually issued.
 */
@Component({
  selector: 'app-profitability-by-customer-page',
  standalone: true,
  imports: [PageShellComponent, NonePipe, VxExportLanguageComponent, ...VX_SORT, CommonModule, LucideAngularModule, TranslateModule, ...FORMAT_PIPES, VxDateRangeComponent, FormsModule, ...VX_FORM_A11Y, VxBranchPickerComponent],
  templateUrl: './profitability-by-customer.page.html',
  styleUrls: ['./profitability-by-customer.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProfitabilityByCustomerPage {
  /** Sortable by its headers (QA B-01). */
  readonly table = sortable(() => this.report()?.rows);
  private readonly api = inject(ProfitabilityApiService);
  private readonly exporter = inject(StatementExportService);
  /** The language this person exports statements in: theirs, the books', or both. */
  protected readonly exportLanguage = inject(ExportLanguagePreference);
  private readonly exportFailed = inject(NotificationService);

  protected readonly ExportIcon = FileDown;
  protected readonly RefreshIcon = RefreshCw;
  protected readonly CalendarIcon = Calendar;
  protected readonly WarningIcon = AlertTriangle;

  readonly startDate = signal(defaultPeriod().startDate);
  readonly endDate = signal(defaultPeriod().endDate);
  /** Empty: every branch the reader may see. */
  readonly branchFilter = signal<string | null>(null);
  readonly report = signal<ProfitabilityReport | null>(null);
  readonly loading = signal(true);
  readonly failed = signal(false);

  readonly isEmpty = computed(() => (this.report()?.rows.length ?? 0) === 0);

  constructor() {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.api
      .byCustomer({ startDate: this.startDate(), endDate: this.endDate(), branchId: this.branchFilter() })
      .subscribe({
        next: (report) => {
          this.report.set(report);
          this.loading.set(false);
        },
        error: () => {
          this.failed.set(true);
          this.loading.set(false);
        },
      });
  }

  onBranchChange(branchId: string | null): void {
    this.branchFilter.set(branchId);
    this.load();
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

  /** The report on screen, as a file. Disabled until there is one. */
  exportCsv(): void {
    const data = this.report();
    if (!data) return;
    this.exporter.exportProfitability(data, 'customer', this.exportLanguage.language())
      // An export that could not be prepared — the books language's words did not load — says so.
      .catch(() => this.exportFailed.showError('reports.export.failed'));
  }
}
