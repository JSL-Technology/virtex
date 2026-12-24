import { ChangeDetectionStrategy, Component, computed, inject, output, signal } from '@angular/core';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { FormatService } from '@virtex/shared/ui-i18n';
import type { ScaleReading } from '@virtex/shared/types';
import { ToastService } from '../../../core/toast.service';
import { DeviceError, desktopDevices } from '../../../devices/byte-channel';
import {
  BAUD_RATES,
  DeviceSettings,
  DeviceSettingsService,
  isLocalPrinterHost,
  PRINTER_PORT_MAX,
  PRINTER_PORT_MIN,
  SIMULATORS_ALLOWED,
} from '../../../devices/device-settings.service';
import { DevicesService } from '../../../devices/devices.service';
import type { PrintDocument } from '../../../devices/print-document';
import { TillStore } from '../../../state/till.store';
import { DialogComponent } from './dialog.component';

/**
 * This till's devices (doc 15, V6): the receipt printer and how it is reached, the drawer wired to
 * it, the scale, the customer's screen — each with a test, so whoever installs the till sees it
 * work before the first customer. Kept in this browser, like the terminal id.
 *
 * The drawer test pulses only while no shift is open on this till: with a shift open, the drawer
 * holds the shift's cash, and opening it with no sale is a supervisor's, recorded, from the shift.
 */
/** Á É Í Ó Ú á é í ó ú Ñ ñ ¿? ¡! ç ã õ €, escaped: a sample of characters, not a sentence. */
const CHARSET_SAMPLE = '\u00c1\u00c9\u00cd\u00d3\u00da \u00e1\u00e9\u00ed\u00f3\u00fa \u00d1 \u00f1 \u00bf? \u00a1! \u00e7 \u00e3 \u00f5 \u20ac';

@Component({
  selector: 'pos-devices-dialog',
  standalone: true,
  imports: [TranslateModule, DialogComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <pos-dialog [title]="'pos.devices.title'" [wide]="true" (closed)="closed.emit()">
      <form class="form" (submit)="$event.preventDefault(); save()">
        <p class="note" role="note">{{ 'pos.devices.note' | translate }}</p>

        <fieldset>
          <legend>{{ 'pos.devices.printer' | translate }}</legend>
          <label class="field">
            {{ 'pos.devices.printer_transport' | translate }}
            <select [value]="draft().printerTransport" (change)="set('printerTransport', $any($event.target).value)" data-testid="pos-devices-printer">
              @for (option of printerOptions; track option) {
                <option [value]="option" [selected]="option === draft().printerTransport">{{ 'pos.devices.printer_via.' + option | translate }}</option>
              }
            </select>
          </label>
          @if (draft().printerTransport !== 'browser') {
            <label class="field">
              {{ 'pos.devices.columns' | translate }}
              <select [value]="'' + draft().printerColumns" (change)="setColumns($any($event.target).value)">
                <option value="48" [selected]="draft().printerColumns === 48">{{ 'pos.devices.columns_48' | translate }}</option>
                <option value="42" [selected]="draft().printerColumns === 42">{{ 'pos.devices.columns_42' | translate }}</option>
                <option value="32" [selected]="draft().printerColumns === 32">{{ 'pos.devices.columns_32' | translate }}</option>
              </select>
            </label>
          }
          @if (draft().printerTransport === 'network') {
            @if (!devices.networkSupported()) {
              <p class="alert alert-warning" role="alert">{{ 'pos.devices.network_unsupported' | translate }}</p>
            }
            <div class="row">
              <label class="field grow">
                {{ 'pos.devices.host' | translate }}
                <input type="text" autocomplete="off" spellcheck="false" [value]="draft().printerHost"
                  (input)="set('printerHost', $any($event.target).value)"
                  [attr.aria-invalid]="hostInvalid() ? 'true' : null"
                  [attr.aria-describedby]="hostInvalid() ? 'pos-devices-host-error' : null" data-testid="pos-devices-host" />
                @if (hostInvalid()) {
                  <span class="field-error" id="pos-devices-host-error" role="alert">{{ 'pos.devices.host_invalid' | translate }}</span>
                }
              </label>
              <label class="field">
                {{ 'pos.devices.port' | translate }}
                <input type="number" [min]="portMin" [max]="portMax" [value]="draft().printerPort" (input)="set('printerPort', +$any($event.target).value)" />
              </label>
            </div>
          }
          @if (draft().printerTransport === 'serial') {
            <div class="row">
              <button type="button" class="btn" (click)="choose('printerSerial')" [disabled]="!devices.serialSupported()" data-testid="pos-devices-printer-port">
                {{ (draft().printerSerial ? 'pos.devices.port_chosen' : 'pos.devices.choose_port') | translate }}
              </button>
              <label class="field">
                {{ 'pos.devices.baud' | translate }}
                <select [value]="'' + draft().printerBaudRate" (change)="set('printerBaudRate', +$any($event.target).value)">
                  @for (rate of baudRates; track rate) { <option [value]="rate" [selected]="rate === draft().printerBaudRate">{{ rate }}</option> }
                </select>
              </label>
            </div>
            @if (!devices.serialSupported()) {
              <p class="alert alert-warning" role="alert">{{ 'pos.devices.serial_unsupported' | translate }}</p>
            }
          }
          <label class="field">
            {{ 'pos.devices.drawer' | translate }}
            <select [value]="draft().drawer" (change)="set('drawer', $any($event.target).value)" [disabled]="draft().printerTransport === 'browser'" data-testid="pos-devices-drawer">
              <option value="none" [selected]="draft().drawer === 'none'">{{ 'pos.devices.drawer_none' | translate }}</option>
              <option value="printer" [selected]="draft().drawer === 'printer'">{{ 'pos.devices.drawer_printer' | translate }}</option>
            </select>
            @if (draft().printerTransport === 'browser') {
              <span class="field-hint">{{ 'pos.devices.drawer_needs_printer' | translate }}</span>
            }
          </label>
          <div class="row">
            <button type="button" class="btn" (click)="testPrint()" data-testid="pos-devices-test-print">{{ 'pos.devices.test_print' | translate }}</button>
            <button type="button" class="btn" (click)="testDrawer()" [disabled]="!drawerTestAllowed()" data-testid="pos-devices-test-drawer">
              {{ 'pos.devices.test_drawer' | translate }}
            </button>
          </div>
          @if (till.shiftReady() && draft().drawer === 'printer') {
            <p class="field-hint">{{ 'pos.devices.drawer_test_shift_open' | translate }}</p>
          }
        </fieldset>

        <fieldset>
          <legend>{{ 'pos.devices.scale' | translate }}</legend>
          <label class="field">
            {{ 'pos.devices.scale_transport' | translate }}
            <select [value]="draft().scaleTransport" (change)="set('scaleTransport', $any($event.target).value)" data-testid="pos-devices-scale">
              @for (option of scaleOptions; track option) {
                <option [value]="option" [selected]="option === draft().scaleTransport">{{ 'pos.devices.scale_via.' + option | translate }}</option>
              }
            </select>
          </label>
          @if (draft().scaleTransport === 'serial') {
            <div class="row">
              <button type="button" class="btn" (click)="choose('scaleSerial')" [disabled]="!devices.serialSupported()">
                {{ (draft().scaleSerial ? 'pos.devices.port_chosen' : 'pos.devices.choose_port') | translate }}
              </button>
              <label class="field">
                {{ 'pos.devices.baud' | translate }}
                <select [value]="'' + draft().scaleBaudRate" (change)="set('scaleBaudRate', +$any($event.target).value)">
                  @for (rate of baudRates; track rate) { <option [value]="rate" [selected]="rate === draft().scaleBaudRate">{{ rate }}</option> }
                </select>
              </label>
              <label class="field">
                {{ 'pos.devices.scale_command' | translate }}
                <select [value]="draft().scaleCommand" (change)="set('scaleCommand', $any($event.target).value)">
                  <!-- The protocol's own command names, the same in every language. -->
                  @for (command of scaleCommands; track command) { <option [value]="command" [selected]="command === draft().scaleCommand">{{ command }}</option> }
                </select>
              </label>
            </div>
          }
          @if (draft().scaleTransport !== 'none') {
            <label class="field">
              {{ 'pos.devices.scale_unit' | translate }}
              <select [value]="draft().scaleUnit" (change)="set('scaleUnit', $any($event.target).value)">
                <option value="KG" [selected]="draft().scaleUnit === 'KG'">kg</option>
                <option value="LB" [selected]="draft().scaleUnit === 'LB'">lb</option>
                <option value="G" [selected]="draft().scaleUnit === 'G'">g</option>
                <option value="OZ" [selected]="draft().scaleUnit === 'OZ'">oz</option>
              </select>
            </label>
            <div class="row">
              <button type="button" class="btn" (click)="testScale()" data-testid="pos-devices-test-scale">{{ 'pos.devices.test_scale' | translate }}</button>
              @if (scaleReading(); as reading) {
                <span class="reading" data-testid="pos-devices-scale-reading">
                  @if (reading.status === 'stable') {
                    {{ format.number(reading.weight, '1.3-3') }} {{ reading.unit }}
                  } @else {
                    {{ 'pos.weigh.status.' + reading.status | translate }}
                  }
                </span>
              }
            </div>
          }
        </fieldset>

        <fieldset>
          <legend>{{ 'pos.devices.display' | translate }}</legend>
          <label class="check">
            <input type="checkbox" [checked]="draft().customerDisplay" (change)="set('customerDisplay', $any($event.target).checked)" data-testid="pos-devices-display" />
            <span>{{ 'pos.devices.display_enabled' | translate }}</span>
          </label>
          <button type="button" class="btn" (click)="openDisplay()" [disabled]="!draft().customerDisplay" data-testid="pos-devices-open-display">
            {{ 'pos.devices.open_display' | translate }}
          </button>
        </fieldset>

        @if (simulators) {
          <fieldset class="simulator" data-testid="pos-devices-simulator">
            <legend>{{ 'pos.devices.simulator' | translate }}</legend>
            <p class="field-hint">{{ 'pos.devices.simulator_hint' | translate }}</p>
            <label class="field">
              {{ 'pos.devices.simulated_weight' | translate }}
              <input type="text" inputmode="decimal" [value]="simulatedWeight()" (input)="setSimulatedWeight($any($event.target).value)" data-testid="pos-devices-sim-weight" />
            </label>
            @if (lastJob(); as job) {
              <p class="field-hint">{{ 'pos.devices.simulated_paper' | translate: { pulses: devices.simulatedPrinter.drawerPulses } }}</p>
              <pre class="paper" data-testid="pos-devices-sim-paper">{{ job }}</pre>
            }
          </fieldset>
        }
      </form>
      <ng-container dialog-actions>
        <button type="button" class="btn" (click)="closed.emit()">{{ 'pos.cancel' | translate }}</button>
        <button type="button" class="btn btn-primary" (click)="save()" [disabled]="hostInvalid()" data-testid="pos-devices-save">{{ 'pos.settings.save' | translate }}</button>
      </ng-container>
    </pos-dialog>
  `,
  styles: [
    `
      .form { display: flex; flex-direction: column; gap: 16px; }
      fieldset { border: 1px solid var(--pos-border); border-radius: 12px; padding: 12px 16px; display: flex; flex-direction: column; gap: 10px; margin: 0; }
      legend { font-weight: 600; padding: 0 4px; }
      .row { display: flex; gap: 12px; align-items: flex-end; flex-wrap: wrap; }
      .grow { flex: 1; }
      .note { margin: 0; font-size: 0.9rem; color: var(--pos-muted); }
      .check { display: flex; gap: 10px; align-items: center; min-height: 44px; }
      .check input { width: 20px; height: 20px; accent-color: var(--pos-primary); }
      .field-error { font-size: 0.85rem; color: var(--pos-danger, #b42318); }
      .reading { font-variant-numeric: tabular-nums; font-weight: 600; padding-bottom: 10px; }
      .paper { background: #fff; color: #000; font: 12px/1.3 ui-monospace, monospace; padding: 12px; border-radius: 8px;
        max-height: 320px; overflow: auto; white-space: pre; border: 1px dashed var(--pos-border); }
    `,
  ],
})
export class DevicesDialogComponent {
  protected readonly till = inject(TillStore);
  protected readonly devices = inject(DevicesService);
  protected readonly format = inject(FormatService);
  private readonly config = inject(DeviceSettingsService);
  private readonly toast = inject(ToastService);
  readonly closed = output<void>();

  protected readonly simulators = SIMULATORS_ALLOWED;
  protected readonly printerOptions = SIMULATORS_ALLOWED ? ['browser', 'serial', 'network', 'simulator'] : ['browser', 'serial', 'network'];
  protected readonly scaleOptions = SIMULATORS_ALLOWED ? ['none', 'serial', 'simulator'] : ['none', 'serial'];
  protected readonly baudRates = BAUD_RATES;
  protected readonly scaleCommands = ['W', 'P', 'ENQ'] as const;
  protected readonly portMin = PRINTER_PORT_MIN;
  protected readonly portMax = PRINTER_PORT_MAX;

  protected readonly draft = signal<DeviceSettings>({ ...this.config.settings() });
  protected readonly scaleReading = signal<ScaleReading | null>(null);
  protected readonly simulatedWeight = signal(String(this.devices.simulatedScale.weight ?? ''));
  protected readonly lastJob = signal<string | null>(this.lastPrinted());

  protected readonly hostInvalid = computed(
    () => this.draft().printerTransport === 'network' && !isLocalPrinterHost(this.draft().printerHost),
  );
  /** With a shift open the drawer holds its cash: no test pulse (see the class comment). */
  protected readonly drawerTestAllowed = computed(() => this.draft().drawer === 'printer' && this.draft().printerTransport !== 'browser' && !this.till.shiftReady());

  /** The paper width, from the list: anything else keeps the width already set. */
  protected setColumns(value: string): void {
    const columns = Number(value);
    if (columns === 32 || columns === 42 || columns === 48) this.set('printerColumns', columns);
  }

  protected set<K extends keyof DeviceSettings>(key: K, value: DeviceSettings[K]): void {
    this.draft.update((current) => ({ ...current, [key]: value }));
    if (key === 'printerTransport' && value === 'browser') this.draft.update((current) => ({ ...current, drawer: 'none' }));
  }

  protected async choose(key: 'printerSerial' | 'scaleSerial'): Promise<void> {
    try {
      this.set(key, await this.devices.choosePort());
    } catch (error) {
      if (error instanceof DeviceError) this.toast.warning('pos.devices.' + error.failure);
      // The person closed the browser's port chooser: nothing to say.
    }
  }

  /** Saves first, so each test runs with what is on the screen. */
  private apply(): void {
    this.config.save(this.draft());
  }

  protected save(): void {
    if (this.hostInvalid()) return;
    this.apply();
    this.toast.success('pos.settings.saved');
    this.closed.emit();
  }

  protected async testPrint(): Promise<void> {
    this.apply();
    const doc: PrintDocument = {
      title: 'test',
      lang: 'es',
      blocks: [
        { kind: 'title', text: this.till.context()?.organization.commercialName || this.till.context()?.organization.legalName || 'virtex' },
        { kind: 'text', align: 'center', text: this.format.date(new Date(), 'dateTime') },
        { kind: 'rule' },
        // Every accented letter of Spanish and Portuguese, and the euro: the code page at work.
        { kind: 'text', text: CHARSET_SAMPLE },
        { kind: 'rows', rows: [{ label: '1234567890'.repeat(3), value: '9 999,99' }] },
        { kind: 'rule' },
      ],
    };
    try {
      await this.devices.print(doc);
      this.toast.success('pos.devices.test_printed');
    } catch (error) {
      this.toast.warning('pos.devices.' + (error instanceof DeviceError ? error.failure : 'device_unavailable'));
    }
    this.lastJob.set(this.lastPrinted());
  }

  protected async testDrawer(): Promise<void> {
    if (!this.drawerTestAllowed()) return;
    this.apply();
    const opened = await this.devices.openDrawer();
    if (opened) this.toast.success('pos.drawer.opened');
    else this.toast.warning('pos.devices.' + (this.devices.lastFailure() ?? 'device_unavailable'));
    this.lastJob.set(this.lastPrinted());
  }

  protected async testScale(): Promise<void> {
    this.apply();
    this.scaleReading.set(null);
    try {
      this.scaleReading.set(await this.devices.readWeight());
    } catch (error) {
      this.toast.warning('pos.devices.' + (error instanceof DeviceError ? error.failure : 'device_unavailable'));
    }
  }

  protected setSimulatedWeight(value: string): void {
    this.simulatedWeight.set(value);
    const weight = Number(value.replace(',', '.'));
    this.devices.simulatedScale.weight = value.trim() && Number.isFinite(weight) ? weight : null;
    this.devices.simulatedScale.unit = this.draft().scaleUnit.toLowerCase() as 'kg' | 'lb' | 'g' | 'oz';
    // A scale settles for a moment after something is put on it.
    this.devices.simulatedScale.settling = 1;
  }

  protected async openDisplay(): Promise<void> {
    this.apply();
    const bridge = desktopDevices();
    if (bridge) {
      await bridge.openCustomerDisplay();
      return;
    }
    window.open('/display', 'virtex-customer-display', 'popup,width=1024,height=600');
  }

  private lastPrinted(): string | null {
    const jobs = this.devices.simulatedPrinter.printed();
    return jobs.length ? jobs[jobs.length - 1].text : null;
  }
}
