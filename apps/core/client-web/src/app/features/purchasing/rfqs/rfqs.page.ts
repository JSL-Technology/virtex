import { ChangeDetectionStrategy, Component, OnInit, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LucideAngularModule, Plus } from 'lucide-angular';
import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import type { RfqStatusValue } from '@virtex/shared/types';
import { ListShellComponent } from '../../../shared/components/gestures';
import { VxEmptyStateComponent } from '../../../shared/components/feedback';
import { VxBadgeComponent, VxTone } from '../../../shared/components/badge';
import { HasPermissionDirective } from '../../../shared/directives/has-permission.directive';
import { RowLinkDirective } from '../../../shared/directives/row-link.directive';
import { PurchasingService, Rfq } from '../data/purchasing.service';
import { refreshable } from '../../../core/http/reads/refreshable';

export const RFQ_TONE: Record<RfqStatusValue, VxTone> = { DRAFT: 'neutral', SENT: 'info', AWARDED: 'ok', CANCELLED: 'danger' };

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

  protected readonly NewIcon = Plus;
  protected readonly tones = RFQ_TONE;
  protected readonly rfqsRead = refreshable(() => this.purchasing.rfqs(), { failed: 'purchasing.rfqs.load_failed' });
  readonly rfqs = computed<Rfq[]>(() => this.rfqsRead.value() ?? []);
  readonly empty = computed(() => !this.rfqsRead.loading() && !this.rfqsRead.error() && this.rfqs().length === 0);

  ngOnInit(): void {
    this.rfqsRead.load();
  }
}
