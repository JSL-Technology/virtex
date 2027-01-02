import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { of } from 'rxjs';

import { CompanyProfilePage } from './company-profile.page';
import { OrganizationService } from '../../../shared/service/organization.service';
import { CountryService } from '../../../core/services/country.service';
import { NotificationService } from '../../../core/services/notification';
import { BR_ADDRESS_MODEL, US_ADDRESS_MODEL, provideTestAddressModels } from '../../../core/api/address-model.service.testing';

/**
 * QA A-02: what signup collected was saved but not shown, the country was free text, and the
 * EIN read `129007988`.
 */
describe('CompanyProfilePage', () => {
  let component: CompanyProfilePage;
  let fixture: ComponentFixture<CompanyProfilePage>;
  const organizations = {
    getProfile: jest.fn(),
    updateProfile: jest.fn(),
  };
  const countries = {
    getCountryConfig: jest.fn(),
  };

  beforeEach(async () => {
    // One set of doubles for the suite: what an earlier test sent is not this test's.
    jest.clearAllMocks();
    organizations.getProfile.mockReturnValue(
      of({
        id: 'org-1',
        legalName: 'QA LLC',
        taxId: '129007988',
        address: '1600 Pennsylvania Ave NW',
        city: 'Washington',
        state: 'DC',
        postalCode: '20500',
        industry: 'TECHNOLOGY',
        country: 'US',
        taxpayerKind: 'company',
      }),
    );
    organizations.updateProfile.mockReturnValue(of({ taxId: '129007988' }));
    countries.getCountryConfig.mockReturnValue(
      of({
        countryCode: 'US',
        taxIdLabel: 'EIN',
        taxIdExample: '12-3456789',
        address: { ...US_ADDRESS_MODEL, divisions: [{ code: 'DC', name: 'District of Columbia' }] },
      }),
    );

    await TestBed.configureTestingModule({
      imports: [CompanyProfilePage, TranslateModule.forRoot()],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideTestAddressModels().provider,
        { provide: OrganizationService, useValue: organizations },
        { provide: CountryService, useValue: countries },
        { provide: NotificationService, useValue: { showSuccess: jest.fn(), showError: jest.fn() } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(CompanyProfilePage);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('shows the address, city, state, postal code and industry given at signup', () => {
    expect(component.profileForm.getRawValue()).toMatchObject({
      address: '1600 Pennsylvania Ave NW',
      city: 'Washington',
      state: 'DC',
      postalCode: '20500',
      industry: 'TECHNOLOGY',
      country: 'US',
    });
  });

  it('writes the tax id in the country\'s format', () => {
    expect(component.profileForm.get('taxId')?.value).toBe('12-9007988');
    expect(component.taxIdLabel()).toBe('EIN');
  });

  it('shows the company\'s market fixed, and never sends it', () => {
    expect(component.profileForm.get('country')?.value).toBe('US');
    expect(component.profileForm.get('country')?.disabled).toBe(true);

    component.profileForm.get('city')?.setValue('Arlington');
    component.profileForm.get('city')?.markAsDirty();
    component.saveProfile();

    expect(organizations.updateProfile).toHaveBeenCalledWith({ city: 'Arlington' });
  });

  it('shows the kind the company stated, and sends a correction with the answers judged under it', () => {
    // The kind was read and never shown: a company recorded as the wrong kind of person had its EIN
    // checked as an SSN, and nothing to correct it with (L-8b3a).
    expect(component.profileForm.get('taxpayerKind')?.value).toBe('company');
    expect(component.taxpayerKind()).toBe('company');

    component.profileForm.get('taxpayerKind')?.setValue('individual');
    component.profileForm.get('taxpayerKind')?.markAsDirty();
    component.profileForm.get('taxpayerKind')?.updateValueAndValidity();
    expect(component.taxpayerKind()).toBe('individual');
    component.saveProfile();

    expect(organizations.updateProfile).toHaveBeenCalledWith({ taxpayerKind: 'individual', fiscalProfile: {} });
  });

  it('does not save a tax id without the kind of person that holds it', () => {
    component.profileForm.get('taxpayerKind')?.setValue('');
    component.profileForm.get('city')?.setValue('Arlington');
    component.profileForm.get('city')?.markAsDirty();
    component.saveProfile();

    expect(component.profileForm.get('taxpayerKind')?.invalid).toBe(true);
    expect(organizations.updateProfile).not.toHaveBeenCalled();
  });

  it('offers this country\'s division catalogue and an example phone of this country', () => {
    expect(component.divisions()).toEqual([{ code: 'DC', name: 'District of Columbia' }]);
    expect(component.phoneExample()).toMatch(/\(\d{3}\) \d{3}-\d{4}/);
  });
  describe('a Brazilian company (F-53a)', () => {
    beforeEach(() => {
      organizations.getProfile.mockReturnValue(
        of({
          id: 'org-2',
          legalName: 'QA Ltda',
          taxId: '11222333000181',
          address: 'Avenida Paulista',
          addressNumber: '1000',
          addressComplement: null,
          addressDistrict: 'Bela Vista',
          city: 'São Paulo',
          localityCode: '3550308',
          state: 'SP',
          postalCode: '01310-100',
          country: 'BR',
          taxpayerKind: 'company',
        }),
      );
      countries.getCountryConfig.mockReturnValue(of({ countryCode: 'BR', taxIdLabel: 'CNPJ', taxIdExample: '11.222.333/0001-81', address: BR_ADDRESS_MODEL }));
      fixture = TestBed.createComponent(CompanyProfilePage);
      component = fixture.componentInstance;
      fixture.detectChanges();
    });

    it('shows the número, the bairro and the município it stated, unchanged', () => {
      expect(component.profileForm.getRawValue()).toMatchObject({
        addressNumber: '1000',
        addressDistrict: 'Bela Vista',
        localityCode: '3550308',
        city: 'São Paulo',
        state: 'SP',
      });
      expect(component.profileForm.dirty).toBe(false);
      expect(component.localityCoded()).toBe(true);
      const options = [...(fixture.nativeElement.querySelector('#localityCode') as HTMLSelectElement).options].map((option) => option.value);
      expect(options).toEqual(['', '3509502', '3550308']);
    });

    it('sends the município with the catalogue’s name of it, which the server judges together', () => {
      const select = fixture.nativeElement.querySelector('#localityCode') as HTMLSelectElement;
      select.value = '3509502';
      select.dispatchEvent(new Event('change'));
      component.saveProfile();
      expect(organizations.updateProfile).toHaveBeenCalledWith({ city: 'Campinas', localityCode: '3509502' });
    });

    it('does not save a company address without the bairro its NF-e states', () => {
      component.profileForm.get('addressDistrict')?.setValue('');
      component.profileForm.get('addressDistrict')?.markAsDirty();
      component.saveProfile();
      expect(organizations.updateProfile).not.toHaveBeenCalled();
      expect(component.profileForm.get('addressDistrict')?.hasError('required')).toBe(true);
    });
  });
});
