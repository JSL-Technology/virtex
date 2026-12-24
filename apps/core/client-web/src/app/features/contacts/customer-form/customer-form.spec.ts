import { ComponentFixture, TestBed } from '@angular/core/testing';
import { CustomerFormPage } from './customer-form.page';
import { CustomersService } from '../../../core/api/customers.service';
import { NotificationService } from '../../../core/services/notification';
import { of } from 'rxjs';
import { provideRouter } from '@angular/router';
import { provideMutableTestCountryPack, testCountryPack } from '../../../core/api/country-pack.service.testing';

describe('CustomerFormPage', () => {
  let component: CustomerFormPage;
  let fixture: ComponentFixture<CustomerFormPage>;
  let mockCustomersService: any;
  let mockNotificationService: any;
  let pack: ReturnType<typeof provideMutableTestCountryPack>;

  beforeEach(async () => {
    mockCustomersService = {
      getCustomerById: jest.fn().mockReturnValue(of({
        id: '1',
        companyName: 'Test Customer',
        email: 'test@example.com',
        phone: '123456789'
      })),
      createCustomer: jest.fn().mockReturnValue(of({})),
      updateCustomer: jest.fn().mockReturnValue(of({})),
    };
    mockNotificationService = {
      showError: jest.fn(),
      showSuccess: jest.fn(),
    };

    pack = provideMutableTestCountryPack();
    await TestBed.configureTestingModule({
      imports: [CustomerFormPage],
      providers: [
        pack.provider,
        { provide: CustomersService, useValue: mockCustomersService },
        { provide: NotificationService, useValue: mockNotificationService },
        provideRouter([]),
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(CustomerFormPage);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  // A customer under the Dominican RST withholds no ITBIS: a fact about them, not about the sale (R-11).
  it('records the tax regime the authority assigned, and the ordinary one as none', () => {
    const select = fixture.nativeElement.querySelector('#taxRegime') as HTMLSelectElement;
    expect([...select.options].map((option) => option.value)).toEqual(['', 'RST']);

    component.customerForm.patchValue({ companyName: 'Colmado RST', country: 'DO', taxRegime: 'RST' });
    component.saveCustomer();
    expect(mockCustomersService.createCustomer).toHaveBeenLastCalledWith(expect.objectContaining({ taxRegime: 'RST' }));

    component.customerForm.patchValue({ taxRegime: '' });
    component.saveCustomer();
    expect(mockCustomersService.createCustomer.mock.calls.at(-1)[0].taxRegime ?? null).toBeNull();
  });

  it('asks nothing about it where the market has no regime of the kind', () => {
    pack.set(testCountryPack({ countryCode: 'MX', withholding: { applies: true, partyTaxRegimes: [] } }));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('#taxpayerType')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('#taxRegime')).toBeNull();
  });
});
