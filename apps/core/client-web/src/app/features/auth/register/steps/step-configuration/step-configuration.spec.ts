import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { Router } from '@angular/router';
import { throwError } from 'rxjs';
import { StepConfiguration } from './step-configuration';
import { CountryService } from '../../../../../core/services/country.service';
import { MockCountryService, US_CONFIG } from '../../../../../../testing/country.service.mock';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import es from '../../../../../../assets/i18n/es.json';
import type { CountryConfig } from '../../../../../core/services/country.service';
import { BR_ADDRESS_MODEL, provideTestAddressModels, type TestAddressModelService } from '../../../../../core/api/address-model.service.testing';
import { structuredAddressControls } from '../../../../../shared/components/address-lines';
import { applyCountryConfig } from '../../company-form';
import { FormBuilder } from '@angular/forms';

/**
 * The same shape `RegisterPage` builds. `taxpayerKind` and the `fiscalProfile` sub-group are part
 * of the contract now: the country decides which extra fiscal fields exist and the parent adds the
 * controls, so the component renders whatever is in the group rather than a fixed list.
 */
const makeGroup = () =>
  new FormGroup({
    country: new FormControl('DO'),
    taxpayerKind: new FormControl('company'),
    taxId: new FormControl(''),
    address: new FormControl(''),
    city: new FormControl(''),
    state: new FormControl(''),
    postalCode: new FormControl(''),
    fiscalProfile: new FormGroup({}),
    ...Object.fromEntries(Object.keys(structuredAddressControls()).map((name) => [name, new FormControl('')])),
  });

/** A Brazilian company's configuration: the NF-e's address, with its município by the IBGE's code. */
const BRAZIL_CONFIG: CountryConfig = { ...US_CONFIG, countryCode: 'BR', name: 'Brasil', address: BR_ADDRESS_MODEL };

describe('StepConfiguration', () => {
  let component: StepConfiguration;
  let fixture: ComponentFixture<StepConfiguration>;
  let countryService: MockCountryService;
  let addressModels: TestAddressModelService;
  const mockRouter = { url: '/es/do/auth/register', navigateByUrl: jest.fn() };

  const build = async () => {
    const models = provideTestAddressModels();
    addressModels = models.service;
    await TestBed.configureTestingModule({
      imports: [StepConfiguration, ReactiveFormsModule],
      providers: [
        provideTranslateService(),
        models.provider,
        { provide: CountryService, useClass: MockCountryService },
        { provide: Router, useValue: mockRouter },
      ],
    }).compileComponents();
    // The real catalogue: a line's name is its market's word in the reader's language.
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('es', es);
    translate.use('es');

    fixture = TestBed.createComponent(StepConfiguration);
    component = fixture.componentInstance;
    countryService = TestBed.inject(CountryService) as unknown as MockCountryService;
    component.group = makeGroup();
    fixture.detectChanges();
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    await build();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  describe('country list', () => {
    it('comes from the server, not a list hardcoded in the component', () => {
      // The hardcoded list offered eight countries; two of them had no fiscal region on the
      // server, so choosing one produced a tenant with no chart of accounts and no taxes.
      expect(countryService.getSupportedCountries).toHaveBeenCalled();
      expect(component.countries().map((c) => c.countryCode)).toEqual(['DO', 'US']);
    });

    it('reports a failure instead of falling back to a stale list', async () => {
      TestBed.resetTestingModule();
      const failing = new MockCountryService();
      failing.getSupportedCountries = jest.fn(() => throwError(() => new Error('offline')));

      await TestBed.configureTestingModule({
        imports: [StepConfiguration, ReactiveFormsModule],
        providers: [
          provideTranslateService(),
          provideTestAddressModels().provider,
          { provide: CountryService, useValue: failing },
          { provide: Router, useValue: mockRouter },
        ],
      }).compileComponents();

      const f = TestBed.createComponent(StepConfiguration);
      f.componentInstance.group = makeGroup();
      f.detectChanges();

      expect(f.componentInstance.countries()).toEqual([]);
      expect(f.componentInstance.countriesFailed()).toBe(true);
    });
  });

  it('loads the country config and keeps the URL in step on change', () => {
    component.onCountryChange({ target: { value: 'US' } } as unknown as Event);

    expect(countryService.getCountryConfig).toHaveBeenCalledWith('US');
    expect(mockRouter.navigateByUrl).toHaveBeenCalledWith('/es/us/auth/register');
  });

  describe('country-specific labels', () => {
    it('labels the tax id with the country terminology and shows a real example', () => {
      // These came from `formSchema`, a field no backend endpoint ever populated, so every country
      // showed the generic "Tax ID" label and an empty placeholder.
      expect(component.taxIdLabel()).toBe('RNC / Cédula');
      expect(component.taxIdPlaceholder()).toBe('131-12345-7');
      expect(component.divisionLabel()).toBe('Provincia');
    });

    it('follows the country when it changes', () => {
      countryService.setConfig(US_CONFIG);
      fixture.detectChanges();

      expect(component.taxIdLabel()).toBe('EIN');
      // The division in the reader's words; the ZIP code is the authority's own term.
      expect(component.divisionLabel()).toBe('Estado');
      expect(component.postalCodeLabel()).toBe('ZIP code');
      expect(component.postalCodeRequired()).toBe(true);
    });

    it('offers the coded divisions the country publishes', () => {
      expect(component.divisions()).toEqual(
        expect.arrayContaining([{ code: '01', name: 'Distrito Nacional' }]),
      );
    });

    it('explains the invoicing regime that makes the address mandatory', () => {
      expect(component.invoicingNotice()).toBe('DGII e-CF');

      countryService.setConfig(US_CONFIG);
      fixture.detectChanges();
      expect(component.invoicingNotice()).toBeNull();
    });
  });
  describe('a Brazilian company’s address (F-53a)', () => {
    const inBrazil = () => {
      applyCountryConfig(component.group, BRAZIL_CONFIG, new FormBuilder());
      countryService.setConfig(BRAZIL_CONFIG);
      fixture.detectChanges();
    };
    const select = (id: string): HTMLSelectElement => fixture.nativeElement.querySelector(`#${id}`);
    const choose = (id: string, value: string) => {
      select(id).value = value;
      select(id).dispatchEvent(new Event('change'));
      fixture.detectChanges();
    };

    it('asks the número and the bairro its NF-e states, and the município instead of a typed city', () => {
      inBrazil();
      const text: string = fixture.nativeElement.textContent;
      expect(text).toContain('Número');
      expect(text).toContain('Complemento');
      expect(text).toContain('Barrio');
      expect(component.localityCoded()).toBe(true);
      expect(component.localityLabel()).toBe('Municipio');
      expect(select('localityCode')).not.toBeNull();
      // No city box: the município is chosen, and its name is the catalogue's.
      expect(fixture.nativeElement.querySelectorAll('app-auth-input[formcontrolname="city"]').length).toBe(0);
      expect(component.group.get('addressNumber')?.hasError('required')).toBe(true);
      expect(component.group.get('addressComplement')?.errors).toBeNull();
      expect(component.group.get('localityCode')?.hasError('required')).toBe(true);
      expect(component.group.get('city')?.errors).toBeNull();
    });

    it('offers the municípios of the UF chosen and writes the chosen one’s name into the city', () => {
      inBrazil();
      expect(select('localityCode').options[0].textContent?.trim()).toBe('Elige primero la división');
      choose('state', 'SP');
      expect(addressModels.localityRequests).toEqual(['BR/SP']);
      expect([...select('localityCode').options].map((option) => option.textContent?.trim())).toEqual(['Selecciona una opción', 'Campinas', 'São Paulo']);
      choose('localityCode', '3550308');
      expect(component.group.getRawValue()).toMatchObject({ state: 'SP', localityCode: '3550308', city: 'São Paulo' });
    });

    it('says so when the UF’s municípios could not be read', () => {
      inBrazil();
      choose('state', 'AC');
      expect(fixture.nativeElement.querySelector('#localityCode-failed')?.textContent).toContain('No se pudo cargar la lista');
    });
  });
});
