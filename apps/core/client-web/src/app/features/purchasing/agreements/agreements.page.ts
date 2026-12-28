import { ChangeDetectionStrategy, Component, OnInit, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LucideAngularModule, Plus } from 'lucide-angular';
import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import type { PurchaseAgreementStatusValue } from '@virtex/shared/types';
import { ListShellComponent } from '../../../shared/components/gestures';
import { VxEmptyStateComponent } from '../../../shared/components/feedback';
import { VxBadgeComponent, VxTone } from '../../../shared/components/badge';
import { HasPermissionDirective } from '../../../shared/directives/has-permission.directive';
import { RowLinkDirective } from '../../../shared/directives/row-link.directive';
import { PurchaseAgreement, PurchasingService } from '../data/purchasing.service';
import { refreshable } from '../../../core/http/reads/refreshable';

export const AGREEMENT_TONE: Record<PurchaseAgreementStatusValue, VxTone> = { DRAFT: 'neutral', ACTIVE: 'ok', CLOSED: 'info', CANCELLED: 'danger' };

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

  protected readonly NewIcon = Plus;
  protected readonly tones = AGREEMENT_TONE;
  protected readonly agreementsRead = refreshable(() => this.purchasing.agreements(), { failed: 'purchasing.agreements.load_failed' });
  readonly agreements = computed<PurchaseAgreement[]>(() => this.agreementsRead.value() ?? []);
  readonly empty = computed(() => !this.agreementsRead.loading() && !this.agreementsRead.error() && this.agreements().length === 0);

  ngOnInit(): void {
    this.agreementsRead.load();
  }
}
