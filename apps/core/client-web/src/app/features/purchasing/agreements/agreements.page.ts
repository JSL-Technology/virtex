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
import { AgreementStatus, PurchaseAgreement, PurchasingService } from '../data/purchasing.service';

export const AGREEMENT_TONE: Record<AgreementStatus, VxTone> = { DRAFT: 'neutral', ACTIVE: 'ok', CLOSED: 'info', CANCELLED: 'danger' };

/**
 * Purchase agreements — blanket orders (audit 2026-11-07, CMP-15): the prices agreed with each
 * supplier, for how long, and where each agreement stands. An agreement is written in a window of
 * its own and read in another; the three used to share this page (V-16).
 */
@Component({
  selector: 'app-purchase-agreements-page',
  imports: [RouterLink, LucideAngularModule, TranslateModule, ...FORMAT_PIPES, ListShellComponent, VxEmptyStateComponent, VxBadgeComponent, HasPermissionDirective, RowLinkDirective],
  templateUrl: './agreements.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PurchaseAgreementsPage implements OnInit {
  private readonly purchasing = inject(PurchasingService);
  private readonly notifications = inject(NotificationService);

  protected readonly NewIcon = Plus;
  protected readonly tones = AGREEMENT_TONE;

  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly agreements = signal<PurchaseAgreement[]>([]);
  readonly empty = computed(() => !this.loading() && !this.error() && this.agreements().length === 0);

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.purchasing.agreements().subscribe({
      next: (rows) => {
        this.agreements.set(rows);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        this.error.set(this.notifications.httpErrorMessage(error, 'purchasing.agreements.load_failed'));
        this.loading.set(false);
      },
    });
  }
}
