import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideTranslateService } from '@ngx-translate/core';
import type { TaxpayerAnswer, TaxpayerStatus } from '@virtex/shared/types';
import { environment } from '../../../../environments/environment';
import { DOMINICAN_TEST_PACK, provideMutableTestCountryPack } from '../../../core/api/country-pack.service.testing';
import { TaxpayerStateComponent } from './taxpayer-state.component';

const NUMBER = '199000013';
const url = `${environment.apiUrl}/taxpayers/DO/${NUMBER}`;

function answer(status: TaxpayerStatus | null, over: Partial<TaxpayerAnswer> = {}): TaxpayerAnswer {
  return {
    outcome: status ? 'REGISTERED' : 'NOT_LISTED',
    countryCode: 'DO',
    taxId: NUMBER,
    concern: status === 'ACTIVE' || !status ? 'none' : status === 'SUSPENDED' ? 'notice' : 'warning',
    taxpayer: status && { taxId: NUMBER, kind: 'COMPANY', legalName: 'QA-EMPRESA UNO SRL', status, regime: 'NORMAL', regimeKey: null, activity: null, startedOn: null },
    source: { authority: 'DGII', publication: 'Registro', versionId: 3, publishedOn: '2026-12-20' },
    ...over,
  };
}

/** ADR-0034: whose a number is, beside the field it is typed in, and never in the way. */
describe('TaxpayerStateComponent', () => {
  let fixture: ComponentFixture<TaxpayerStateComponent>;
  let http: HttpTestingController;
  let market: ReturnType<typeof provideMutableTestCountryPack>;

  const root = () => fixture.nativeElement as HTMLElement;
  const text = () => root().textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const type = (inputs: Record<string, unknown>) => {
    for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
    fixture.detectChanges();
    tick(400);
    fixture.detectChanges();
  };

  beforeEach(() => {
    market = provideMutableTestCountryPack();
    TestBed.configureTestingModule({
      imports: [TaxpayerStateComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateService({ lang: 'es' }), market.provider],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(TaxpayerStateComponent);
  });
  afterEach(() => http.verify());

  it('asks once the typing settles, whatever it is written with, and offers the registered name', fakeAsync(() => {
    const chosen: string[] = [];
    fixture.componentInstance.nameChosen.subscribe((name) => chosen.push(name));
    fixture.componentRef.setInput('taxId', '199');
    fixture.detectChanges();
    tick(100);
    type({ taxId: '199-00001-3', documentType: 'RNC', country: 'DO', name: 'Mi cliente' });
    http.expectOne(url).flush(answer('ACTIVE'));
    fixture.detectChanges();

    expect(text()).toContain('taxpayer_registry.status.active');
    expect(text()).toContain('QA-EMPRESA UNO SRL');
    expect(text()).not.toContain('taxpayer_registry.card.not_active');
    (root().querySelector('.tx__use') as HTMLButtonElement).click();
    expect(chosen).toEqual(['QA-EMPRESA UNO SRL']);
  }));

  it('offers nothing when the name is already the registered one, whatever its accents and case', fakeAsync(() => {
    type({ taxId: NUMBER, name: 'Qa Émpresa Uno, SRL' });
    http.expectOne(url).flush(answer('ACTIVE'));
    fixture.detectChanges();
    expect(root().querySelector('.tx__use')).toBeNull();
  }));

  it('says a state that matters, and a number that is not listed, in words and not only in colour', fakeAsync(() => {
    type({ taxId: NUMBER });
    http.expectOne(url).flush(answer('DEREGISTERED'));
    fixture.detectChanges();
    expect(text()).toContain('taxpayer_registry.status.deregistered');
    expect(text()).toContain('taxpayer_registry.card.not_active');

    fixture.componentRef.setInput('known', answer(null));
    fixture.detectChanges();
    expect(text()).toContain('taxpayer_registry.card.not_listed');
    fixture.componentRef.setInput('own', true);
    fixture.detectChanges();
    expect(text()).toContain('taxpayer_registry.card.own_not_listed');
  }));

  it('never leaves the answer about another number on screen', fakeAsync(() => {
    type({ taxId: NUMBER });
    http.expectOne(url).flush(answer('ACTIVE'));
    fixture.detectChanges();
    fixture.componentRef.setInput('taxId', '199000021');
    fixture.detectChanges();
    expect(text()).toBe('');
    tick(400);
    http.expectOne(`${environment.apiUrl}/taxpayers/DO/199000021`).error(new ProgressEvent('offline'));
    fixture.detectChanges();
    expect(text()).toBe('');
  }));

  it('asks nobody about another country, a passport or a market without a registry, nor while it is not in force says anything', fakeAsync(() => {
    type({ taxId: NUMBER, country: 'US' });
    type({ taxId: NUMBER, country: 'DO', documentType: 'PASSPORT' });
    market.set({ ...DOMINICAN_TEST_PACK, taxpayerRegistry: null });
    type({ documentType: 'RNC' });
    expect(text()).toBe('');

    fixture.componentRef.setInput('known', answer(null, { outcome: 'UNAVAILABLE', source: null }));
    fixture.detectChanges();
    expect(text()).toBe('');
  }));

  it('does not name a person: it says that their name is not shown', fakeAsync(() => {
    const person = answer('ACTIVE');
    type({ known: { ...person, taxpayer: { ...person.taxpayer, kind: 'INDIVIDUAL', legalName: null } }, name: 'Ana' });
    expect(text()).toContain('taxpayer_registry.card.person');
    expect(root().querySelector('.tx__use')).toBeNull();
  }));
});
