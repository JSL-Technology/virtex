import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import type { DraftFigures } from '@virtex/shared/types';

/**
 * What a draft the assistant proposes comes to, as the server worked it out: its lines, its tax and
 * its total, in its currency.
 *
 * The assistant and the page of a proposal each had their own, which multiplied a purchase's lines
 * themselves and said «subtotal» of an order whose tax nobody had been told about (audit of
 * 27-dic-2026, FU-44).
 */
@Component({
  selector: 'app-draft-figures',
  imports: [TranslatePipe, ...FORMAT_PIPES],
  template: `
    @if (figures(); as draft) {
      <table class="lines">
        <tbody>
          @for (line of draft.lines; track $index) {
            <tr>
              <td>{{ line.description }}</td>
              <td class="figure">{{ line.quantity | vxNumber }}</td>
              <td class="figure">{{ line.subtotal | vxMoney: draft.currency }}</td>
            </tr>
          }
        </tbody>
      </table>
      <dl class="figures-total">
        <dt>{{ 'ai.copilot.subtotal' | translate }}</dt>
        <dd>{{ draft.subtotal | vxMoney: draft.currency }}</dd>
        <dt>{{ 'ai.copilot.tax' | translate }}</dt>
        <dd>{{ draft.tax | vxMoney: draft.currency }}</dd>
        <dt class="total">{{ 'ai.copilot.total' | translate }}</dt>
        <dd class="total">{{ draft.total | vxMoney: draft.currency }}</dd>
      </dl>
    }
  `,
  styles: [
    `:host { display: block; }
     .lines { inline-size: 100%; border-collapse: collapse; font-size: var(--text-sm); }
     .lines td { padding: var(--space-1) 0; border-block-end: 1px solid var(--border-subtle); }
     .figure { padding-inline-start: var(--space-2); text-align: end; font-variant-numeric: tabular-nums; white-space: nowrap; }
     .figures-total { display: grid; grid-template-columns: 1fr auto; gap: var(--space-1) var(--space-3); margin: var(--space-2) 0 0; font-size: var(--text-sm); text-align: end; }
     .figures-total dd { margin: 0; font-variant-numeric: tabular-nums; }
     .total { font-weight: var(--font-semibold); }`,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DraftFiguresComponent {
  /** What the draft was shown with. A message, or a proposal without lines, has no figures. */
  readonly preview = input.required<Readonly<Record<string, unknown>>>();

  protected readonly figures = computed(() => {
    const preview = this.preview();
    return Array.isArray(preview['lines']) ? (preview as unknown as DraftFigures) : null;
  });
}
