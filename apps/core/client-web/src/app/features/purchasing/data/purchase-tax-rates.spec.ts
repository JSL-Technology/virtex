import { TestBed } from '@angular/core/testing';
import { LocaleStore } from '@virtex/shared/ui-i18n';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import type { PurchaseTaxRates } from '@virtex/shared/types';
import { purchaseTaxRates, type PurchaseTaxFacts } from './purchase-tax-rates';
import { PurchasingService } from './purchasing.service';

/** The rates an order, a quotation or an agreement offers, and what it says of a line that states none. */
describe('the rates of a purchase', () => {
  let facts: PurchaseTaxFacts;
  let answer: PurchaseTaxRates;
  const taxRates = jest.fn(() => of(answer));

  function rates() {
    TestBed.configureTestingModule({
      providers: [provideTranslateService({ fallbackLang: 'es' }), { provide: PurchasingService, useValue: { taxRates } }],
    });
    TestBed.inject(LocaleStore).setLanguage('es');
    TestBed.inject(TranslateService).setTranslation('es', {
      'purchasing.tax_rate_usual': 'La habitual',
      'purchasing.tax_rate_usual_is': 'La habitual ({{rate}})',
      'purchasing.tax_rate_of_product': 'La del producto',
    });
    const read = TestBed.runInInjectionContext(() => purchaseTaxRates(() => facts));
    read.follow();
    jest.advanceTimersByTime(300);
    return read;
  }

  beforeEach(() => {
    jest.useFakeTimers();
    taxRates.mockClear();
    facts = { date: '2026-03-02', supplierId: null };
    answer = { taxRates: [0.18, 0.16, 0], usualTaxRate: 0.18 };
  });
  afterEach(() => jest.useRealTimers());

  it('are those of its day, and are not asked for while the day is half typed', () => {
    facts = { date: '2026-03', supplierId: 's-1' };
    const read = rates();
    expect(taxRates).not.toHaveBeenCalled();
    expect(read.rates()).toEqual([]);
    facts = { date: '2026-03-02', supplierId: 's-1' };
    read.follow();
    jest.advanceTimersByTime(300);
    expect(taxRates).toHaveBeenCalledWith({ date: '2026-03-02', supplierId: 's-1' });
    expect(read.rates()).toEqual([0.18, 0.16, 0]);
  });

  it('says in words what a line that states none carries', () => {
    const read = rates();
    expect(read.unstated().replace(/\s/g, ' ')).toMatch(/^La habitual \(18 ?%\)$/);
    expect(read.unstated(true)).toBe('La del producto');
  });

  it('is its product\'s only while that one is in force', () => {
    const read = rates();
    expect(read.usualFor(0.16)).toBe(0.16);
    expect(read.usualFor(null)).toBe(0.18);
    expect(read.usualFor(0.12)).toBe(0.18);
  });

  it('is none from a supplier abroad, whatever the product', () => {
    answer = { taxRates: [0.18, 0.16, 0], usualTaxRate: 0 };
    const read = rates();
    expect(read.usualFor(0.16)).toBe(0);
    expect(read.unstated(true)).toMatch(/^La habitual \(0/);
  });

  it('is only the product\'s where the company has not said its own', () => {
    answer = { taxRates: [], usualTaxRate: null };
    const read = rates();
    expect(read.usualFor(0.0725)).toBe(0.0725);
    expect(read.usualFor(null)).toBeNull();
    expect(read.unstated()).toBe('La habitual');
  });
});
