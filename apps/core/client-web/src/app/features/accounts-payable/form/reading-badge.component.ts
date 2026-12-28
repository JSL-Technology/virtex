import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TranslateModule, FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import type { BillCaptureSuggestion } from '../../../core/services/accounts-payable';

/**
 * Where the value of a field came from, while nobody has made it theirs: what a model read, with how
 * sure it is, or what the supplier's electronic document states. The second carried «AI · 100 %»,
 * over figures nobody had inferred (QA-17).
 */
@Component({
  selector: 'app-reading-badge',
  standalone: true,
  imports: [TranslateModule, ...FORMAT_PIPES],
  template: `
    @if (confidence(); as c) {
      @if (source() === 'ELECTRONIC_DOCUMENT') {
        <span class="reading reading--document" [title]="'accounts_payable.capture.document_badge_hint' | translate">{{
          'accounts_payable.capture.document_badge' | translate
        }}</span>
      } @else {
        <span class="reading" [title]="'ai.photo.suggested_hint' | translate">{{
          'ai.photo.suggested_badge' | translate: { confidence: (c | vxPercent) }
        }}</span>
      }
    }
  `,
  styles: `
    .reading {
      display: inline-flex;
      align-items: center;
      margin-inline-start: var(--space-1);
      padding: 0 var(--space-1);
      border: 1px solid var(--info-border);
      border-radius: var(--radius-sm);
      background: var(--info-surface);
      color: var(--info-text);
      font-size: var(--text-xs);
      font-weight: var(--font-medium);
    }

    .reading--document {
      border-color: var(--success-border);
      background: var(--success-surface);
      color: var(--success-text);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ReadingBadgeComponent {
  /** How sure the reading was, or null once the field is the person's own. */
  readonly confidence = input.required<number | null>();
  /** Absent on a message read before it was kept: those were all read by a model. */
  readonly source = input<BillCaptureSuggestion['source']>();
}
