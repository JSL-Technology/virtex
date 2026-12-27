import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';

import { LucideAngularModule, RefreshCw, ChevronDown, ChevronRight } from 'lucide-angular';
import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { composeKey } from '@virtex/shared/types';
import { ListShellComponent } from '../../../shared/components/gestures';
import { VxPagerComponent } from '../../../shared/components/pager';
import { VxBadgeComponent, VxTone } from '../../../shared/components/badge';
import { HasPermissionDirective } from '../../../shared/directives/has-permission.directive';
import { NotificationService } from '../../../core/services/notification';
import { Warehouse, WarehousesService } from '../../masters/data/warehouses.service';
import {
  AiService,
  ForecastSeries,
  ForecastSummary,
  InventoryInsight,
  InventoryStatus,
  SupplierLeadTime,
  TopSeller,
} from '../data/ai.service';
import { ForecastChartComponent } from './forecast-chart.component';
import { RecordLinkDirective } from '../../../shared/components/record-link';
import { VxEmptyStateComponent, VxErrorStateComponent } from '../../../shared/components/feedback';
import { refreshable } from '../../../core/http/reads/refreshable';

/** How each status reads: a risk is a danger, a reorder a warning, excess and dead stock information. */
export const STATUS_TONE: Record<InventoryStatus, VxTone> = {
  STOCKOUT_RISK: 'danger',
  REORDER: 'warning',
  OVERSTOCK: 'info',
  DEAD_STOCK: 'neutral',
  OK: 'ok',
};

export const STATUSES: InventoryStatus[] = ['STOCKOUT_RISK', 'REORDER', 'OVERSTOCK', 'DEAD_STOCK', 'OK'];

/**
 * Demand predictions: what will sell, where, and what to do about the stock.
 *
 * Every number on this screen was computed by the forecasting engine from the stock ledger — none
 * by a language model — and the run that produced it is named in the header with its measured
 * accuracy, so a buyer can judge how far to trust it. Risks come first: a product about to run out
 * before a reorder could arrive is the row someone has to act on today.
 */
@Component({
  selector: 'app-ai-predictions-page',
  standalone: true,
  imports: [
    VxErrorStateComponent,
    VxEmptyStateComponent,
    RecordLinkDirective,
    FormsModule,
    ...VX_FORM_A11Y,
    
    TranslateModule,
    LucideAngularModule,
    ...FORMAT_PIPES,
    ListShellComponent,
    VxPagerComponent,
    VxBadgeComponent,
    HasPermissionDirective,
    ForecastChartComponent,
  ],
  templateUrl: './predictions.page.html',
  styleUrls: ['./predictions.page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PredictionsPage implements OnInit {
  private readonly ai = inject(AiService);
  private readonly warehousesApi = inject(WarehousesService);
  private readonly notifications = inject(NotificationService);

  protected readonly RunIcon = RefreshCw;
  protected readonly OpenIcon = ChevronDown;
  protected readonly ClosedIcon = ChevronRight;
  protected readonly STATUSES = STATUSES;
  /** A catalogue key whose leaf comes from data: `('x', 'STOCKOUT_RISK')` → `x.stockout_risk`. */
  protected readonly k = composeKey;
  protected readonly toneOf = (status: InventoryStatus) => STATUS_TONE[status];

  protected readonly rowsRead = refreshable(
    () =>
      this.ai.insights({
        status: this.statusFilter(),
        warehouseId: this.warehouseFilter() || undefined,
        search: this.search() || undefined,
        sort: this.sort(),
        limit: this.limit(),
        offset: (this.page() - 1) * this.limit(),
      }),
    {
      failed: 'ai.predictions.load_failed',
    },
  );
  readonly rows = computed<InventoryInsight[]>(() => this.rowsRead.value()?.items ?? []);
  protected readonly summaryRead = refreshable(() => this.ai.forecastSummary());
  readonly summary = computed<ForecastSummary | null>(() => this.summaryRead.value() ?? null);
  protected readonly topSellersRead = refreshable(() => this.ai.topByBranch(5));
  readonly topSellers = computed<TopSeller[]>(() => this.topSellersRead.value() ?? []);
  protected readonly leadTimesRead = refreshable(() => this.ai.supplierLeadTimes());
  /** Measured lead time per supplier — what the reorder points are sized against. */
  readonly leadTimes = computed<SupplierLeadTime[]>(() => this.leadTimesRead.value() ?? []);
  protected readonly warehousesRead = refreshable(() => this.warehousesApi.list());
  readonly warehouses = computed<Warehouse[]>(() => this.warehousesRead.value() ?? []);
  readonly total = computed(() => this.rowsRead.latest()?.total ?? 0);
  readonly page = signal(1);
  readonly limit = signal(50);
  readonly search = signal('');
  readonly statusFilter = signal<InventoryStatus | ''>('');
  readonly warehouseFilter = signal('');
  readonly sort = signal<'risk' | 'top_sellers'>('risk');
  readonly running = signal(false);

  readonly expanded = signal<string | null>(null);
  private readonly drawn = signal<InventoryInsight | null>(null);
  protected readonly seriesRead = refreshable(() => this.ai.series(this.drawn()!.productId, this.drawn()!.warehouseId), {
    failed: 'ai.predictions.series_failed',
  });
  readonly series = computed<ForecastSeries | null>(() => this.seriesRead.value() ?? null);

  readonly empty = computed(() => !this.rowsRead.loading() && !this.rowsRead.error() && this.rows().length === 0);
  readonly neverRun = computed(() => !this.summary()?.lastSuccess);
  protected readonly engineOnlineRead = refreshable(() => this.ai.status());
  /** False when the analytics engine is stopped: a queued run will not move until it is back. */
  readonly engineOnline = computed(() => {
    const status = this.engineOnlineRead.value();
    return status === undefined ? true : status.engine?.online !== false;
  });
  readonly runInProgress = computed(() => {
    const status = this.summary()?.lastRun?.status;
    return this.engineOnline() && (status === 'QUEUED' || status === 'RUNNING');
  });
  readonly medianWape = computed(() => {
    const value = this.summary()?.lastSuccess?.metrics?.['medianWape'];
    return typeof value === 'number' ? value : null;
  });

  /** The best sellers of each branch, grouped for the cards at the top. */
  readonly branches = computed(() => {
    const groups = new Map<string, { name: string; items: TopSeller[] }>();
    for (const row of this.topSellers()) {
      const key = row.branchId ?? 'none';
      const group = groups.get(key) ?? { name: row.branchName, items: [] };
      if (group.items.length < 5) group.items.push(row);
      groups.set(key, group);
    }
    return [...groups.values()];
  });

  ngOnInit(): void {
    this.warehousesRead.load();
    this.loadSummary();
    this.rowsRead.load();
    // Said rather than left on «Calculating…» forever (QA R3-M08).
    this.engineOnlineRead.load();
  }

  loadSummary(): void {
    this.summaryRead.load();
    this.topSellersRead.load();
    this.leadTimesRead.load();
  }

  reload(): void {
    this.loadSummary();
    this.rowsRead.load();
  }

  onSearch(term: string): void {
    this.search.set(term);
    this.applyFilters();
  }

  filterStatus(status: InventoryStatus | ''): void {
    this.statusFilter.set(this.statusFilter() === status ? '' : status);
    this.applyFilters();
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

  runNow(): void {
    this.running.set(true);
    this.ai.runForecast().subscribe({
      next: () => {
        this.running.set(false);
        this.notifications.showInfo('ai.predictions.run_queued');
        this.loadSummary();
      },
      error: (error: unknown) => {
        this.running.set(false);
        this.notifications.showHttpError(error, 'ai.predictions.run_failed');
      },
    });
  }

  rowKey(row: InventoryInsight): string {
    return `${row.productId}|${row.warehouseId}`;
  }

  toggle(row: InventoryInsight): void {
    const key = this.rowKey(row);
    if (this.expanded() === key) {
      this.expanded.set(null);
      return;
    }
    this.expanded.set(key);
    this.drawn.set(row);
    this.seriesRead.load();
  }
}
