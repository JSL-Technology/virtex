import { TestBed } from '@angular/core/testing';
import { TranslateService, TranslateStore, provideTranslateService } from '@ngx-translate/core';
import { VirtexTranslateStore } from '@virtex/shared/ui-i18n';

/** V-14: the server chose the singular and the browser did not, so one notice read two ways. */
describe('a message with a singular of its own', () => {
  let translate: TranslateService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideTranslateService(), VirtexTranslateStore, { provide: TranslateStore, useExisting: VirtexTranslateStore }],
    });
    translate = TestBed.inject(TranslateService);
    translate.setTranslation('es', {
      'bills.due': 'Vencen {{count}} facturas de {{name}}',
      'bills.due_one': 'Vence una factura de {{name}}',
      'search.found_one': 'Un resultado',
      'search.found_other': '{{count}} resultados',
    });
    translate.use('es');
  });

  it('is chosen by `count`, whoever asks', () => {
    expect(translate.instant('bills.due', { count: 1, name: 'QA-' })).toBe('Vence una factura de QA-');
    expect(translate.instant('bills.due', { count: 3, name: 'QA-' })).toBe('Vencen 3 facturas de QA-');
    expect(translate.instant('search.found', { count: 1 })).toBe('Un resultado');
    expect(translate.instant('search.found', { count: 0 })).toBe('0 resultados');
  });

  it('counts as defined', () => {
    expect(TestBed.inject(VirtexTranslateStore).hasKey('es', 'search.found')).toBe(true);
    expect(TestBed.inject(VirtexTranslateStore).hasKey('es', 'search')).toBe(false);
  });
});
