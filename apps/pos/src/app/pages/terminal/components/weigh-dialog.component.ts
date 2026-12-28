import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { convertMass, type ScaleReading } from '@virtex/shared/types';
import { FormatService, TranslateModule } from '@virtex/shared/ui-i18n';
import { DeviceError } from '../../../devices/byte-channel';
import { DevicesService } from '../../../devices/devices.service';
import { lineGross } from '../../../domain/cart';
import { TillStore } from '../../../state/till.store';
import { DialogComponent } from './dialog.component';
import { roundQuantity } from '@virtex/shared/money';

/**
 * The weight of a product sold by weight (doc 15, V6).
 *
 * With a scale, the weight is the scale's, read as soon as the dialog opens and again on demand;
 * the till takes only a stable, positive reading — never one still moving, never one typed over
 * it, since what is charged must be what the scale weighed. Without a scale, the cashier types the
 * weight shown on the shop's own scale.
 */
@Component({
  selector: 'pos-weigh-dialog',
  standalone: true,
  imports: [TranslateModule, DialogComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <pos-dialog [title]="'pos.weigh.title'" (closed)="till.cancelWeigh()">
      @if (till.weighPending(); as item) {
        <p class="product" data-testid="pos-weigh-product">
          {{ item.name }} · {{ money(item.price) }} / {{ item.unitOfMeasure }}
        </p>
        @if (devices.hasScale()) {
          <div class="reading" aria-live="polite" data-testid="pos-weigh-reading">
            @switch (reading()?.status) {
              @case ('stable') {
                <strong class="weight">{{ quantityText() }} {{ item.unitOfMeasure }}</strong>
                <span class="amount">{{ money(amount()) }}</span>
              }
              @case (undefined) {
                <span>{{ (measuring() ? 'pos.weigh.reading' : 'pos.weigh.place') | translate }}</span>
              }
              @default {
                <span class="alert alert-warning" role="alert">{{ 'pos.weigh.status.' + reading()!.status | translate }}</span>
              }
            }
            @if (failure(); as failure) {
              <span class="alert alert-error" role="alert" data-testid="pos-weigh-failure">{{ 'pos.devices.' + failure | translate }}</span>
            }
          </div>
          <button type="button" class="btn" (click)="read()" [disabled]="measuring()" data-testid="pos-weigh-read">
            {{ 'pos.weigh.read_again' | translate }}
          </button>
        } @else {
          <label class="field">
            {{ 'pos.weigh.typed' | translate: { unit: item.unitOfMeasure } }}
            <input
              type="text"
              inputmode="decimal"
              autocomplete="off"
              cdkFocusInitial
              [value]="typed()"
              (input)="typed.set($any($event.target).value)"
              (keydown.enter)="confirm()"
              data-testid="pos-weigh-input"
            />
          </label>
          <p class="field-hint">{{ 'pos.weigh.typed_hint' | translate }}</p>
        }
      }
      <ng-container dialog-actions>
        <button type="button" class="btn" (click)="till.cancelWeigh()">{{ 'pos.cancel' | translate }}</button>
        <button type="button" class="btn btn-primary" [disabled]="!(quantity() > 0)" (click)="confirm()" data-testid="pos-weigh-add">
          {{ 'pos.weigh.add' | translate }}
        </button>
      </ng-container>
    </pos-dialog>
  `,
  styles: [
    `
      .product { margin: 0 0 12px; font-weight: 600; }
      .reading { display: flex; flex-direction: column; gap: 6px; align-items: center; padding: 16px; margin-bottom: 12px;
        border: 1px solid var(--pos-border); border-radius: 12px; min-height: 96px; justify-content: center; }
      .weight { font-size: 2.2rem; font-variant-numeric: tabular-nums; }
      .amount { color: var(--pos-muted); font-variant-numeric: tabular-nums; }
      input { width: 100%; font-variant-numeric: tabular-nums; }
    `,
  ],
})
export class WeighDialogComponent implements OnInit {
  protected readonly till = inject(TillStore);
  protected readonly devices = inject(DevicesService);
  private readonly format = inject(FormatService);

  protected readonly reading = signal<ScaleReading | null>(null);
  protected readonly measuring = signal(false);
  protected readonly failure = signal<string | null>(null);
  protected readonly typed = signal('');

  /** The line's quantity in the product's unit: the scale's weight converted, or what was typed. */
  protected readonly quantity = computed(() => {
    const item = this.till.weighPending();
    if (!item) return 0;
    if (this.devices.hasScale()) {
      const reading = this.reading();
      if (reading?.status !== 'stable') return 0;
      return convertMass(reading.weight, reading.unit, item.unitOfMeasure) ?? 0;
    }
    const value = Number(this.typed().trim().replace(',', '.'));
    return Number.isFinite(value) && value > 0 ? roundQuantity(value) : 0;
  });
  protected readonly quantityText = computed(() => this.format.number(this.quantity(), '1.3-3'));
  protected readonly amount = computed(() => lineGross({ quantity: this.quantity(), price: Number(this.till.weighPending()?.price ?? 0) }));

  ngOnInit(): void {
    if (this.devices.hasScale()) void this.read();
  }

  protected money(value: number): string {
    return this.format.money(value, this.till.currency());
  }

  protected async read(): Promise<void> {
    this.measuring.set(true);
    this.failure.set(null);
    this.reading.set(null);
    try {
      this.reading.set(await this.devices.readWeight());
    } catch (error) {
      this.failure.set(error instanceof DeviceError ? error.failure : 'device_unavailable');
    } finally {
      this.measuring.set(false);
    }
  }

  protected confirm(): void {
    const quantity = this.quantity();
    if (quantity > 0) this.till.addWeighed(quantity);
  }
}
