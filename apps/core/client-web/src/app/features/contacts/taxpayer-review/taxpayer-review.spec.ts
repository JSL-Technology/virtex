import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { environment } from '../../../../environments/environment';
import { CounterpartReview } from '../../../core/api/taxpayers.service';
import { API_URL } from '../../../core/tokens/api-url.token';
import { ErrorHandlerService } from '../../../core/services/error-handler.service';
import { TaxpayerReviewPage } from './taxpayer-review.page';

/** ADR-0034: every supplier the authority does not list as active, at once. */
describe('TaxpayerReviewPage', () => {
  const source = { authority: 'DGII', publication: 'Registro', versionId: 3, publishedOn: '2026-12-20' };
  const show = (review: CounterpartReview) => {
    TestBed.configureTestingModule({
      imports: [TaxpayerReviewPage],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: API_URL, useValue: environment.apiUrl },
        provideTranslateService({ lang: 'es' }),
        { provide: ActivatedRoute, useValue: { snapshot: { data: { subject: 'SUPPLIER' } } } },
        { provide: ErrorHandlerService, useValue: { keyFor: () => 'errors.generic' } },
      ],
    });
    const fixture = TestBed.createComponent(TaxpayerReviewPage);
    fixture.detectChanges();
    TestBed.inject(HttpTestingController).expectOne(`${environment.apiUrl}/taxpayers/review/SUPPLIER`).flush(review);
    fixture.detectChanges();
    return { fixture, root: fixture.nativeElement as HTMLElement };
  };

  it('counts them by state, narrows to one, and opens each record', () => {
    const { fixture, root } = show({
      source,
      reviewed: 40,
      counts: { SUSPENDED: 1, NOT_LISTED: 1 },
      records: [
        { subjectId: 'a', name: 'QA-Uno', taxId: '199000013', state: 'SUSPENDED', link: '/contacts/suppliers/a/edit' },
        { subjectId: 'b', name: 'QA-Dos', taxId: '199000021', state: 'NOT_LISTED', link: '/contacts/suppliers/b/edit' },
      ],
    });
    const links = () => [...root.querySelectorAll('tbody a')].map((link) => link.getAttribute('href'));
    expect(links()).toEqual(['/contacts/suppliers/a/edit', '/contacts/suppliers/b/edit']);
    const [suspended] = [...root.querySelectorAll<HTMLButtonElement>('.review__states button')];
    suspended.click();
    fixture.detectChanges();
    expect(suspended.getAttribute('aria-pressed')).toBe('true');
    expect(links()).toEqual(['/contacts/suppliers/a/edit']);
  });

  it('tells «all of them are active» from «there was nothing to compare with»', () => {
    expect(show({ source, reviewed: 40, counts: {}, records: [] }).root.textContent).toContain('taxpayer_registry.review.all_active');
    TestBed.resetTestingModule();
    expect(show({ source: null, reviewed: 0, counts: {}, records: [] }).root.textContent).toContain('taxpayer_registry.review.no_registry');
  });
});
