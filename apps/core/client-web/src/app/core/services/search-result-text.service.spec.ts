import { TestBed } from '@angular/core/testing';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { FormatService } from '@virtex/shared/ui-i18n';
import { IdentityDocumentsService } from '../api/identity-documents.service';
import type { SearchResult } from './search.service';
import { SearchResultTextService } from './search-result-text.service';

describe('SearchResultTextService', () => {
  let text: SearchResultTextService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideTranslateService(),
        { provide: FormatService, useValue: {} },
        { provide: IdentityDocumentsService, useValue: { list: () => of([{ code: 'DO_RNC', labelVerbatim: 'RNC', labelKey: 'x' }]) } },
      ],
    });
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('es', { customer: '{{documentLabel}}: {{taxId}}' });
    translate.use('es');
    text = TestBed.inject(SearchResultTextService);
    text.prepare();
  });

  const customer = (taxId: string | null) =>
    ({ id: '1', title: 'Panadería Sol', descriptionKey: 'customer', descriptionParams: { taxId }, documentTypeCode: 'DO_RNC' }) as unknown as SearchResult;

  it('un cliente se describe con el nombre de su documento', () => {
    expect(text.describe(customer('131000001'))).toBe('RNC: 131000001');
  });

  it('lo que falta no se escribe: decía «RNC: null»', () => {
    expect(text.describe(customer(null))).toBe('');
  });
});
