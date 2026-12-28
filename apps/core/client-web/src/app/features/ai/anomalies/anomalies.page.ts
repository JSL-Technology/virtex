import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { LucideAngularModule, RefreshCw, Sparkles, ThumbsUp, ThumbsDown, RotateCcw } from 'lucide-angular';
import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import {
  composeKey,
  ANOMALY_CATEGORIES,
  ANOMALY_SEVERITIES,
  ANOMALY_STATUSES,
  AnomalySeverity,
  AnomalyStatus,
  AnomalyVerdict,
  AnomalyCategory,
} from '@virtex/shared/types';
import { ListShellComponent } from '../../../shared/components/gestures';
import { VxPagerComponent } from '../../../shared/components/pager';
import { VxBadgeComponent, VxTone } from '../../../shared/components/badge';
import { HasPermissionDirective } from '../../../shared/directives/has-permission.directive';
import { ConsequencesService } from '../../../core/consequences/consequences.service';
import { NotificationService } from '../../../core/services/notification';
import { AiService, Anomaly, EngineRun } from '../data/ai.service';
import { VxEmptyStateComponent } from '../../../shared/components/feedback';
import { refreshable } from '../../../core/http/reads/refreshable';

export const SEVERITY_TONE: Record<AnomalySeverity, VxTone> = {
  CRITICAL: 'danger',
  HIGH: 'danger',
  MEDIUM: 'warning',
  LOW: 'info',
};

/** Evidence fields worth showing, per detector, in the order a reviewer reads them. */
const EVIDENCE_FIELDS: Record<string, string[]> = {
  'rule.duplicate_vendor_bill': ['fiscalNumber', 'total', 'count', 'reason'],
  'rule.sale_below_cost': ['invoiceNumber', 'revenue', 'cost', 'loss', 'margin'],
  'rule.pos_cancellations': ['tickets', 'cancelled', 'cancelledTotal', 'rate', 'typicalRate'],
  'rule.large_inventory_adjustment': ['quantity', 'unitCost', 'value', 'typicalValue', 'direction'],
  'timeseries.branch_sales': ['amount', 'expected', 'direction', 'robustZ'],
  'outlier.invoice': ['invoiceNumber', 'total', 'discountRatio', 'hour', 'lines', 'percentile'],
  'forensic.benford': ['bills', 'mad', 'threshold', 'pValue'],
  'rule.duplicate_customer_payment': ['reference', 'amount', 'count', 'reason'],
  'rule.vendor_overpayment': ['reason', 'billTotal', 'settled', 'excess', 'payments'],
  'rule.three_way_match': ['orderNumber', 'reason', 'valueNotReceived', 'orderTotal', 'billedTotal', 'excess'],
  'rule.returns_spike': ['dispatched', 'returned', 'returnRate', 'previousRate', 'tenantRate'],
  'rule.price_change': ['productName', 'reasons', 'oldPrice', 'newPrice', 'oldCost', 'newCost', 'localHour', 'offHours'],
  'rule.invoiced_price': ['invoiceNumber', 'price', 'typicalPrice', 'direction', 'comparedWith'],
  'rule.discount': ['invoiceNumber', 'discount', 'discountRatio', 'typicalRatio'],
  'rule.post_issue_change': ['action', 'statusBefore', 'fields'],
  'rule.off_hours': ['actions', 'hours', 'shareOfActivityAtThoseHours', 'timezone'],
};

/** Evidence whose values are codes, shown through `ai.anomalies.value.*` rather than as written. */
const TRANSLATED_VALUES = new Set(['direction', 'reason', 'reasons', 'action', 'offHours']);

/**
 * The anomaly inbox: what the engine found unusual in sales, purchases, stock and cash.
 *
 * A finding is evidence for a person, not a verdict. Each one shows what was found and the numbers
 * behind it; a plain-language explanation can be asked for (it is written from that evidence, and
 * costs a credit, so it is on demand); and the person's decision — useful, or a false positive — is
 * what teaches the engine which detectors this company wants to hear from.
 */
@Component({
  selector: 'app-ai-anomalies-page',
  standalone: true,
  imports: [VxEmptyStateComponent, FormsModule, ...VX_FORM_A11Y, TranslateModule, LucideAngularModule, ...FORMAT_PIPES, ListShellComponent, VxPagerComponent, VxBadgeComponent, HasPermissionDirective],
  templateUrl: './anomalies.page.html',
  styleUrls: ['./anomalies.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AnomaliesPage implements OnInit {
  private readonly ai = inject(AiService);
  private readonly consequences = inject(ConsequencesService);
  private readonly notifications = inject(NotificationService);

  protected readonly RunIcon = RefreshCw;
  protected readonly ExplainIcon = Sparkles;
  protected readonly UsefulIcon = ThumbsUp;
  protected readonly DismissIcon = ThumbsDown;
  protected readonly ReopenIcon = RotateCcw;
  protected readonly SEVERITIES = [...ANOMALY_SEVERITIES].reverse();
  protected readonly STATUSES = ANOMALY_STATUSES;
  protected readonly CATEGORIES = ANOMALY_CATEGORIES;
  /** A catalogue key whose leaf comes from data: `('x', 'STOCKOUT_RISK')` → `x.stockout_risk`. */
  protected readonly k = composeKey;
  protected readonly toneOf = (severity: AnomalySeverity) => SEVERITY_TONE[severity];

  private readonly statusRead = refreshable(() => this.ai.status());
  readonly canExplain = computed(() => !!this.statusRead.value()?.anomalies.explanations);

  protected readonly rowsRead = refreshable(
    () =>
      this.ai.anomalies({
        status: this.statusFilter(),
        severity: this.severityFilter(),
        category: this.categoryFilter() || undefined,
        limit: this.limit(),
        offset: (this.page() - 1) * this.limit(),
      }),
    { failed: 'ai.anomalies.load_failed' },
  );
  readonly rows = computed<Anomaly[]>(() => this.rowsRead.value()?.items ?? []);
  /** Of every state, not of the one asked for: it does not move with the filter. */
  readonly byStatus = computed<Partial<Record<AnomalyStatus, number>>>(() => this.rowsRead.latest()?.byStatus ?? {});
  protected readonly lastRunRead = refreshable(() => this.ai.lastAnomalyRun());
  readonly lastRun = computed<EngineRun | null>(() => this.lastRunRead.value() ?? null);
  readonly total = computed(() => this.rowsRead.latest()?.total ?? 0);
  readonly page = signal(1);
  readonly limit = signal(25);
  readonly statusFilter = signal<AnomalyStatus | ''>('OPEN');
  readonly severityFilter = signal<AnomalySeverity | ''>('');
  readonly categoryFilter = signal<AnomalyCategory | ''>('');
  readonly busy = signal<string | null>(null);
  readonly running = signal(false);

  readonly empty = computed(() => !this.rowsRead.loading() && this.rows().length === 0);

  ngOnInit(): void {
    this.statusRead.load();
    this.lastRunRead.load();
    this.rowsRead.load();
  }

  applyFilters(): void {
    this.page.set(1);
    this.rowsRead.load();
  }

  goToPage(page: number): void {
    this.page.set(page);
    this.rowsRead.load();
  }

  changePageSize(size: number): void {
    this.limit.set(size);
    this.applyFilters();
  }

  evidenceOf(anomaly: Anomaly): Array<{ key: string; value: unknown }> {
    const fields = EVIDENCE_FIELDS[anomaly.detector] ?? Object.keys(anomaly.evidence).slice(0, 6);
    return fields
      .filter((key) => anomaly.evidence[key] !== undefined && anomaly.evidence[key] !== null)
      .map((key) => ({ key, value: anomaly.evidence[key] }));
  }

  isNumber(value: unknown): value is number {
    return typeof value === 'number';
  }

  isTranslated(key: string): boolean {
    return TRANSLATED_VALUES.has(key);
  }

  /** A scalar or a list, as the list of values to show. */
  asList(value: unknown): string[] {
    return (Array.isArray(value) ? value : [value]).map((v) => String(v));
  }

  runNow(): void {
    this.running.set(true);
    this.ai.runAnomalies().subscribe({
      next: () => {
        this.running.set(false);
        this.notifications.showInfo('ai.anomalies.run_queued');
        this.lastRunRead.load();
      },
      error: (error: unknown) => {
        this.running.set(false);
        this.notifications.showHttpError(error, 'ai.anomalies.run_failed');
      },
    });
  }

  async verdict(anomaly: Anomaly, verdict: AnomalyVerdict): Promise<void> {
    this.busy.set(anomaly.id);
    await this.consequences.undoable('judge_anomaly', {
      run: (consent) => this.ai.feedback(anomaly.id, verdict, consent),
      undo: () => this.ai.reopen(anomaly.id),
      says: () => ({}),
      changed: () => this.rowsRead.load(),
      failed: 'ai.anomalies.feedback_failed',
    });
    this.busy.set(null);
  }

  reopen(anomaly: Anomaly): void {
    this.busy.set(anomaly.id);
    this.ai.reopen(anomaly.id).subscribe({
      next: () => {
        this.busy.set(null);
        this.rowsRead.load();
      },
      error: (error: unknown) => {
        this.busy.set(null);
        this.notifications.showHttpError(error, 'ai.anomalies.feedback_failed');
      },
    });
  }

  explain(anomaly: Anomaly): void {
    this.busy.set(anomaly.id);
    this.ai.explain(anomaly.id).subscribe({
      next: (updated) => {
        this.busy.set(null);
        this.rowsRead.update((page) => ({ ...page, items: page.items.map((row) => (row.id === updated.id ? { ...row, explanation: updated.explanation } : row)) }));
      },
      error: (error: unknown) => {
        this.busy.set(null);
        this.notifications.showHttpError(error, 'ai.anomalies.explain_failed');
      },
    });
  }
}
