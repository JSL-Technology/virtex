import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { of } from 'rxjs';

import { SubsidiariesPage } from './subsidiaries.page';
import { SubsidiariesService } from './subsidiaries.service';
import { CountryService } from '../../../../core/services/country.service';
import { NotificationService } from '../../../../core/services/notification';
import { ChartOfAccountsApiService } from '../../../accounting/data/chart-of-accounts.service';

/**
 * L-8b3a: a subsidiary was created without saying whether it is a juridical or a natural person, so
 * the server checked its identifier against every scheme of its market and its documents could not
 * state their issuer.
 */
describe('SubsidiariesPage', () => {
  let component: SubsidiariesPage;
  let fixture: ComponentFixture<SubsidiariesPage>;
  const subsidiaries = {
    getSubsidiaries: jest.fn(),
    createSubsidiary: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    subsidiaries.getSubsidiaries.mockReturnValue(of([]));
    subsidiaries.createSubsidiary.mockReturnValue(of({ id: 'link-1' }));

    await TestBed.configureTestingModule({
      imports: [SubsidiariesPage, TranslateModule.forRoot()],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: SubsidiariesService, useValue: subsidiaries },
        {
          provide: CountryService,
          useValue: {
            getSupportedCountries: () =>
              of([{ countryCode: 'DO', name: 'República Dominicana' }]),
            getCountryConfig: () =>
              of({
                countryCode: 'DO',
                taxIdLabel: 'RNC',
                taxIdExample: '131-24675-3',
              }),
            currentCountry: () => ({
              countryCode: 'DO',
              taxIdExample: '131-24675-3',
            }),
          },
        },
        {
          provide: ChartOfAccountsApiService,
          useValue: {
            searchAccounts: () => of([]),
            getAccountById: () => of(null),
          },
        },
        {
          provide: NotificationService,
          useValue: {
            showSuccess: jest.fn(),
            showHttpError: jest.fn(),
            httpErrorMessage: () => '',
          },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(SubsidiariesPage);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  function fill(values: Record<string, unknown>): void {
    component.openCreateModal();
    component.createForm.patchValue({
      legalName: 'QA Filial SRL',
      taxId: '131246753',
      country: 'DO',
      ...values,
    });
  }

  it('does not create a subsidiary until its kind of person is stated', () => {
    fill({});

    component.onSubmit();

    expect(component.createForm.get('taxpayerKind')?.invalid).toBe(true);
    expect(subsidiaries.createSubsidiary).not.toHaveBeenCalled();
  });

  it('sends the kind stated with the identifier', () => {
    fill({ taxpayerKind: 'individual' });

    component.onSubmit();

    expect(subsidiaries.createSubsidiary).toHaveBeenCalledWith(
      expect.objectContaining({
        taxId: '131246753',
        taxpayerKind: 'individual',
        country: 'DO',
      }),
    );
  });
});
