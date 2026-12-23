import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { FORMAT_PIPES, TranslateModule } from '@virtex/shared/ui-i18n';
import { NonePipe } from '../../../core/http/reads/none.pipe';
import { VxBadgeComponent } from '../../../shared/components/badge';
import { RecordLinkDirective } from '../../../shared/components/record-link/record-link.directive';
import { IndicatorsStore } from '../data/indicators.store';

/** The items that ran out or are under the level the company set, the emptiest first. */
@Component({
  selector: 'app-low-stock-panel',
  standalone: true,
  imports: [TranslateModule, NonePipe, RecordLinkDirective, VxBadgeComponent, ...FORMAT_PIPES],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./panel.scss'],
  template: `
    <h2 class="pn__title">{{ 'indicators.low_stock.name' | translate }}</h2>
    @switch (store.lowStock.state()) {
      @case ('loading') { <p class="pn__none" role="status">{{ 'common.loading' | translate }}</p> }
      @case ('failed') { <p class="pn__none">{{ 'window_reads.unknown_short' | translate }}</p> }
      @default {
        <ul class="pn__rows">
          @for (product of store.lowStock.value(); track product.id) {
            <li class="pn__row">
              <a class="pn__name" [appRecordLink]="['/inventory/products', product.id, 'edit']">{{ product.name }}</a>
              @if (product.stock <= 0) {
                <vx-badge size="sm" tone="danger">{{ 'indicators.low_stock.depleted' | translate }}</vx-badge>
              }
              <span class="pn__amount">{{ product.stock | vxNumber: '1.0-2' }}</span>
            </li>
          } @empty {
            <li class="pn__none">{{ 'indicators.low_stock.none' | vxNone }}</li>
          }
        </ul>
      }
    }
  `,
})
export class LowStockPanelComponent {
  protected readonly store = inject(IndicatorsStore);

  constructor() {
    this.store.lowStock.ensure();
  }
}
