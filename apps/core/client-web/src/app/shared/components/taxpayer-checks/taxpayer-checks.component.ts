import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { FORMAT_PIPES, TranslateModule } from '@virtex/shared/ui-i18n';
import { CountryPackService } from '../../../core/api/country-pack.service';
import { TaxpayerCheck, TaxpayerSubjectType, TaxpayersService } from '../../../core/api/taxpayers.service';
import { VxBadgeComponent } from '../badge';
import { TAXPAYER_STATE } from '../taxpayer-state';

const OCCASION_KEYS: Record<TaxpayerCheck['occasion'], string> = {
  RECORDED: 'taxpayer_registry.check.recorded',
  ISSUED: 'taxpayer_registry.check.issued',
  REGISTRY_CHANGED: 'taxpayer_registry.check.registry_changed',
  ISSUER_OVERRIDE: 'taxpayer_registry.check.issuer_override',
};

/**
 * What the authority's registry answered about a record or a document, and when: the evidence that it
 * was looked up (ADR-0034). Closed until somebody asks, and only then is it read.
 */
@Component({
  selector: 'app-taxpayer-checks',
  standalone: true,
  imports: [TranslateModule, ...FORMAT_PIPES, VxBadgeComponent],
  template: `
    @if (pack()?.taxpayerRegistry; as registry) {
      <details class="checks" (toggle)="load($any($event.target).open)">
        <summary>{{ 'taxpayer_registry.check.title' | translate: { authority: registry.authority } }}</summary>
        <div role="status" aria-live="polite">
          @if (failed()) {
            <p>{{ 'taxpayer_registry.check.not_read' | translate }}</p>
          } @else if (checks(); as answered) {
            @if (answered.length === 0) {
              <p>{{ 'taxpayer_registry.check.none' | translate }}</p>
            } @else {
              <ul>
                @for (check of answered; track check.id) {
                  <li>
                    <time [attr.datetime]="check.checkedAt">{{ check.checkedAt | vxDate: 'dateTime' }}</time>
                    <span>{{ occasions[check.occasion] | translate }}</span>
                    <span class="checks__number">{{ check.taxId }}</span>
                    @if (stateOf(check); as state) {
                      <vx-badge [tone]="state.tone" size="sm">{{ state.labelKey | translate }}</vx-badge>
                    } @else {
                      <span>{{ 'taxpayer_registry.check.unavailable' | translate }}</span>
                    }
                    @if (check.previousStatus; as before) {
                      <span>{{ 'taxpayer_registry.check.before' | translate: { state: (states[before].labelKey | translate) } }}</span>
                    }
                  </li>
                }
              </ul>
            }
          }
        </div>
      </details>
    }
  `,
  styleUrls: ['./taxpayer-checks.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TaxpayerChecksComponent {
  readonly subjectType = input.required<TaxpayerSubjectType>();
  readonly subjectId = input.required<string>();

  private readonly api = inject(TaxpayersService);
  protected readonly pack = inject(CountryPackService).pack;
  protected readonly occasions = OCCASION_KEYS;
  protected readonly states = TAXPAYER_STATE;
  protected readonly checks = signal<TaxpayerCheck[] | null>(null);
  protected readonly failed = signal(false);

  protected stateOf(check: TaxpayerCheck): (typeof TAXPAYER_STATE)[keyof typeof TAXPAYER_STATE] | null {
    if (check.outcome === 'UNAVAILABLE') return null;
    return TAXPAYER_STATE[check.outcome === 'REGISTERED' ? (check.status ?? 'ACTIVE') : check.outcome];
  }

  /** Read each time it is opened: another document may have been checked meanwhile. */
  protected load(open: boolean): void {
    if (!open) return;
    this.failed.set(false);
    this.api.history(this.subjectType(), this.subjectId()).subscribe({ next: (checks) => this.checks.set(checks), error: () => this.failed.set(true) });
  }
}
