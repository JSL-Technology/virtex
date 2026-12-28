import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { KeyValuePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TranslatePipe } from '@ngx-translate/core';
import { LucideAngularModule, RefreshCw, Sparkles, FlaskConical } from 'lucide-angular';
import { FORMAT_PIPES, VxNumberInputDirective } from '@virtex/shared/ui-i18n';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { composeKey, CashflowItemKind, CashflowItemSort } from '@virtex/shared/types';
import { NotificationService } from '../../../core/services/notification';
import { CashflowChartComponent } from './cashflow-chart.component';
import { AiReport, CashflowDocument, CashflowOverview, CashflowScenarioInput, CashflowScenarioResult, CashflowService, CashflowMetrics, CashflowProjection } from './cashflow.service';
import { AiService } from '../data/ai.service';
import { NonePipe } from '../../../core/http/reads/none.pipe';
import { PageShellComponent } from '../../../shared/components/gestures';
import { refreshable } from '../../../core/http/reads/refreshable';

const POLL_MS = 5000;
const pending = (status: string | undefined | null) => status === 'QUEUED' || status === 'RUNNING';

/**
 * Treasury › Projected cash flow.
 *
 * The balance the company is heading to over the next weeks, as a band of the likely, from the
 * nightly simulation (open invoices on both sides, how this company's customers and the company
 * itself really pay, the sales and spending not yet invoiced, payroll). With the documents that
 * decide it, a cash plan written from those figures on request, and what-if scenarios beside the
 * projection — never over it.
 */
@Component({
  selector: 'app-cashflow-page',
  standalone: true,
  imports: [PageShellComponent, NonePipe, VxNumberInputDirective, FormsModule, KeyValuePipe, TranslatePipe, LucideAngularModule, ...FORMAT_PIPES, ...VX_FORM_A11Y, CashflowChartComponent],
  templateUrl: './cashflow.page.html',
  styleUrl: './cashflow.page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CashflowPage implements OnInit {
  private readonly api = inject(CashflowService);
  private readonly notifications = inject(NotificationService);

  protected readonly RefreshIcon = RefreshCw;
  protected readonly PlanIcon = Sparkles;
  protected readonly ScenarioIcon = FlaskConical;
  protected readonly k = composeKey;

  /** While anything is being computed or written, each read looks again every few seconds. */
  protected readonly overviewRead = refreshable(() => this.api.overview(), {
    failed: 'ai.cashflow.load_failed',
    answered: ({ projection }) => {
      if (projection) this.documentsRead.load();
    },
    again: (): number | false => this.runInProgress() && POLL_MS,
  });
  readonly overview = computed<CashflowOverview | null>(() => this.overviewRead.value() ?? null);
  readonly refreshing = signal(false);

  readonly docKind = signal<CashflowItemKind>('RECEIVABLE');
  readonly docSort = signal<CashflowItemSort>('risk');
  protected readonly documentsRead = refreshable(() => this.api.documents(this.docKind(), this.docSort(), 25));
  readonly documents = computed<CashflowDocument[]>(() => this.documentsRead.value()?.items ?? []);
  readonly documentsTotal = computed(() => this.documentsRead.value()?.total ?? 0);

  protected readonly planRead = refreshable(() => this.api.plan(), { again: (plan) => pending(plan?.status) && POLL_MS });
  readonly plan = computed<AiReport | null>(() => this.planRead.value() ?? null);

  readonly scenarioInput = signal<CashflowScenarioInput>({ salesChange: 0, collectionDelayDays: 0, extraMonthlyExpense: 0, oneOffAmount: 0, oneOffDay: 0 });
  private readonly scenarioRun = signal<string | null>(null);
  private readonly scenarioRead = refreshable(() => this.api.scenario(this.scenarioRun()!), {
    answered: ({ run }) => {
      if (run.status === 'FAILED') this.notifications.showError('ai.cashflow.scenario_failed');
    },
    again: ({ run }) => pending(run.status) && POLL_MS,
  });
  readonly scenarioResult = computed<CashflowScenarioResult | null>(() => this.scenarioRead.value() ?? null);
  private readonly scenarioSending = signal(false);
  readonly scenarioRunning = computed<boolean>(() => this.scenarioSending() || pending(this.scenarioResult()?.run.status));
  /** The scenario against the projection, in words; asked for once the scenario has run. */
  private readonly narrativeRead = refreshable(() => this.api.scenarioNarrative(this.scenarioRun()!), {
    again: (report) => pending(report?.status) && POLL_MS,
  });
  readonly scenarioNarrative = computed<AiReport | null>(() => this.narrativeRead.value() ?? null);

  readonly projection = computed<CashflowProjection | null>(() => this.overview()?.projection ?? null);
  readonly metrics = computed<CashflowMetrics | null>(() => this.projection()?.metrics ?? null);
  readonly currency = computed(() => this.projection()?.baseCurrency ?? null);
  protected readonly engineOnlineRead = refreshable(() => this.aiStatus.status());
  /** False when the analytics engine is stopped: a queued projection will not move (QA R3-M08). */
  readonly engineOnline = computed(() => {
    const status = this.engineOnlineRead.value();
    return status === undefined ? true : status.engine?.online !== false;
  });
  readonly runInProgress = computed<boolean>(() => this.engineOnline() && pending(this.overview()?.latest?.status));
  private readonly aiStatus = inject(AiService);
  readonly risk = computed<'high' | 'medium' | 'low'>(() => {
    const p = this.metrics()?.shortfallProbability ?? 0;
    return p >= 0.3 ? 'high' : p >= 0.1 ? 'medium' : 'low';
  });
  readonly scenarioMetrics = computed(() => this.scenarioResult()?.scenario?.metrics ?? null);

  ngOnInit(): void {
    this.overviewRead.load();
    this.planRead.load();
    this.engineOnlineRead.load();
  }

  refresh(): void {
    this.refreshing.set(true);
    this.api.refresh(this.metrics()?.threshold ?? 0).subscribe({
      next: (run) => {
        this.refreshing.set(false);
        this.overviewRead.set({ latest: run, projection: this.projection() });
      },
      error: (err) => {
        this.refreshing.set(false);
        this.notifications.showHttpError(err, 'ai.cashflow.refresh_failed');
      },
    });
  }

  setDocKind(kind: CashflowItemKind): void {
    this.docKind.set(kind);
    this.documentsRead.load();
  }

  setDocSort(sort: CashflowItemSort): void {
    this.docSort.set(sort);
    this.documentsRead.load();
  }

  requestPlan(): void {
    this.api.requestPlan().subscribe({
      next: (report) => {
        this.planRead.set(report);
      },
      error: (err) => this.notifications.showHttpError(err, 'ai.cashflow.plan_failed'),
    });
  }

  updateScenario(field: keyof CashflowScenarioInput, value: number | string): void {
    const number = Number(value);
    this.scenarioInput.update((input) => ({ ...input, [field]: Number.isFinite(number) ? number : 0 }));
  }

  runScenario(): void {
    const input = this.scenarioInput();
    // The form asks for a percentage; the API takes a fraction.
    const payload: CashflowScenarioInput = { ...input, salesChange: (input.salesChange ?? 0) / 100 };
    this.scenarioSending.set(true);
    this.api.runScenario(payload, this.metrics()?.threshold ?? 0).subscribe({
      next: (run) => {
        this.scenarioSending.set(false);
        this.scenarioRun.set(run.id);
        this.scenarioRead.set({ run, scenario: null, baseline: this.projection() });
        this.narrativeRead.clear();
      },
      error: (err) => {
        this.scenarioSending.set(false);
        this.notifications.showHttpError(err, 'ai.cashflow.scenario_failed');
      },
    });
  }

  explainScenario(): void {
    const run = this.scenarioResult()?.run;
    if (!run || run.status !== 'SUCCEEDED') return;
    this.api.requestScenarioNarrative(run.id).subscribe({
      next: (report) => {
        this.narrativeRead.set(report);
      },
      error: (err) => this.notifications.showHttpError(err, 'ai.cashflow.scenario.explain_failed'),
    });
  }

  delta(scenario: number | undefined, baseline: number | undefined): number | null {
    return scenario === undefined || baseline === undefined ? null : scenario - baseline;
  }
}
