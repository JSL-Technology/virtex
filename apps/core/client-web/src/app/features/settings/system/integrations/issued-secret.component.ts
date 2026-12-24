import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, inject, input, viewChild } from '@angular/core';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { NotificationService } from '../../../../core/services/notification';

/** A credential on the only occasion it is shown: what it is for, the whole of it, and a way to take it. */
@Component({
  selector: 'vx-issued-secret',
  standalone: true,
  imports: [TranslateModule],
  template: `
    <p class="integration-note" role="note">{{ noteKey() | translate }}</p>
    <div class="field">
      <label [for]="inputId()">{{ labelKey() | translate }}</label>
      <div class="issued">
        <input #field type="text" readonly spellcheck="false" autocomplete="off" [id]="inputId()" [value]="value()" (focus)="field.select()" />
        <button type="button" class="secondary-button" (click)="copy()">{{ 'common.copy' | translate }}</button>
      </div>
    </div>
  `,
  styleUrls: ['./integrations-ui.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'integration-dialog' },
})
export class IssuedSecretComponent {
  private readonly notifications = inject(NotificationService);
  private readonly field = viewChild.required<ElementRef<HTMLInputElement>>('field');

  readonly inputId = input.required<string>();
  readonly labelKey = input.required<string>();
  readonly noteKey = input.required<string>();
  readonly value = input.required<string>();

  constructor() {
    // It takes the place of the form that had the focus: a screen reader has to be told it is here.
    afterNextRender(() => this.field().nativeElement.focus());
  }

  protected async copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.value());
      this.notifications.showSuccess('settings.integrations.copied');
    } catch {
      // Without the clipboard's permission: leave it selected, one keystroke away.
      this.field().nativeElement.focus();
      this.notifications.showError('settings.integrations.copy_failed');
    }
  }
}
