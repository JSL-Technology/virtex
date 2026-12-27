import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';

import { LucideAngularModule, ArrowLeftRight, ClipboardCheck } from 'lucide-angular';
import { composeKey, STOCK_LEVELS, StockLevel } from '@virtex/shared/types';
import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { ListShellComponent } from '../../../shared/components/gestures';
import { VxPagerComponent } from '../../../shared/components/pager';
import { HasPermissionDirective } from '../../../shared/directives/has-permission.directive';
import { StockOnHandRow, StockService } from '../data/stock.service';
import { Warehouse, WarehousesService } from '../../masters/data/warehouses.service';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { VxEmptyStateComponent } from '../../../shared/components/feedback';
import { refreshable } from '../../../core/http/reads/refreshable';

/**
 * Stock on hand: what each warehouse holds of each product, valued at average cost.
 *
 * The screen every inventory module opens with (MMBE, Inventory Item Locations, Odoo's on-hand
 * report) and the one this product did not have: the quantity lived on the product, one number for
 * the whole company, edited in the product form. Each row opens its kardex.
 */
@Component({
  selector: 'app-stock-page',
  standalone: true,
  imports: [VxEmptyStateComponent, FormsModule, ...VX_FORM_A11Y, RouterLink, TranslateModule, LucideAngularModule, ...FORMAT_PIPES, ListShellComponent, VxPagerComponent, HasPermissionDirective],
  templateUrl: './stock.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StockPage implements OnInit {
  private readonly stock = inject(StockService);
  private readonly warehousesApi = inject(WarehousesService);

  /** From the URL: `?warehouseId=` opens the screen on one warehouse; `?level=out`, on what has run out. */
  readonly warehouseId = input<string>();
  readonly level = input<string>();

  protected readonly AdjustIcon = ClipboardCheck;
  protected readonly TransferIcon = ArrowLeftRight;

  protected readonly rowsRead = refreshable(
    () =>
      this.stock.onHand({
        warehouseId: this.warehouseFilter() || null,
        search: this.search() || undefined,
        level: this.levelFilter() || undefined,
        // What runs short always brings its rows at zero: they are the ones asked for.
        includeZero: (!this.levelFilter() && this.includeZero()) || undefined,
        page: this.page(),
        limit: this.limit(),
      }),
    {
      failed: 'inventory.stock.load_failed',
    },
  );
  readonly rows = computed<StockOnHandRow[]>(() => this.rowsRead.value()?.items ?? []);
  protected readonly warehousesRead = refreshable(() => this.warehousesApi.list());
  readonly warehouses = computed<Warehouse[]>(() => this.warehousesRead.value() ?? []);
  readonly total = computed(() => this.rowsRead.latest()?.total ?? 0);
  /** How many products those rows are about: what the alert that leads here counts. */
  readonly products = computed(() => this.rowsRead.value()?.products ?? 0);
  readonly totalValue = computed(() => this.rowsRead.value()?.totalValue ?? 0);
  readonly page = signal(1);
  readonly limit = signal(100);
  readonly search = signal('');
  readonly warehouseFilter = signal<string>('');
  readonly includeZero = signal(false);
  readonly levelFilter = signal<StockLevel | ''>('');
  protected readonly levels = STOCK_LEVELS;
  protected readonly k = composeKey;

  readonly empty = computed(() => !this.rowsRead.loading() && !this.rowsRead.error() && this.rows().length === 0);

  ngOnInit(): void {
    this.warehouseFilter.set(this.warehouseId() ?? '');
    this.levelFilter.set(STOCK_LEVELS.find((level) => level === this.level()) ?? '');
    this.warehousesRead.load();
    this.rowsRead.load();
  }

  onSearch(term: string): void {
    this.search.set(term);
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

  protected belowReorder(row: StockOnHandRow): boolean {
    return row.reorderLevel !== null && row.reorderLevel > 0 && row.quantityOnHand <= row.reorderLevel;
  }
}
