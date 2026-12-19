import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';

import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { ListShellComponent } from '../../../shared/components/gestures';
import { VxPagerComponent } from '../../../shared/components/pager';
import { NotificationService } from '../../../core/services/notification';
import {
  STOCK_RESERVATION_STATUSES,
  StockReservationRow,
  StockReservationStatus,
  StockService,
} from '../data/stock.service';
import { Warehouse, WarehousesService } from '../../masters/data/warehouses.service';

/**
 * Stock reservations: what each warehouse has set aside, for which document, and what became of it
 * (audit 2026-11-07, INV-07).
 *
 * An accepted quote sets its goods aside; the invoice it becomes takes the reservation over, and
 * issuing it consumes what left the warehouse and frees the rest. Rejecting the quote or discarding
 * the draft frees it all. This screen is the answer to "why can I not sell what the stock screen
 * says we have": each open row names the document holding the goods and links to it.
 *
 * Opened from the stock screen with `?productId=&warehouseId=`, or from a quote with
 * `?sourceType=quote&sourceId=`.
 */
@Component({
  selector: 'app-stock-reservations-page',
  standalone: true,
  imports: [FormsModule, ...VX_FORM_A11Y, RouterLink, TranslateModule, ...FORMAT_PIPES, ListShellComponent, VxPagerComponent],
  templateUrl: './reservations.page.html',
  styleUrls: ['../../../shared/styles/document-list.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StockReservationsPage implements OnInit {
  private readonly stock = inject(StockService);
  private readonly warehousesApi = inject(WarehousesService);
  private readonly notifications = inject(NotificationService);

  /** From the URL. */
  readonly productId = input<string>();
  readonly warehouseId = input<string>();
  readonly sourceType = input<string>();
  readonly sourceId = input<string>();

  protected readonly statuses = STOCK_RESERVATION_STATUSES;

  readonly rows = signal<StockReservationRow[]>([]);
  readonly warehouses = signal<Warehouse[]>([]);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly total = signal(0);
  readonly page = signal(1);
  readonly limit = signal(100);
  readonly status = signal<StockReservationStatus | 'ALL'>('OPEN');
  readonly warehouseFilter = signal('');

  readonly empty = computed(() => !this.loading() && !this.error() && this.rows().length === 0);
  /** Narrowed by the URL to one product or one document: said, and undone with one click. */
  readonly narrowed = computed(() => Boolean(this.productId() || this.sourceId()));

  ngOnInit(): void {
    this.warehouseFilter.set(this.warehouseId() ?? '');
    this.warehousesApi.list().subscribe({
      next: (rows) => this.warehouses.set(rows),
      error: () => this.warehouses.set([]),
    });
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.stock
      .reservations({
        status: this.status(),
        warehouseId: this.warehouseFilter() || null,
        productId: this.productId() || null,
        sourceType: this.sourceType() || null,
        sourceId: this.sourceId() || null,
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
          this.error.set(this.notifications.httpErrorMessage(error, 'inventory.reservations.load_failed'));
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

  /** The document holding the goods, where this product opens it; null for a type it has no screen for. */
  protected documentLink(row: StockReservationRow): string | null {
    switch (row.sourceType) {
      case 'quote':
        return `/quotes/${row.sourceId}/edit`;
      case 'invoice':
        return `/invoices/${row.sourceId}`;
      default:
        return null;
    }
  }

  protected sourceTypeKey(type: string): string {
    return `inventory.reservations.source.${type}`;
  }

  protected statusKey(status: StockReservationStatus): string {
    return `inventory.reservations.status.${status.toLowerCase()}`;
  }

  protected reasonKey(reason: string): string {
    return `inventory.reservations.reason.${reason}`;
  }
}
