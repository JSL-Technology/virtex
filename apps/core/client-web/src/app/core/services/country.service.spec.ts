import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { LocaleStore } from '@virtex/shared/ui-i18n';
import { DOMINICAN_CONFIG, US_CONFIG } from '../../../testing/country.service.mock';
import { CountryService } from './country.service';

/**
 * The country a form is filled under (audit 2026-12-27, FU-48).
 *
 * One signal held it, and the company's own, and whichever country anybody had last looked at.
 */
describe('CountryService', () => {
  let service: CountryService;
  let http: HttpTestingController;
  const rulesOf = (code: string) => http.expectOne((request) => request.url.endsWith(`/localization/config/${code}`));

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateService()] });
    service = TestBed.inject(CountryService);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('looking at a country does not choose it', () => {
    service.choose('DO');
    rulesOf('DO').flush(DOMINICAN_CONFIG);

    service.configOf('us').subscribe();
    rulesOf('US').flush(US_CONFIG);
    expect(service.chosen()?.fiscalAuthority).toBe('DGII');
    expect(service.chosenCode()).toBe('do');
  });

  it('the last one chosen is the one there is, whichever answers first', () => {
    service.choose('DO');
    const first = rulesOf('DO');
    service.choose('US');
    // Until its rules arrive there are none: never the other country's.
    expect(service.chosen()).toBeNull();
    rulesOf('US').flush(US_CONFIG);
    if (!first.cancelled) first.flush(DOMINICAN_CONFIG);
    expect(service.chosen()?.countryCode).toBe('US');
  });

  it('a country whose rules could not be read has none, and says so; choosing it again asks again', () => {
    service.choose('DO');
    rulesOf('DO').flush(DOMINICAN_CONFIG);
    service.choose('US');
    rulesOf('US').flush('', { status: 503, statusText: 'Error' });
    expect([service.chosen(), service.chosenFailed()]).toEqual([null, true]);

    service.choose('US');
    rulesOf('US').flush(US_CONFIG);
    expect([service.chosen()?.countryCode, service.chosenFailed()]).toEqual(['US', false]);
  });

  it('asks for a country once, and again in another language: its labels come in the one asked in', () => {
    service.configOf('DO').subscribe();
    service.configOf('do').subscribe();
    rulesOf('DO').flush(DOMINICAN_CONFIG);
    const locale = TestBed.inject(LocaleStore);
    const before = locale.language();
    locale.setLanguage(before === 'en' ? 'es' : 'en');
    service.configOf('DO').subscribe();
    rulesOf('DO').flush(DOMINICAN_CONFIG);
    locale.setLanguage(before);
  });
});
