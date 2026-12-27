import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import { LucideAngularModule, Printer, Sparkles } from 'lucide-angular';
import { FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { NotificationService } from '../../../core/services/notification';
import { ManagerReport, ManagerReportService, ManagerReportSummary } from './manager-report.service';
import { VxEmptyStateComponent, VxErrorStateComponent, VxSpinnerComponent } from '../../../shared/components/feedback';
import { PageShellComponent } from '../../../shared/components/gestures';
import { refreshable } from '../../../core/http/reads/refreshable';

const POLL_MS = 5000;
const pending = (status: string | undefined | null) => status === 'QUEUED' || status === 'RUNNING';

/** `YYYY-MM` of the month before `date`. */
export function previousPeriod(date = new Date()): string {
  const d = new Date(date.getFullYear(), date.getMonth() - 1, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * Analysis › Manager's report.
 *
 * The month in a few paragraphs for whoever runs the company: how it went, where cash is heading,
 * who owes and who is owed, what inventory and the anomaly checks say, and what to do next month.
 * Written on the 1st for the month that ended, and on request for any closed month, from the
 * figures the system computed — every figure in it is one of those, checked before it is stored.
 * Printed (or saved as PDF) from the browser.
 */
@Component({
  selector: 'app-manager-report-page',
  standalone: true,
  imports: [VxErrorStateComponent, VxSpinnerComponent, PageShellComponent, VxEmptyStateComponent, FormsModule, TranslatePipe, LucideAngularModule, ...FORMAT_PIPES, ...VX_FORM_A11Y],
  templateUrl: './manager-report.page.html',
  styleUrl: './manager-report.page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ManagerReportPage implements OnInit {
  private readonly api = inject(ManagerReportService);
  private readonly notifications = inject(NotificationService);
  private readonly route = inject(ActivatedRoute);

  protected readonly WriteIcon = Sparkles;
  protected readonly PrintIcon = Printer;

  protected readonly reportsRead = refreshable(() => this.api.list(), {
    failed: 'ai.manager_report.load_failed',
    answered: (rows) => {
      if (this.shown()) return;
      const first = this.route.snapshot.queryParamMap.get('id') ?? rows.find((row) => row.status === 'SUCCEEDED')?.id ?? rows[0]?.id;
      if (first) this.open(first);
    },
  });
  readonly reports = computed<ManagerReportSummary[]>(() => this.reportsRead.value() ?? []);
  private readonly shown = signal<string | null>(null);
  /** The one on screen; while it is being written, looked at again until it is. */
  protected readonly reportRead = refreshable(() => this.api.get(this.shown()!), {
    failed: 'ai.manager_report.load_failed',
    answered: (report) => {
      if (report.period) this.period.set(report.period);
      // The list names each one's state.
      if (this.reports().some((row) => row.id === report.id && row.status !== report.status)) this.reportsRead.load();
    },
    again: (report) => pending(report.status) && POLL_MS,
  });
  readonly report = computed<ManagerReport | null>(() => this.reportRead.value() ?? null);
  readonly requesting = signal(false);
  /** The month asked for, `YYYY-MM`; the latest closed one by default. */
  readonly period = signal(previousPeriod());
  readonly maxPeriod = previousPeriod();

  readonly content = computed(() => this.report()?.content ?? null);
  readonly writing = computed(() => pending(this.report()?.status));
  readonly unavailable = computed(() => (this.report()?.facts?.['unavailable'] as string[] | undefined) ?? []);

  ngOnInit(): void {
    this.reportsRead.load();
  }

  open(id: string): void {
    this.shown.set(id);
    this.reportRead.load();
  }

  write(): void {
    this.requesting.set(true);
    this.api.request(this.period()).subscribe({
      next: (report) => {
        this.requesting.set(false);
        this.shown.set(report.id);
        this.reportRead.set(report);
        this.reportsRead.load();
      },
      error: (error) => {
        this.requesting.set(false);
        this.notifications.showHttpError(error, 'ai.manager_report.request_failed');
      },
    });
  }

  print(): void {
    window.print();
  }
}
