import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { of } from 'rxjs';

import { VxPaymentTermSelectComponent } from './payment-term-select.component';
import { PaymentTermOption, PaymentTermsService } from '../../../core/api/payment-terms.service';

const options: PaymentTermOption[] = [
  { id: 't-00', code: 'NET00', name: 'Contado', isDefault: true, installments: [{ percentage: 100, dueDays: 0 }], earlyPaymentDiscount: null },
  { id: 't-30', code: 'NET30', name: 'Neto 30', isDefault: false, installments: [{ percentage: 100, dueDays: 30 }], earlyPaymentDiscount: null },
];

@Component({
  standalone: true,
  imports: [ReactiveFormsModule, VxPaymentTermSelectComponent],
  template: `<vx-payment-term-select [formControl]="control" inputId="term" [emptyMeans]="emptyMeans()" [partyTermId]="partyTermId()" />`,
})
class HostComponent {
  readonly control = new FormControl<string | null>(null);
  readonly emptyMeans = signal<'company' | 'party'>('company');
  readonly partyTermId = signal<string | null>(null);
}

/**
 * The payment-term select (ARQ-11): what customers, suppliers, invoices and bills pick instead of
 * a sentence and a number of days that disagreed.
 */
describe('VxPaymentTermSelectComponent', () => {
  function render(value: string | null = null) {
    TestBed.configureTestingModule({
      imports: [HostComponent, TranslateModule.forRoot()],
      providers: [{ provide: PaymentTermsService, useValue: { options: () => of(options) } }],
    });
    const fixture = TestBed.createComponent(HostComponent);
    fixture.componentInstance.control.setValue(value);
    fixture.detectChanges();
    const select = (fixture.nativeElement as HTMLElement).querySelector('select') as HTMLSelectElement;
    return { fixture, host: fixture.componentInstance, select };
  }
  const texts = (select: HTMLSelectElement) => Array.from(select.options).map((option) => option.textContent?.trim());

  it('offers the active terms and says the company default applies when left empty', () => {
    const { select } = render();
    expect(select.id).toBe('term');
    expect(texts(select)).toEqual(['payment_terms.selector.company_default', 'NET00 — Contado', 'NET30 — Neto 30']);
    expect(select.value).toBe('');
  });

  it("on a document, says the party's own term applies when left empty", () => {
    const { fixture, host, select } = render();
    host.emptyMeans.set('party');
    host.partyTermId.set('t-30');
    fixture.detectChanges();
    expect(select.options[0].textContent?.trim()).toBe('payment_terms.selector.party_default');
  });

  it('writes the chosen id, and null for the empty option', () => {
    const { host, select } = render();
    select.value = 't-30';
    select.dispatchEvent(new Event('change'));
    expect(host.control.value).toBe('t-30');
    select.value = '';
    select.dispatchEvent(new Event('change'));
    expect(host.control.value).toBeNull();
  });

  it('shows a retired term the record still has, so saving the record keeps it', () => {
    const { select } = render('t-retired');
    expect(texts(select)).toContain('payment_terms.selector.retired');
    expect(select.value).toBe('t-retired');
  });

  it('follows the control when it is disabled', () => {
    const { fixture, host, select } = render('t-00');
    expect(select.value).toBe('t-00');
    host.control.disable();
    fixture.detectChanges();
    expect(select.disabled).toBe(true);
  });
});
