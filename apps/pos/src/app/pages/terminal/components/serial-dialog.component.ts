import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { normaliseSerial } from '../../../domain/cart';
import { TillStore } from '../../../state/till.store';
import { DialogComponent } from './dialog.component';

/**
 * Asks for the serial number of the unit being sold (V4). A product tracked by serial number
 * goes on the ticket one scanned unit at a time, so the server can tell which unit left — the
 * warranty, the recall and the return all hang on it. A serial already on the ticket is refused
 * here, before it reaches the server.
 */
@Component({
  selector: 'pos-serial-dialog',
  standalone: true,
  imports: [TranslateModule, DialogComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <pos-dialog [title]="'pos.serial.title'" (closed)="till.cancelSerial()">
      @if (till.serialPending(); as item) {
        <p class="product" data-testid="pos-serial-product">{{ item.name }}</p>
      }
      <label class="field">
        {{ 'pos.serial.label' | translate }}
        <input
          class="serial-input"
          cdkFocusInitial
          type="text"
          autocomplete="off"
          autocapitalize="characters"
          spellcheck="false"
          maxlength="80"
          [value]="value()"
          (input)="value.set(text($event))"
          (keydown.enter)="add()"
          data-testid="pos-serial-input"
        />
      </label>
      <p class="field-hint">{{ 'pos.serial.hint' | translate }}</p>
      @if (repeated()) {
        <p class="alert alert-error" role="alert" data-testid="pos-serial-repeated">
          {{ 'pos.serial.repeated_here' | translate: { serial: code() } }}
        </p>
      }

      <ng-container dialog-actions>
        <button type="button" class="btn" (click)="till.cancelSerial()">
          {{ 'pos.cancel' | translate }}
        </button>
        <button
          type="button"
          class="btn btn-primary"
          [disabled]="!code() || repeated()"
          (click)="add()"
          data-testid="pos-serial-add"
        >
          {{ 'pos.serial.add' | translate }}
        </button>
      </ng-container>
    </pos-dialog>
  `,
  styles: [
    `
      .product {
        margin: 0 0 12px;
        font-weight: 600;
      }
      .serial-input {
        width: 100%;
        font-family: var(--pos-font-mono, ui-monospace, monospace);
        text-transform: uppercase;
        letter-spacing: 0.04em;
      }
    `,
  ],
})
export class SerialDialogComponent {
  protected readonly till = inject(TillStore);
  protected readonly value = signal('');
  protected readonly code = computed(() => normaliseSerial(this.value()));
  /** The serial is on the ticket already: the same unit cannot be sold twice. */
  protected readonly repeated = computed(() => {
    const code = this.code();
    return !!code && this.till.lines().some((line) => line.serials?.includes(code));
  });

  protected text(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  protected add(): void {
    if (!this.code() || this.repeated()) return;
    if (this.till.addSerial(this.code())) this.value.set('');
  }
}
