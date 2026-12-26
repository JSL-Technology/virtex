import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LucideAngularModule, Plus } from 'lucide-angular';
import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { ListShellComponent } from '../../../shared/components/gestures';
import { VxEmptyStateComponent } from '../../../shared/components/feedback';
import { VxBadgeComponent, VxTone } from '../../../shared/components/badge';
import { HasPermissionDirective } from '../../../shared/directives/has-permission.directive';
import { RowLinkDirective } from '../../../shared/directives/row-link.directive';
import { NotificationService } from '../../../core/services/notification';
import { PurchasingService, Rfq, RfqStatus } from '../data/purchasing.service';

export const RFQ_TONE: Record<RfqStatus, VxTone> = { DRAFT: 'neutral', SENT: 'info', AWARDED: 'ok', CANCELLED: 'danger' };

/**
 * Requests for quotation (audit 2026-11-07, CMP-15): what was asked of several suppliers, and where
 * each request stands. A request is written in a window of its own and read in another: this page
 * kept its creation form open above the list and opened the record under it (V-16).
 */
@Component({
  selector: 'app-rfqs-page',
  imports: [RouterLink, LucideAngularModule, TranslateModule, ...FORMAT_PIPES, ListShellComponent, VxEmptyStateComponent, VxBadgeComponent, HasPermissionDirective, RowLinkDirective],
  templateUrl: './rfqs.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RfqsPage implements OnInit {
  private readonly purchasing = inject(PurchasingService);
  private readonly notifications = inject(NotificationService);

  protected readonly NewIcon = Plus;
  protected readonly tones = RFQ_TONE;

  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly rfqs = signal<Rfq[]>([]);
  readonly empty = computed(() => !this.loading() && !this.error() && this.rfqs().length === 0);

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.purchasing.rfqs().subscribe({
      next: (rows) => {
        this.rfqs.set(rows);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.error.set(this.notifications.httpErrorMessage(error, 'purchasing.rfqs.load_failed'));
        this.loading.set(false);
      },
    });
  }
}
