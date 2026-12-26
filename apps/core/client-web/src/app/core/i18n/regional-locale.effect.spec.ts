import { TestBed } from '@angular/core/testing';
import { TranslateLoader, TranslateService, TranslationObject, provideTranslateService } from '@ngx-translate/core';
import { LocaleContextContract } from '@virtex/shared/types';
import { Subject, take } from 'rxjs';
import { LocaleStore, RegionalLocaleEffect } from '@virtex/shared/ui-i18n';

/**
 * QA-28: the console listed the whole sign-in page as missing translations. The table was emptied
 * and filled again when the tenant's country was settled, and what was drawn in between had none.
 */
describe('RegionalLocaleEffect', () => {
  /** Each load the application asked for, answered when the test says so. */
  const loads: { language: string; answer: Subject<TranslationObject> }[] = [];
  let translate: TranslateService;
  let store: LocaleStore;

  const tenant = (countryCode: string | null) => {
    store.setTenantContext(countryCode ? ({ countryCode } as LocaleContextContract) : null);
    TestBed.tick();
  };
  const answer = (at: number, words: TranslationObject) => {
    loads[at].answer.next(words);
    loads[at].answer.complete();
    TestBed.tick();
  };

  beforeEach(() => {
    loads.length = 0;
    const loader: TranslateLoader = {
      getTranslation: (language: string) => {
        const answered = new Subject<TranslationObject>();
        loads.push({ language, answer: answered });
        return answered.pipe(take(1));
      },
    };
    TestBed.configureTestingModule({ providers: [provideTranslateService({ loader: { provide: TranslateLoader, useValue: loader } })] });
    translate = TestBed.inject(TranslateService);
    store = TestBed.inject(LocaleStore);
    store.setLanguage('es');
    translate.use('es');
    answer(0, { tax_id: 'Identificación fiscal' });
    TestBed.inject(RegionalLocaleEffect);
    TestBed.tick();
    answer(1, { tax_id: 'Identificación fiscal' });
  });

  it('keeps every word on screen while the country’s are on their way', () => {
    tenant('DO');
    expect(loads).toHaveLength(3);
    expect(translate.instant('tax_id')).toBe('Identificación fiscal');
    answer(2, { tax_id: 'RNC' });
    expect(translate.instant('tax_id')).toBe('RNC');
  });

  it('asks again only when the wording changes, and lets the last country win', () => {
    tenant('DO');
    tenant('DO');
    expect(loads).toHaveLength(3);
    tenant('MX');
    expect(loads).toHaveLength(4);
    answer(3, { tax_id: 'RFC' });
    loads[2].answer.next({ tax_id: 'RNC' });
    expect(translate.instant('tax_id')).toBe('RFC');
  });

  it('keeps the table it had when the new one cannot be read, and tries again later', () => {
    const warned = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    tenant('DO');
    loads[2].answer.error(new Error('offline'));
    expect(translate.instant('tax_id')).toBe('Identificación fiscal');
    expect(warned).toHaveBeenCalledTimes(1);
    tenant('MX');
    answer(3, { tax_id: 'RFC' });
    expect(translate.instant('tax_id')).toBe('RFC');
    warned.mockRestore();
  });
});
