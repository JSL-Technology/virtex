import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { TaxesService } from '../../../../core/api/taxes.service';
import { NotificationService } from '../../../../core/services/notification';
import { TaxFormPage } from './tax-form.page';

/** The law's rate is the platform's to keep: a company renames its row and nothing else (ADR-0035). */
describe('TaxFormPage', () => {
  const ITBIS = { id: 't-1', name: 'ITBIS', nameTranslations: {}, rate: 18, type: 'Porcentaje', countryCode: 'DO', effectiveFrom: '2013-01-01', effectiveTo: null };
  const taxes = { getTaxById: jest.fn(), updateTax: jest.fn(() => of({})), createTax: jest.fn() };
  const notifications = { showSuccess: jest.fn(), showError: jest.fn(), showHttpError: jest.fn() };

  function open(tax: object) {
    taxes.getTaxById.mockReturnValue(of(tax));
    TestBed.configureTestingModule({
      imports: [TaxFormPage, TranslateModule.forRoot()],
      providers: [provideRouter([{ path: '**', children: [] }]), { provide: TaxesService, useValue: taxes }, { provide: NotificationService, useValue: notifications }],
    });
    const fixture = TestBed.createComponent(TaxFormPage);
    fixture.componentRef.setInput('id', 't-1');
    fixture.detectChanges();
    return fixture;
  }

  afterEach(() => jest.clearAllMocks());

  it('shows the rate the law fixes without letting it be changed, and saves the name', () => {
    const fixture = open({ ...ITBIS, statutoryCode: 'ITBIS_18' });
    const { taxForm } = fixture.componentInstance;
    expect(['name', 'rate', 'type', 'countryCode', 'effectiveFrom', 'effectiveTo'].map((name) => taxForm.get(name)?.disabled)).toEqual([false, true, true, true, true, true]);
    expect(fixture.nativeElement.textContent).toContain('masters.tax_form.statutory_help');
    taxForm.patchValue({ name: 'QA-ITBIS' });
    fixture.componentInstance.saveTax();
    expect(taxes.updateTax).toHaveBeenCalledWith('t-1', expect.objectContaining({ name: 'QA-ITBIS', rate: 18, effectiveFrom: '2013-01-01' }));
  });

  it('leaves the company its own taxes, and says what the server refused', () => {
    const fixture = open(ITBIS);
    expect(fixture.componentInstance.taxForm.get('rate')?.enabled).toBe(true);
    expect(fixture.nativeElement.textContent).not.toContain('masters.tax_form.statutory_help');
    const refusal = { error: { messageKey: 'taxes.statutory_rate_is_the_law' } };
    taxes.updateTax.mockReturnValueOnce(throwError(() => refusal));
    fixture.componentInstance.saveTax();
    expect(notifications.showHttpError).toHaveBeenCalledWith(refusal, 'masters.tax_form.error_updating_tax');
  });
});
