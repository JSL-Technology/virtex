import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { ControlValueAccessor, NgControl } from '@angular/forms';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, of } from 'rxjs';
import { LocaleStore, TranslateModule, VxLocalizedNamePipe } from '@virtex/shared/ui-i18n';

import { PaymentTermOption, PaymentTermsService } from '../../../core/api/payment-terms.service';

let nextId = 0;

/**
 * The company's payment terms as a select (ARQ-11): what a customer, supplier, invoice or bill
 * picks instead of typing a sentence and a number of days.
 *
 * The value is a term id, or null for "no term of its own". What null means is said in the empty
 * option, because it differs by where the select is: on a customer or supplier the company default
 * applies; on a document, the party's term (or the default). Retired terms are not offered, but a
 * record that still has one shows it, so opening and saving the record does not quietly drop it.
 *
 *     <vx-payment-term-select formControlName="paymentTermId" inputId="paymentTermId" />
 */
@Component({
  selector: 'vx-payment-term-select',
  standalone: true,
  imports: [TranslateModule, VxLocalizedNamePipe],
  template: `
    <select
      [id]="inputId()"
      [disabled]="disabled()"
      [attr.aria-describedby]="describedBy() || null"
      (change)="choose($any($event.target).value)"
      (blur)="onTouched()"
    >
      <option value="" [selected]="!value()">{{ emptyLabel().key | translate: { name: emptyLabel().name } }}</option>
      @if (retiredValue()) {
        <option [value]="value()" selected>{{ 'payment_terms.selector.retired' | translate }}</option>
      }
      @for (term of options(); track term.id) {
        <option [value]="term.id" [selected]="term.id === value()">
          {{ term.code }} — {{ term.name | vxName: term.nameTranslations }}
        </option>
      }
    </select>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VxPaymentTermSelectComponent implements ControlValueAccessor {
  private readonly ngControl = inject(NgControl, { optional: true, self: true });
  private readonly terms = inject(PaymentTermsService);
  private readonly locale = inject(LocaleStore);

  readonly inputId = input<string>(`vx-payment-term-${++nextId}`);
  readonly describedBy = input<string | null>(null);
  /**
   * What an empty choice means here: `'company'` on a party (the company default applies),
   * `'party'` on a document (the party's term, else the default). `partyTermId` names the party's.
   */
  readonly emptyMeans = input<'company' | 'party'>('company');
  readonly partyTermId = input<string | null>(null);

  /** Active terms, loaded once per session by the service. */
  readonly options = toSignal(this.terms.options().pipe(catchError(() => of([] as PaymentTermOption[]))), {
    initialValue: [] as PaymentTermOption[],
  });

  protected readonly value = signal<string | null>(null);
  protected readonly disabled = signal(false);

  /** The record's term is no longer active: shown as such, so saving the record keeps it. */
  protected readonly retiredValue = computed(() => {
    const value = this.value();
    const options = this.options();
    return !!value && options.length > 0 && !options.some((term) => term.id === value);
  });

  /** What leaving it empty means, naming the term that then applies. */
  protected readonly emptyLabel = computed(() => {
    const options = this.options();
    const party = this.emptyMeans() === 'party' ? options.find((term) => term.id === this.partyTermId()) : undefined;
    const fallback = party ?? options.find((term) => term.isDefault);
    return {
      key: party ? 'payment_terms.selector.party_default' : 'payment_terms.selector.company_default',
      name: fallback ? `${fallback.code} — ${this.locale.nameOf(fallback.name, fallback.nameTranslations)}` : '—',
    };
  });

  private onChange: (value: string | null) => void = () => undefined;
  protected onTouched: () => void = () => undefined;

  constructor() {
    if (this.ngControl) this.ngControl.valueAccessor = this;
  }

  protected choose(id: string): void {
    const next = id || null;
    this.value.set(next);
    this.onChange(next);
  }

  writeValue(value: string | null | undefined): void {
    this.value.set(value || null);
  }

  registerOnChange(fn: (value: string | null) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }

  setDisabledState(disabled: boolean): void {
    this.disabled.set(disabled);
  }
}
