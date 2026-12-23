import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { environment } from '../../../../environments/environment';
import { provideTestCountryPack, testCountryPack } from '../../../core/api/country-pack.service.testing';
import { TaxpayerChecksComponent } from './taxpayer-checks.component';

/** ADR-0034: the evidence that a number was looked up, for whoever asks for it. */
describe('TaxpayerChecksComponent', () => {
  const create = (registry: Parameters<typeof testCountryPack>[0]['taxpayerRegistry'] = { authority: 'DGII', documentTypes: ['RNC'] }) => {
    TestBed.configureTestingModule({
      imports: [TaxpayerChecksComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateService({ lang: 'es' }), provideTestCountryPack(testCountryPack({ taxpayerRegistry: registry }))],
    });
    const fixture = TestBed.createComponent(TaxpayerChecksComponent);
    fixture.componentRef.setInput('subjectType', 'SALES_DOCUMENT');
    fixture.componentRef.setInput('subjectId', 'doc-1');
    fixture.detectChanges();
    return { fixture, root: fixture.nativeElement as HTMLElement, http: TestBed.inject(HttpTestingController) };
  };

  it('reads nothing until it is opened, and then says when, why and what was answered', () => {
    const { fixture, root, http } = create();
    http.expectNone(() => true);
    const details = root.querySelector('details') as HTMLDetailsElement;
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
    http.expectOne(`${environment.apiUrl}/taxpayers/checks/SALES_DOCUMENT/doc-1`).flush([
      { id: '1', occasion: 'REGISTRY_CHANGED', taxId: '199000013', outcome: 'REGISTERED', status: 'SUSPENDED', previousStatus: 'ACTIVE', checkedAt: '2026-12-20T14:00:00Z' },
      { id: '2', occasion: 'ISSUED', taxId: '199000013', outcome: 'UNAVAILABLE', status: null, previousStatus: null, checkedAt: '2026-12-01T14:00:00Z' },
    ]);
    fixture.detectChanges();
    const lines = [...root.querySelectorAll('li')].map((line) => line.textContent ?? '');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('taxpayer_registry.check.registry_changed');
    expect(lines[0]).toContain('taxpayer_registry.status.suspended');
    expect(lines[0]).toContain('taxpayer_registry.check.before');
    // Nobody could be asked that day: it says so rather than passing for an answer.
    expect(lines[1]).toContain('taxpayer_registry.check.unavailable');
  });

  it('is not offered where the market publishes no registry', () => {
    expect(create(null).root.querySelector('details')).toBeNull();
  });
});
