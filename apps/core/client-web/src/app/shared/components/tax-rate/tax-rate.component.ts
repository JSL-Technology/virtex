import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { ControlValueAccessor, FormControl, NgControl, ReactiveFormsModule } from '@angular/forms';
import { isAmongRates, sameFraction } from '@virtex/shared/money';
import { VX_FORM_A11Y } from '@virtex/shared/ui-a11y';
import { FORMAT_PIPES } from '@virtex/shared/ui-i18n';
import { PercentInputDirective } from '../../directives/percent-input.directive';

/**
 * The tax rate of a line, as the fraction every document keeps.
 *
 *     <vx-tax-rate formControlName="taxRate" [rates]="taxRates()" [label]="'invoices.new.tax_column_header' | translate" />
 *
 * It offers the rates in force on the day of the document, which the server answers. Where there is
 * no list to choose from —the rate is a state's, and each seller has its own— it is typed as a
 * percentage. Sales had both, bills the first, and purchasing a percentage typed by hand in three
 * forms, where any rate went and an empty one was sent as none (audit of 27-dic-2026, FU-44).
 *
 * The field a person fills in is bound to the form's own control, not to one kept here: what the
 * form refuses, disables or marks as visited reaches it as it reaches any other input.
 */
@Component({
  selector: 'vx-tax-rate',
  standalone: true,
  imports: [ReactiveFormsModule, PercentInputDirective, ...FORMAT_PIPES, ...VX_FORM_A11Y],
  template: `
    @if (rates().length) {
      <select class="vx-tax-rate__field" [formControl]="field()" [compareWith]="same" [attr.aria-label]="label()">
        @if (unstated(); as text) {
          <option [ngValue]="null">{{ text }}</option>
        }
        @for (rate of offered(); track rate) {
          <option [ngValue]="rate">{{ rate | vxPercent }}</option>
        }
      </select>
    } @else {
      <input class="vx-tax-rate__field" type="number" appPercent step="0.01" min="0" max="100" [formControl]="field()" [placeholder]="unstated() ?? ''" [attr.aria-label]="label()" />
    }
  `,
  styleUrls: ['./tax-rate.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'vx-control' },
})
export class VxTaxRateComponent implements ControlValueAccessor {
  /** The rates in force, as fractions. */
  readonly rates = input.required<readonly number[]>();
  readonly label = input.required<string>();
  /** What a line that states no rate reads. Absent, every line states one. */
  readonly unstated = input<string | null>(null);

  private readonly bound = inject(NgControl, { self: true });
  private readonly value = signal<number | null>(null);
  /** What a saved line says stays on the list, though it is no longer in force: it is what the document has. */
  protected readonly offered = computed<readonly number[]>(() => {
    const own = this.value();
    return own === null || isAmongRates(this.rates(), own) ? this.rates() : [own, ...this.rates()];
  });

  protected readonly same = (one: number | null, other: number | null): boolean =>
    one === null || other === null ? one === other : sameFraction(one, other);

  constructor() {
    this.bound.valueAccessor = this;
  }

  protected field(): FormControl<number | null> {
    return this.bound.control as FormControl<number | null>;
  }

  /** The rate the form states, which stays on the list. What is chosen here is on it already. */
  writeValue(rate: number | null | undefined): void {
    this.value.set(rate ?? null);
  }
  //  The input inside speaks to the control: there is nothing left to pass on.
  registerOnChange(): void { /* the input's own accessor does it */ }
  registerOnTouched(): void { /* the input's own accessor does it */ }
}
