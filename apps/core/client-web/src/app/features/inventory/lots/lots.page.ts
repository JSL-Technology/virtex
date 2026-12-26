import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';

import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { ListShellComponent } from '../../../shared/components/gestures';
import { VxPagerComponent } from '../../../shared/components/pager';
import { VxBadgeComponent, VxTone } from '../../../shared/components/badge';
import { NotificationService } from '../../../core/services/notification';
import { STOCK_LOT_STATUSES, StockLotRow, StockLotStatus, StockService } from '../data/stock.service';
import { Warehouse, WarehousesService } from '../../masters/data/warehouses.service';
import { VxEmptyStateComponent } from '../../../shared/components/feedback';

/** The expiry windows the screen offers: the ones a pharmacy or a grocer plans with. */
export const EXPIRY_WINDOWS = ['', 'expired', '30', '60', '90', '180'] as const;
export type ExpiryWindow = (typeof EXPIRY_WINDOWS)[number];

export const LOT_STATUS_TONE: Record<StockLotStatus, VxTone> = { ACTIVE: 'ok', QUARANTINE: 'warning', RECALLED: 'danger' };

/** `AAAA-MM-DD`, `days` from the reader's today. */
function dayFromToday(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * Lots and serial numbers (V4): what each lot holds, when it expires, and whether it may be sold.
 *
 * The answer to «what expires this month», «what is held», and — from a lot — «who has it». Each
 * row opens the lot's trace. Opened from the stock screen or a product with `?productId=`, and
 * from the kardex of one warehouse with `?warehouseId=`.
 */
@Component({
  selector: 'app-stock-lots-page',
  standalone: true,
  imports: [VxEmptyStateComponent, FormsModule, ...VX_FORM_A11Y, RouterLink, TranslateModule, ...FORMAT_PIPES, ListShellComponent, VxPagerComponent, VxBadgeComponent],
  templateUrl: './lots.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StockLotsPage implements OnInit {
  private readonly stock = inject(StockService);
  private readonly warehousesApi = inject(WarehousesService);
  private readonly notifications = inject(NotificationService);

  /** From the URL. */
  readonly productId = input<string>();
  readonly warehouseId = input<string>();
  readonly expiring = input<string>();

  protected readonly statuses = STOCK_LOT_STATUSES;
  protected readonly windows = EXPIRY_WINDOWS;
  protected readonly tone = LOT_STATUS_TONE;

  readonly rows = signal<StockLotRow[]>([]);
  readonly warehouses = signal<Warehouse[]>([]);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly total = signal(0);
  readonly page = signal(1);
  readonly limit = signal(100);
  readonly status = signal<StockLotStatus | ''>('');
  readonly warehouseFilter = signal('');
  readonly window = signal<ExpiryWindow>('');
  readonly search = signal('');
  readonly includeEmpty = signal(false);

  readonly empty = computed(() => !this.loading() && !this.error() && this.rows().length === 0);
  readonly narrowed = computed(() => Boolean(this.productId()));

  ngOnInit(): void {
    this.warehouseFilter.set(this.warehouseId() ?? '');
    const expiring = this.expiring() as ExpiryWindow | undefined;
    if (expiring && (EXPIRY_WINDOWS as readonly string[]).includes(expiring)) this.window.set(expiring);
    this.warehousesApi.list().subscribe({
      next: (rows) => this.warehouses.set(rows),
      error: () => this.warehouses.set([]),
    });
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    const window = this.window();
    this.stock
      .lots({
        productId: this.productId() || null,
        warehouseId: this.warehouseFilter() || null,
        status: this.status() || null,
        expiringBefore: window === '' ? null : window === 'expired' ? dayFromToday(0) : dayFromToday(Number(window) + 1),
        search: this.search().trim() || null,
        includeEmpty: this.includeEmpty() || undefined,
        page: this.page(),
        limit: this.limit(),
      })
      .subscribe({
        next: (result) => {
          this.rows.set(result.items);
          this.total.set(result.total);
          this.loading.set(false);
        },
        error: (error: unknown) => {
          this.error.set(this.notifications.httpErrorMessage(error, 'inventory.lots.load_failed'));
          this.loading.set(false);
        },
      });
  }

  applyFilters(): void {
    this.page.set(1);
    this.load();
  }

  goToPage(page: number): void {
    this.page.set(page);
    this.load();
  }

  changePageSize(size: number): void {
    this.limit.set(size);
    this.applyFilters();
  }

  protected statusKey(status: StockLotStatus): string {
    return `inventory.lots.status.${status.toLowerCase()}`;
  }

  protected windowKey(window: ExpiryWindow): string {
    return window === '' ? 'inventory.lots.window.any' : window === 'expired' ? 'inventory.lots.window.expired' : 'inventory.lots.window.days';
  }

  protected trackingKey(row: StockLotRow): string {
    return row.trackingMethod === 'SERIAL_NUMBER' ? 'inventory.lots.kind.serial' : 'inventory.lots.kind.lot';
  }
}
