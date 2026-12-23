import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { ChartOfAccountsApiService } from '../../../core/api/chart-of-accounts.service';
import { provideMutableTestCountryPack, testCountryPack } from '../../../core/api/country-pack.service.testing';
import { IdentityDocumentsService } from '../../../core/api/identity-documents.service';
import { SuppliersService } from '../../../core/api/suppliers.service';
import { NotificationService } from '../../../core/services/notification';
import { SupplierForm } from './supplier-form';

/** A supplier's tax regime decides what is withheld from it, whatever kind of taxpayer it is (R-11). */
describe('SupplierForm · the tax regime of the supplier', () => {
  const suppliers = {
    getSupplierById: jest.fn(),
    listBankAccounts: jest.fn(() => of([])),
    createSupplier: jest.fn(() => of({})),
    updateSupplier: jest.fn(() => of({})),
  };

  const open = async (id: string | null = null, query: Record<string, string> = {}) => {
    jest.clearAllMocks();
    const pack = provideMutableTestCountryPack();
    const params = { paramMap: convertToParamMap(id ? { id } : {}), queryParamMap: convertToParamMap(query) };
    await TestBed.configureTestingModule({
      imports: [SupplierForm],
      providers: [
        pack.provider,
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { snapshot: params } },
        { provide: SuppliersService, useValue: suppliers },
        { provide: NotificationService, useValue: { showError: jest.fn(), showSuccess: jest.fn(), showHttpError: jest.fn() } },
        { provide: ChartOfAccountsApiService, useValue: { searchAccounts: () => of([]), getAccountById: () => of({}) } },
        { provide: IdentityDocumentsService, useValue: { list: () => of([]), label: () => '' } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(SupplierForm);
    fixture.detectChanges();
    return { fixture, pack, form: fixture.componentInstance, field: () => fixture.nativeElement.querySelector('#taxRegime') as HTMLSelectElement | null };
  };

  it('is offered as the market lists it, and recorded with the supplier', async () => {
    const { form, field } = await open();
    expect([...(field()?.options ?? [])].map((option) => option.value)).toEqual(['', 'RST']);
    form.supplierForm.patchValue({ name: 'Taller RST', taxRegime: 'RST' });
    form.saveSupplier();
    expect(suppliers.createSupplier).toHaveBeenCalledWith(expect.objectContaining({ taxRegime: 'RST' }));
  });

  it('is cleared, not left as it was, when the supplier goes back to the ordinary regime', async () => {
    suppliers.getSupplierById.mockReturnValue(of({ id: 's1', name: 'Taller RST', taxRegime: 'RST' }));
    const { form, field } = await open('s1');
    expect(form.supplierForm.value.taxRegime).toBe('RST');
    expect(field()).not.toBeNull();
    form.supplierForm.patchValue({ taxRegime: '' });
    form.saveSupplier();
    expect(suppliers.updateSupplier).toHaveBeenCalledWith('s1', expect.objectContaining({ taxRegime: null }));
  });

  it('starts from the identifier the document states, letters and length as they are', async () => {
    const { form } = await open(null, { name: 'Global Trade GmbH', taxId: ' DE123456789-0042 ' });
    expect(form.supplierForm.value).toMatchObject({ name: 'Global Trade GmbH', taxId: 'DE123456789-0042' });
  });

  it('is not asked in a market with no regime of the kind', async () => {
    const { fixture, pack, field } = await open();
    pack.set(testCountryPack({ countryCode: 'MX', withholding: { applies: true, partyTaxRegimes: [] } }));
    fixture.detectChanges();
    expect(field()).toBeNull();
  });
});
