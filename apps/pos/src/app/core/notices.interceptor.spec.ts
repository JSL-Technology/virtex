import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import { NOTICES_HEADER, serializeRequestNotices } from '@virtex/shared/types';
import { FormatService, VirtexTranslateStore } from '@virtex/shared/ui-i18n';
import catalogue from '../../assets/i18n/es.json';
import { noticesInterceptor } from './notices.interceptor';
import { ToastService } from './toast.service';

/** What the server says about a sale it took all the same reaches whoever rang it. */
describe('noticesInterceptor', () => {
  it('shows each notice this till can word, with its values as they are read, and no other', () => {
    const toast = { warning: jest.fn() };
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([noticesInterceptor])),
        provideHttpClientTesting(),
        { provide: ToastService, useValue: toast },
        { provide: FormatService, useValue: { localizeParams: (params: Record<string, unknown>) => ({ ...params, date: 'el martes' }) } },
        { provide: TranslateService, useValue: {} },
        { provide: VirtexTranslateStore, useValue: { canWord: (_: unknown, key: string) => key in catalogue } },
      ],
    });
    TestBed.inject(HttpClient).post('/pos/sales', {}).subscribe();
    TestBed.inject(HttpTestingController).expectOne('/pos/sales').flush({}, {
      headers: {
        [NOTICES_HEADER]: serializeRequestNotices([
          { code: 'taxpayer_suspended', messageKey: 'taxpayer_registry.notice.suspended', messageParams: { taxId: '199000005', date: '2026-12-22' }, message: 'x' },
          { code: 'x', messageKey: 'ledger.something_of_the_back_office', messageParams: {}, message: 'x' },
        ]),
      },
    });
    expect(toast.warning.mock.calls).toEqual([['taxpayer_registry.notice.suspended', { taxId: '199000005', date: 'el martes' }]]);
  });
});
