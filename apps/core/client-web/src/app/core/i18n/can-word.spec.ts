import { TestBed } from '@angular/core/testing';
import { TranslateService, TranslateStore, provideMissingTranslationHandler, provideTranslateService } from '@ngx-translate/core';
import { VirtexMissingTranslationHandler, VirtexTranslateStore } from '@virtex/shared/ui-i18n';

/**
 * «Can this key be worded?» has to be able to answer no. `instant` words a missing key as well — with
 * markers, or with its last segment in English — so asking whether it gave back something else is
 * always yes: the till took every refusal for one it had words for and showed the English remains.
 */
describe('VirtexTranslateStore.canWord', () => {
  let store: VirtexTranslateStore;
  let translate: TranslateService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideTranslateService({ missingTranslationHandler: provideMissingTranslationHandler(VirtexMissingTranslationHandler) }),
        VirtexTranslateStore,
        { provide: TranslateStore, useExisting: VirtexTranslateStore },
      ],
    });
    store = TestBed.inject(VirtexTranslateStore);
    translate = TestBed.inject(TranslateService);
    translate.setTranslation('es', { 'pos.sale_error': 'No pudimos completar la venta.' });
    translate.setTranslation('en', { 'errors.network': 'There is no connection.' });
    translate.setFallbackLang('es');
    translate.use('en');
  });

  it('is true for a key of the language on screen or of the one that stands in for it', () => {
    expect(store.canWord(translate, 'errors.network')).toBe(true);
    expect(store.canWord(translate, 'pos.sale_error')).toBe(true);
    // As the API spells it, which is how it will be looked up.
    expect(store.canWord(translate, 'errors.NETWORK')).toBe(true);
  });

  it('is false for a key neither holds, although `instant` gives it words', () => {
    expect(translate.instant('einvoicing.not_in_this_catalogue')).not.toBe('einvoicing.not_in_this_catalogue');
    expect(store.canWord(translate, 'einvoicing.not_in_this_catalogue')).toBe(false);
  });
});
