import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import type { DashboardAlert, DashboardAlertId } from '@virtex/shared/types';
import { FormatService, TranslateModule } from '@virtex/shared/ui-i18n';
import { CircleAlert, LucideAngularModule, TriangleAlert } from 'lucide-angular';
import { NonePipe } from '../../../core/http/reads/none.pipe';
import { OpenableScreens } from '../../../core/modules/openable-screens.service';
import { RecordLinkDirective } from '../../../shared/components/record-link/record-link.directive';
import { IndicatorsStore } from '../data/indicators.store';

/**
 * What each alert says and where it is solved, by its kind.
 *
 * The server sent an address with each one, and two of them were wrong: `/inventory` is no screen.
 * The client knows its own; the first one the person can open is offered (auditoría V-34).
 */
export const ALERT_VIEW: Readonly<Record<DashboardAlertId, { messageKey: string; sources: readonly string[] }>> = {
  'receivables-overdue': { messageKey: 'indicators.alerts.receivables_overdue', sources: ['/reports/aging/receivables', '/invoices'] },
  'stock-depleted': { messageKey: 'indicators.alerts.stock_depleted', sources: ['/inventory/stock?level=out', '/inventory/products'] },
  'stock-low': { messageKey: 'indicators.alerts.stock_low', sources: ['/inventory/stock?level=low', '/inventory/products'] },
  'period-unclosed': { messageKey: 'indicators.alerts.period_unclosed', sources: ['/accounting/periods'] },
};

/** What needs attention: facts the company's own data can state, and the way to the screen that solves each. */
@Component({
  selector: 'app-alerts-panel',
  standalone: true,
  imports: [LucideAngularModule, TranslateModule, NonePipe, RecordLinkDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./panel.scss'],
  template: `
    <h2 class="pn__title">{{ 'indicators.alerts.name' | translate }}</h2>
    @switch (store.alerts.state()) {
      @case ('loading') { <p class="pn__none" role="status">{{ 'common.loading' | translate }}</p> }
      @case ('failed') { <p class="pn__none">{{ 'window_reads.unknown_short' | translate }}</p> }
      @default {
        <ul class="pn__rows">
          @for (alert of rows(); track alert.id) {
            <li class="pn__row" [class.pn__row--critical]="alert.severity === 'critical'">
              <lucide-icon [img]="alert.severity === 'critical' ? CriticalIcon : WarningIcon" size="16" aria-hidden="true"></lucide-icon>
              <a class="pn__name" [appRecordLink]="alert.link">{{ alert.message }}</a>
            </li>
          } @empty {
            <li class="pn__none">{{ 'indicators.alerts.none' | vxNone }}</li>
          }
        </ul>
      }
    }
  `,
})
export class AlertsPanelComponent {
  protected readonly store = inject(IndicatorsStore);
  private readonly translate = inject(TranslateService);
  private readonly format = inject(FormatService);
  private readonly screens = inject(OpenableScreens);
  protected readonly CriticalIcon = CircleAlert;
  protected readonly WarningIcon = TriangleAlert;

  protected readonly rows = computed(() => (this.store.alerts.value() ?? []).map((alert) => this.row(alert)));

  constructor() {
    this.store.alerts.ensure();
  }

  private row(alert: DashboardAlert) {
    const view = ALERT_VIEW[alert.id];
    const { count, amount, periodEnd } = alert.params;
    return {
      ...alert,
      message: this.translate.instant(view.messageKey, {
        count,
        amount: amount === undefined ? '' : this.format.money(amount),
        period: periodEnd ? this.format.date(periodEnd, 'monthYear', { dateOnly: true }) : '',
      }) as string,
      link: this.screens.first(view.sources),
    };
  }
}
