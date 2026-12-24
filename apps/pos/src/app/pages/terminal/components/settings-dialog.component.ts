import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  output,
  signal,
} from '@angular/core';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { environment } from '../../../../environments/environment';
import {
  TERMINAL_ID_PATTERN,
  TerminalConfigService,
} from '../../../core/terminal-config.service';
import { ToastService } from '../../../core/toast.service';
import { TillStore } from '../../../state/till.store';
import { DialogComponent } from './dialog.component';
import { OfflineSigningPanelComponent } from './offline-signing-panel.component';

/**
 * This device's till settings: which terminal it is, whether tickets print on their own.
 *
 * - An identifier it cannot take says why, under the field (POS-01): «CAJA 1 ñ» used to switch the
 *   button off and leave the hint unchanged.
 * - It says these settings belong to this device (POS-04): they are kept in this browser, and two
 *   tills in one shop each have their own.
 * - The shortcuts have their own dialog (POS-02), linked from here.
 * - Whether the device may issue electronic documents without the server (R-05), in its own panel.
 */
@Component({
  selector: 'pos-settings-dialog',
  standalone: true,
  imports: [TranslateModule, DialogComponent, OfflineSigningPanelComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <pos-dialog [title]="'pos.settings.title'" (closed)="closed.emit()">
      <form class="form" (submit)="$event.preventDefault(); save()">
        <p class="note" role="note">{{ 'pos.settings.device_note' | translate }}</p>
        <label class="field" for="pos-terminal-id">
          {{ 'pos.settings.terminal' | translate }}
          <input
            id="pos-terminal-id"
            type="text"
            maxlength="40"
            autocomplete="off"
            [value]="terminal()"
            (input)="terminal.set($any($event.target).value); touched.set(true)"
            (blur)="touched.set(true)"
            [attr.aria-invalid]="showError() ? 'true' : null"
            [attr.aria-describedby]="showError() ? 'pos-terminal-error' : 'pos-terminal-hint'"
          />
          @if (showError()) {
            <span class="field-error" id="pos-terminal-error" role="alert">{{ 'pos.settings.terminal_invalid' | translate }}</span>
          } @else {
            <span class="field-hint" id="pos-terminal-hint">{{ 'pos.settings.terminal_hint' | translate }}</span>
          }
        </label>
        @if (till.shiftReady() && terminal().trim() !== config.terminalId()) {
          <p class="alert alert-warning">
            {{ 'pos.settings.terminal_open_shift' | translate }}
          </p>
        }
        <label class="check">
          <input
            type="checkbox"
            [checked]="autoPrint()"
            (change)="autoPrint.set($any($event.target).checked)"
          />
          <span>{{ 'pos.settings.auto_print' | translate }}</span>
        </label>
      </form>
      <pos-offline-signing-panel />
      <button type="button" class="link" (click)="showDevices.emit()" data-testid="pos-settings-devices">{{ 'pos.settings.see_devices' | translate }}</button>
      <button type="button" class="link" (click)="showShortcuts.emit()" data-testid="pos-settings-shortcuts">{{ 'pos.settings.see_shortcuts' | translate }}</button>
      @if (version) {
        <p class="note">{{ 'pos.settings.version' | translate: { version } }}</p>
      }
      <ng-container dialog-actions>
        <button type="button" class="btn" (click)="closed.emit()">
          {{ 'pos.cancel' | translate }}
        </button>
        <button
          type="button"
          class="btn btn-primary"
          (click)="save()"
        >
          {{ 'pos.settings.save' | translate }}
        </button>
      </ng-container>
    </pos-dialog>
  `,
  styles: [
    `
      .form {
        display: flex;
        flex-direction: column;
        gap: 14px;
      }
      .check {
        display: flex;
        gap: 10px;
        align-items: center;
        min-height: 44px;
      }
      .check input {
        width: 20px;
        height: 20px;
        accent-color: var(--pos-primary);
      }
      .note {
        margin: 0;
        font-size: 0.9rem;
        color: var(--pos-muted);
      }
      .field-error {
        font-size: 0.85rem;
        color: var(--pos-danger, #b42318);
      }
      .link {
        align-self: flex-start;
        margin-top: 4px;
        padding: 0;
        border: none;
        background: none;
        color: var(--pos-primary);
        font: inherit;
        text-decoration: underline;
        cursor: pointer;
        min-height: 44px;
      }
      .alert {
        margin: 0;
      }
    `,
  ],
})
export class SettingsDialogComponent {
  protected readonly config = inject(TerminalConfigService);
  protected readonly till = inject(TillStore);
  /** What support asks for first. Empty outside a published version. */
  protected readonly version = environment.version;
  private readonly toast = inject(ToastService);
  readonly closed = output<void>();
  readonly showShortcuts = output<void>();
  /** This till's printer, drawer, scale and customer screen (V6). */
  readonly showDevices = output<void>();

  protected readonly terminal = signal(this.config.terminalId());
  protected readonly autoPrint = signal(this.config.autoPrint());
  protected readonly touched = signal(false);
  protected readonly valid = computed(() => TERMINAL_ID_PATTERN.test(this.terminal().trim()));
  /** Said once the cashier has typed or left the field, not on opening. */
  protected readonly showError = computed(() => this.touched() && !this.valid());

  protected save(): void {
    this.touched.set(true);
    if (!this.valid()) return;
    const id = this.terminal().trim();
    if (id !== this.config.terminalId()) this.till.switchTerminal(id);
    this.config.setAutoPrint(this.autoPrint());
    this.toast.success('pos.settings.saved');
    this.closed.emit();
  }
}
