import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { LocaleStore, readerLanguageInterceptor } from '@virtex/shared/ui-i18n';

/** The server answers in the language on the screen, not in the one the browser was installed in. */
describe('readerLanguageInterceptor', () => {
  it('asks for the language on the screen, and for the new one as soon as it changes', () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(withInterceptors([readerLanguageInterceptor])), provideHttpClientTesting()],
    });
    const http = TestBed.inject(HttpTestingController);
    for (const language of ['pt', 'es'] as const) {
      TestBed.inject(LocaleStore).setLanguage(language);
      TestBed.inject(HttpClient).get('/api/v1/countries/DO').subscribe();
      expect(http.expectOne('/api/v1/countries/DO').request.headers.get('Accept-Language')).toBe(language);
    }
  });
});
