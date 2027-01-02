import { ComponentFixture, TestBed } from '@angular/core/testing';
import { CustomerFormPage } from './customer-form.page';
import { CustomersService } from '../../../core/api/customers.service';
import { NotificationService } from '../../../core/services/notification';
import { of } from 'rxjs';
import { provideRouter } from '@angular/router';
import {
  AR_RECEIVER_VAT_CONDITION,
  BR_RECIPIENT_IE_INDICATOR,
  BR_RECIPIENT_STATE_REGISTRATION,
  CL_BUYER_LINE_OF_BUSINESS,
  provideMutableTestCountryPack,
  testCountryPack,
} from '../../../core/api/country-pack.service.testing';
import { IdentityDocumentsService, IdentityDocumentTypeOption } from '../../../core/api/identity-documents.service';
import { provideTestAddressModels, type TestAddressModelService } from '../../../core/api/address-model.service.testing';

const documentType = (code: string, appliesTo: IdentityDocumentTypeOption['appliesTo']): IdentityDocumentTypeOption => ({
  code,
  countryCode: 'CO',
  labelKey: `identity_document.co.${code.toLowerCase()}`,
  labelVerbatim: code,
  example: null,
  pattern: '.*',
  requirement: 'optional',
  appliesTo,
  isDefault: code === 'NIT',
});

describe('CustomerFormPage', () => {
  let component: CustomerFormPage;
  let fixture: ComponentFixture<CustomerFormPage>;
  let mockCustomersService: any;
  let mockNotificationService: any;
  let pack: ReturnType<typeof provideMutableTestCountryPack>;
  let addressModels: TestAddressModelService;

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
    const models = provideTestAddressModels();
    addressModels = models.service;
    await TestBed.configureTestingModule({
      imports: [CustomerFormPage],
      providers: [
        pack.provider,
        models.provider,
        { provide: CustomersService, useValue: mockCustomersService },
        { provide: NotificationService, useValue: mockNotificationService },
        {
          provide: IdentityDocumentsService,
          useValue: {
            list: () => of([documentType('NIT', 'both'), documentType('CC', 'individual')]),
            label: (type: IdentityDocumentTypeOption) => type.code,
          },
        },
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

  // A NIT is issued to companies and natural persons alike; a cédula only to persons (L-8b2).
  it('asks whether the customer is a company or a person only of a document issued to both', () => {
    const kindSelect = () => fixture.nativeElement.querySelector('#taxpayerKind') as HTMLSelectElement | null;
    expect(component.customerForm.get('identityDocumentTypeCode')?.value).toBe('NIT');
    expect([...kindSelect()!.options].map((option) => option.value)).toEqual(['', 'company', 'individual']);

    component.customerForm.patchValue({ companyName: 'Andina SAS', country: 'CO', taxId: '9001234568', taxpayerKind: 'company' });
    component.saveCustomer();
    expect(mockCustomersService.createCustomer).toHaveBeenLastCalledWith(expect.objectContaining({ taxpayerKind: 'company' }));

    // The kind left in the select is not sent once the document says it by itself.
    component.customerForm.patchValue({ identityDocumentTypeCode: 'CC', taxId: '1020304050' });
    fixture.detectChanges();
    expect(kindSelect()).toBeNull();
    component.saveCustomer();
    expect(mockCustomersService.createCustomer.mock.calls.at(-1)[0].taxpayerKind ?? null).toBeNull();
  });

  /**
   * AFIP has every comprobante state its buyer's VAT condition, and the class follows from it
   * (L-8b3b): the form asks it of every customer of an Argentine company, refuses to save without
   * it, and sends the answer whole.
   */
  it('asks what the company’s authority has every document state about the buyer', () => {
    pack.set(testCountryPack({ countryCode: 'AR', customers: { fiscalAttributes: [AR_RECEIVER_VAT_CONDITION] } }));
    fixture.detectChanges();
    const condition = fixture.nativeElement.querySelector('#buyer-fiscal-condicionIva') as HTMLSelectElement;
    expect([...condition.options].map((option) => option.value)).toEqual(['', '1', '5', '6']);

    component.customerForm.patchValue({ companyName: 'Mayorista Cordobés SA', country: 'AR' });
    component.saveCustomer();
    expect(mockCustomersService.createCustomer).not.toHaveBeenCalled();
    expect(component.problems().length).toBeGreaterThan(0);

    component.fiscalProfileGroup.patchValue({ condicionIva: '1' });
    component.saveCustomer();
    expect(mockCustomersService.createCustomer).toHaveBeenLastCalledWith(expect.objectContaining({ fiscalProfile: { condicionIva: '1' } }));
  });

  it('shows the answer a customer gave, whether the pack or the customer arrives first', () => {
    mockCustomersService.getCustomerById.mockReturnValue(
      of({ id: '7', companyName: 'Monotributista', country: 'AR', fiscalProfile: { condicionIva: '6' } }),
    );
    fixture.componentRef.setInput('id', '7');
    fixture.detectChanges();
    pack.set(testCountryPack({ countryCode: 'AR', customers: { fiscalAttributes: [AR_RECEIVER_VAT_CONDITION] } }));
    fixture.detectChanges();
    expect(component.fiscalProfileGroup.get('condicionIva')?.value).toBe('6');

    component.saveCustomer();
    expect(mockCustomersService.updateCustomer).toHaveBeenLastCalledWith('7', expect.objectContaining({ fiscalProfile: { condicionIva: '6' } }));
  });

  /**
   * The SII's giro is asked of every Chilean customer and required of one that states a RUT, as the
   * server requires it (L-8b3c): a customer with no RUT — the «Consumidor final» — is saved
   * without one, and one with a RUT is not saved until it answers.
   */
  it('requires the Chilean giro exactly while the customer states a RUT', () => {
    pack.set(testCountryPack({ countryCode: 'CL', customers: { fiscalAttributes: [CL_BUYER_LINE_OF_BUSINESS] } }));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('#buyer-fiscal-giro')).not.toBeNull();

    component.customerForm.patchValue({ companyName: 'Cliente sin RUT', country: 'CL' });
    fixture.detectChanges();
    expect(component.fiscalProfileGroup.get('giro')?.hasError('required')).toBe(false);

    component.customerForm.patchValue({ taxId: '76086428-5' });
    fixture.detectChanges();
    expect(component.fiscalProfileGroup.get('giro')?.hasError('required')).toBe(true);
    component.saveCustomer();
    expect(mockCustomersService.createCustomer).not.toHaveBeenCalled();

    component.fiscalProfileGroup.patchValue({ giro: 'Comercio al por mayor' });
    component.saveCustomer();
    expect(mockCustomersService.createCustomer).toHaveBeenLastCalledWith(expect.objectContaining({ fiscalProfile: { giro: 'Comercio al por mayor' } }));

    component.customerForm.patchValue({ taxId: '' });
    component.fiscalProfileGroup.patchValue({ giro: '' });
    fixture.detectChanges();
    expect(component.fiscalProfileGroup.get('giro')?.hasError('required')).toBe(false);
  });

  /**
   * The NF-e's destinatário states its standing before the ICMS, and its IE as that standing
   * requires (L-8b3d): the form asks the IE of a contribuinte, offers it to a não contribuinte and
   * does not ask it of an isento — so it sends what the server accepts.
   */
  it('asks the Brazilian IE as the customer’s ICMS standing requires', () => {
    pack.set(testCountryPack({ countryCode: 'BR', customers: { fiscalAttributes: [BR_RECIPIENT_IE_INDICATOR, BR_RECIPIENT_STATE_REGISTRATION] } }));
    component.customerForm.patchValue({ companyName: 'Distribuidora Carioca', country: 'BR', taxId: '98765432000110' });
    fixture.detectChanges();
    const registration = () => component.fiscalProfileGroup.get('inscricaoEstadual');
    const shown = () => fixture.nativeElement.querySelector('#buyer-fiscal-inscricaoEstadual') !== null;

    component.fiscalProfileGroup.patchValue({ indicadorIE: '1' });
    fixture.detectChanges();
    expect(shown()).toBe(true);
    expect(registration()?.hasError('required')).toBe(true);
    component.saveCustomer();
    expect(mockCustomersService.createCustomer).not.toHaveBeenCalled();

    registration()?.setValue('86.321.140');
    component.saveCustomer();
    expect(mockCustomersService.createCustomer).toHaveBeenLastCalledWith(
      expect.objectContaining({ fiscalProfile: { indicadorIE: '1', inscricaoEstadual: '86.321.140' } }),
    );

    // An isento states no IE: the field goes, and its answer with it.
    component.fiscalProfileGroup.patchValue({ indicadorIE: '2' });
    fixture.detectChanges();
    expect(shown()).toBe(false);
    component.saveCustomer();
    expect(mockCustomersService.createCustomer).toHaveBeenLastCalledWith(expect.objectContaining({ fiscalProfile: { indicadorIE: '2' } }));

    // A não contribuinte may state one, and is not required to.
    component.fiscalProfileGroup.patchValue({ indicadorIE: '9' });
    fixture.detectChanges();
    expect(shown()).toBe(true);
    expect(registration()?.hasError('required')).toBe(false);
  });

  it('asks nothing about it where the market has no regime of the kind', () => {
    pack.set(testCountryPack({ countryCode: 'MX', withholding: { applies: true, partyTaxRegimes: [] } }));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('#taxpayerType')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('#taxRegime')).toBeNull();
  });
  // The customer's country decides its address, not the company's market (F-53a).
  it('writes a Dominican company’s customer in São Paulo as Brazil writes addresses', () => {
    const select = (id: string): HTMLSelectElement => fixture.nativeElement.querySelector(`#${id}`);
    const choose = (id: string, value: string) => {
      select(id).value = value;
      select(id).dispatchEvent(new Event('change'));
      fixture.detectChanges();
    };
    component.customerForm.patchValue({ companyName: 'Distribuidora Paulista', country: 'BR', address: 'Avenida Paulista' });
    fixture.detectChanges();
    expect(addressModels.modelRequests).toContain('BR');
    // Its UF from Brazil's list, not a free-text state; no city box: the município is chosen.
    expect([...select('stateOrProvince').options].map((option) => option.value)).toEqual(['', 'AC', 'RJ', 'SP']);
    expect(fixture.nativeElement.querySelector('#city')).toBeNull();
    for (const part of ['addressNumber', 'addressComplement', 'addressDistrict']) expect(select(part)).not.toBeNull();

    choose('stateOrProvince', 'SP');
    choose('localityCode', '3550308');
    component.customerForm.patchValue({ addressNumber: '1000', addressDistrict: 'Bela Vista' });
    component.saveCustomer();
    expect(mockCustomersService.createCustomer).toHaveBeenLastCalledWith(
      expect.objectContaining({
        country: 'BR',
        address: 'Avenida Paulista',
        addressNumber: '1000',
        addressDistrict: 'Bela Vista',
        stateOrProvince: 'SP',
        localityCode: '3550308',
        city: 'São Paulo',
      }),
    );
  });

  it('empties the lines the customer’s new country does not have, so the server is not sent them', () => {
    component.customerForm.patchValue({ country: 'BR' });
    fixture.detectChanges();
    component.customerForm.patchValue({ addressNumber: '1000', addressDistrict: 'Bela Vista', stateOrProvince: 'SP', localityCode: '3550308', city: 'São Paulo' });
    component.customerForm.patchValue({ country: 'DO' });
    fixture.detectChanges();
    expect(component.customerForm.getRawValue()).toMatchObject({ addressNumber: '', addressDistrict: '', localityCode: '', stateOrProvince: '' });
    // A Dominican city is typed, and its province is chosen from the DGII's.
    expect(fixture.nativeElement.querySelector('#city')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('#addressNumber')).toBeNull();
  });
});
