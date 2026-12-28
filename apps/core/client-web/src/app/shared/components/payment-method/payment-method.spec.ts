import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { provideTranslateService } from '@ngx-translate/core';
import { of, throwError } from 'rxjs';
import { RECEIPT_SETTLEMENT_KINDS, type PaymentMethodRow, type PaymentStatement } from '@virtex/shared/types';
import { DOMINICAN_TEST_PACK, provideTestCountryPack } from '../../../core/api/country-pack.service.testing';
import { PaymentMethodsService } from '../../../core/api/payment-methods.service';
import { VxPaymentMethodComponent, paymentChoices } from './index';

@Component({
  standalone: true,
  imports: [ReactiveFormsModule, VxPaymentMethodComponent],
  template: `<vx-payment-method [formControl]="control" [choices]="payments" />`,
})
class ReceiptHostComponent {
  readonly payments = paymentChoices(RECEIPT_SETTLEMENT_KINDS);
  readonly control = new FormControl<PaymentStatement>({ kind: 'BANK_TRANSFER', code: null });
}

/** One field for how a document was paid, whichever document it is (audit 2026-12-27, FU-34). */
describe('vx-payment-method', () => {
  const row = (code: string, kind: PaymentMethodRow['kind']): PaymentMethodRow => ({
    id: code, code, name: `QA ${code}`, nameTranslations: {}, kind, fiscalCode: null, isSystem: false, isActive: true, sortOrder: 1,
  });
  const own = [row('ON_ACCOUNT', 'CREDIT'), row('ACH', 'BANK_TRANSFER'), row('ZELLE', 'BANK_TRANSFER'), row('CHECK', 'CHECK')];

  function render(catalogue: 'EDITABLE' | 'AUTHORITY_FIXED', active = jest.fn(() => of(own))) {
    TestBed.configureTestingModule({
      imports: [ReceiptHostComponent],
      providers: [
        provideTranslateService(),
        provideTestCountryPack({ ...DOMINICAN_TEST_PACK, paymentMethods: { catalogue, authority: null } }),
        { provide: PaymentMethodsService, useValue: { active } },
      ],
    });
    const fixture = TestBed.createComponent(ReceiptHostComponent);
    fixture.detectChanges();
    const select: HTMLSelectElement = fixture.nativeElement.querySelector('select');
    const texts = () => [...select.options].map((option) => option.textContent?.trim());
    const choose = (index: number) => {
      select.selectedIndex = index;
      select.dispatchEvent(new Event('change'));
    };
    return { fixture, host: fixture.componentInstance, select, texts, choose, active };
  }

  it('offers how it settled where the authority fixes the codes, and asks for no list', () => {
    const { host, texts, choose, active } = render('AUTHORITY_FIXED');
    expect(texts()).toEqual(RECEIPT_SETTLEMENT_KINDS.map((kind) => `treasury.settlement_kind.${kind}`));
    expect(active).not.toHaveBeenCalled();
    choose(RECEIPT_SETTLEMENT_KINDS.indexOf('CHECK'));
    expect(host.control.value).toEqual({ kind: 'CHECK', code: null });
  });

  it('offers the company’s own methods, without the ones that bring no money in', () => {
    const { host, select, texts, choose } = render('EDITABLE');
    expect(texts()).toEqual(['QA ACH', 'QA ZELLE', 'QA CHECK']);
    // What the form says before anybody touches it is what the field shows and what is sent.
    expect(select.selectedIndex).toBe(0);
    expect(host.payments.stated({ kind: 'BANK_TRANSFER', code: null })).toEqual({ kind: 'BANK_TRANSFER', code: 'ACH' });
    choose(1);
    expect(host.control.value).toEqual({ kind: 'BANK_TRANSFER', code: 'ZELLE' });
  });

  it('keeps on the list a method the company no longer takes, on the document that has it', () => {
    const { fixture, host, select, texts } = render('EDITABLE');
    host.control.setValue({ kind: 'CASH', code: 'OLD' });
    fixture.detectChanges();
    expect(texts()).toEqual(['QA ACH', 'QA ZELLE', 'QA CHECK', 'OLD']);
    expect(select.selectedIndex).toBe(3);
  });

  it('still lets the person answer when the company’s methods could not be read', () => {
    const { texts } = render('EDITABLE', jest.fn(() => throwError(() => new Error('offline'))));
    expect(texts()).toHaveLength(RECEIPT_SETTLEMENT_KINDS.length);
  });
});
