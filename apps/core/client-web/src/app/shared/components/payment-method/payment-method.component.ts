import { ChangeDetectionStrategy, Component, computed, forwardRef, input, signal } from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import { TranslateModule, VxLocalizedNamePipe } from '@virtex/shared/ui-i18n';
import type { PaymentStatement } from '@virtex/shared/types';
import type { PaymentChoices, PaymentOption } from './payment-choices';

let nextId = 0;

/**
 * How a document was paid.
 *
 *     protected readonly payments = paymentChoices(RECEIPT_SETTLEMENT_KINDS);
 *     <vx-payment-method formControlName="payment" [choices]="payments" />
 *
 * The invoice and the receipt each had a list of their own, and the receipt's did not say what the
 * invoice's and the company's catalogue say (audit 2026-12-27, FU-34).
 */
@Component({
  selector: 'vx-payment-method',
  standalone: true,
  imports: [TranslateModule, VxLocalizedNamePipe],
  template: `
    <select
      class="vx-payment-method__select"
      [id]="inputId()"
      [disabled]="disabled()"
      (change)="choose($any($event.target).selectedIndex)"
      (blur)="touched()"
    >
      @for (option of options(); track keyOf(option)) {
        <option [selected]="keyOf(option) === shown()">
          @if (option.method; as method) {
            {{ method.name | vxName: method.nameTranslations }}
          } @else if (option.code) {
            {{ option.code }}
          } @else {
            {{ 'treasury.settlement_kind.' + option.kind | translate }}
          }
        </option>
      }
    </select>
  `,
  styleUrls: ['./payment-method.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'vx-control' },
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => VxPaymentMethodComponent), multi: true }],
})
export class VxPaymentMethodComponent implements ControlValueAccessor {
  readonly choices = input.required<PaymentChoices>();
  readonly inputId = input(`vx-payment-method-${nextId++}`);

  private readonly value = signal<PaymentStatement | null>(null);
  protected readonly disabled = signal(false);
  protected readonly shown = computed(() => {
    const value = this.value();
    return value ? keyOf(this.choices().stated(value)) : null;
  });
  /** What a saved document says it was paid with stays on the list, though the company no longer takes it. */
  protected readonly options = computed<readonly PaymentOption[]>(() => {
    const offered = this.choices().options();
    const value = this.value();
    if (!value) return offered;
    const stated = this.choices().stated(value);
    return offered.some((option) => keyOf(option) === keyOf(stated)) ? offered : [...offered, { ...stated, method: null }];
  });
  protected readonly keyOf = keyOf;

  private onChange: (value: PaymentStatement) => void = () => undefined;
  protected touched: () => void = () => undefined;

  protected choose(index: number): void {
    const { kind, code } = this.options()[index];
    this.value.set({ kind, code });
    this.onChange({ kind, code });
  }

  writeValue(value: PaymentStatement | null): void {
    this.value.set(value);
  }
  registerOnChange(fn: (value: PaymentStatement) => void): void {
    this.onChange = fn;
  }
  registerOnTouched(fn: () => void): void {
    this.touched = fn;
  }
  setDisabledState(disabled: boolean): void {
    this.disabled.set(disabled);
  }
}

function keyOf(statement: PaymentStatement): string {
  return statement.code ? `code:${statement.code}` : `kind:${statement.kind}`;
}
