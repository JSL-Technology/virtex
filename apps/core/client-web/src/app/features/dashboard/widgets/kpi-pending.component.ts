import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { injectMissingReads } from '../../../core/http/reads/window-surface';

/**
 * An indicator without its figure: on its way, or not coming.
 *
 * The nine cards drew a skeleton for both, so a figure that had failed looked as if it were still
 * loading for as long as anybody waited.
 */
@Component({
  selector: 'app-kpi-pending',
  standalone: true,
  imports: [TranslateModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (reads.some()) {
      <p class="kpi-unread">{{ 'window_reads.unknown_short' | translate }}</p>
    } @else {
      <div class="kpi-card-loading" role="status">
        <span class="sr-only">{{ 'common.loading' | translate }}</span>
        <div class="skeleton-line title"></div>
        <div class="skeleton-line value"></div>
        <div class="skeleton-line footer"></div>
      </div>
    }
  `,
  styleUrls: ['../../../shared/components/kpi-card/kpi-card.scss'],
  styles: `
    .kpi-unread { margin: 0; padding: 1.125rem; font-size: 0.875rem; color: var(--text-secondary); }
  `,
})
export class KpiPendingComponent {
  protected readonly reads = injectMissingReads();
}
