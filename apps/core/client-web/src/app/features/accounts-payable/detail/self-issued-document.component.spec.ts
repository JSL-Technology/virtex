import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { environment } from '../../../../environments/environment';
import { provideTestCountryPack } from '../../../core/api/country-pack.service.testing';
import type { SelfIssuedDocument, SelfIssuedRejection, VendorBill } from '../../../core/services/accounts-payable';
import { AuthService } from '../../../core/services/auth';
import { DialogService } from '../../../core/services/dialog.service';
import { SelfIssuedDocumentComponent } from './self-issued-document.component';
import { of } from 'rxjs';

describe('SelfIssuedDocumentComponent', () => {
  let fixture: ComponentFixture<SelfIssuedDocumentComponent>;
  let httpMock: HttpTestingController;
  let permitted: boolean;
  const prompt = jest.fn<Promise<string | null>, unknown[]>();
  const url = `${environment.apiUrl}/accounts-payable/b1/fiscal-document`;

  const documentOf = (over: Partial<SelfIssuedDocument> = {}): SelfIssuedDocument => ({
    documentType: 'E41',
    fiscalNumber: 'E410000000007',
    status: 'ACCEPTED',
    trackingId: 'track-1',
    securityCode: 'aB3dEf',
    verificationUrl: 'https://verify.example/e41',
    messages: [],
    authorityMessages: [],
    notice: null,
    cause: null,
    numberReusable: false,
    attempts: 1,
    nextAttemptAt: null,
    reviewRequiredAt: null,
    sentAt: null,
    respondedAt: null,
    replaces: null,
    rejections: [],
    ...over,
  });

  const rejection = (over: Partial<SelfIssuedRejection> = {}): SelfIssuedRejection => ({
    fiscalNumber: 'E410000000007',
    cause: 'REJECTED',
    messages: ['La firma no es valida'],
    authorityMessages: [],
    refusal: null,
    rejectedAt: '2026-12-01T10:00:00Z',
    resolution: null,
    resolvedFiscalNumber: null,
    ...over,
  });

  const show = (bill: Partial<VendorBill> = {}) => {
    fixture.componentRef.setInput('bill', { id: 'b1', selfIssuedDocumentType: 'E41', supplierFiscalNumber: 'E410000000007', ...bill } as VendorBill);
    fixture.detectChanges();
  };
  const answer = (document: SelfIssuedDocument | null) => {
    httpMock.expectOne(url).flush({ document });
    fixture.detectChanges();
  };
  /** The clock is a double here: the answer to the window arrives in microtasks. */
  const settled = async () => {
    for (let turn = 0; turn < 5; turn++) await Promise.resolve();
  };
  const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';
  const reissueButton = () => (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.self-issued__cause button');

  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
    permitted = true;
    prompt.mockReset();
    TestBed.configureTestingModule({
      imports: [SelfIssuedDocumentComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideTestCountryPack(),
        { provide: DialogService, useValue: { prompt } },
        { provide: AuthService, useValue: { isAuthenticated$: of(true), getPermissions$: () => of([]), hasPermissions: () => permitted } },
      ],
    });
    fixture = TestBed.createComponent(SelfIssuedDocumentComponent);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    fixture.destroy();
    httpMock.verify();
    jest.useRealTimers();
  });

  it('says a draft\'s document is numbered and sent when it is posted, and asks nothing', () => {
    show({ supplierFiscalNumber: null as never });
    expect(text()).toContain('accounts_payable.detail.self_issued_not_yet');
  });

  it('shows the number, the status and where to verify it, and stops looking once it is settled', () => {
    show();
    answer(documentOf());
    expect(text()).toContain('E410000000007');
    expect(text()).toContain('invoices.detail.regime.status.accepted');
    expect(text()).toContain('aB3dEf');
    expect(fixture.nativeElement.querySelector('a')?.getAttribute('href')).toBe('https://verify.example/e41');
    expect(reissueButton()).toBeNull();
    jest.advanceTimersByTime(120_000);
    httpMock.expectNone(url);
  });

  it('names the paper document it replaces after a contingency (R-03)', () => {
    show({ supplierFiscalNumber: 'B1100000003' });
    answer(documentOf({ replaces: 'B1100000003' }));
    expect(text()).toContain('accounts_payable.detail.self_issued_replaces');
  });

  it('looks again while the authority has not answered, less and less often, and gives up', () => {
    show();
    answer(documentOf({ status: 'SENT' }));
    jest.advanceTimersByTime(1_999);
    httpMock.expectNone(url);
    jest.advanceTimersByTime(1);
    answer(documentOf({ status: 'SENT' }));
    for (const wait of [4_000, 8_000, 15_000, 30_000]) {
      jest.advanceTimersByTime(wait);
      answer(documentOf({ status: 'SENT' }));
    }
    jest.advanceTimersByTime(600_000);
    httpMock.expectNone(url);
  });

  it('stops looking when the page is left', () => {
    show();
    answer(documentOf({ status: 'SENT' }));
    fixture.destroy();
    jest.advanceTimersByTime(120_000);
    httpMock.expectNone(url);
  });

  it('reissues a rejected one with its reason, and asks for the bill again', async () => {
    const said = [{ text: 'La firma no es valida', code: '1', language: 'es', messageKey: null, params: {} }];
    const reissued = jest.fn();
    fixture.componentInstance.reissued.subscribe(reissued);
    show();
    answer(documentOf({ status: 'REJECTED', cause: 'REJECTED', messages: ['La firma no es valida'], authorityMessages: said, rejections: [rejection({ authorityMessages: said })] }));
    expect(text()).toContain('La firma no es valida');
    expect(text()).toContain('accounts_payable.detail.self_issued_rejected_hint');

    prompt.mockResolvedValue('  Se corrigió la cédula ');
    reissueButton()?.click();
    await settled();
    expect(prompt).toHaveBeenCalledWith(expect.objectContaining({ title: 'consequences.reissue_self_issued_document.title' }));
    const request = httpMock.expectOne(`${url}/reissue`);
    expect(request.request.body).toEqual({ reason: 'Se corrigió la cédula' });
    expect(request.request.headers.get('Idempotency-Key')).toBeTruthy();
    request.flush({ document: documentOf({ fiscalNumber: 'E410000000008', status: 'PENDING' }) });
    expect(reissued).toHaveBeenCalledTimes(1);
  });

  it('sends nothing when the reason is not given, and offers nothing without the permission', async () => {
    show();
    answer(documentOf({ status: 'REJECTED', cause: 'REJECTED' }));
    prompt.mockResolvedValue(null);
    reissueButton()?.click();
    await settled();
    httpMock.expectNone(`${url}/reissue`);

    permitted = false;
    show({ status: 'OPEN' });
    answer(documentOf({ status: 'REJECTED', cause: 'REJECTED' }));
    expect(reissueButton()).toBeNull();
  });

  it('names what its own rules refused of one that was never sent', () => {
    show();
    answer(
      documentOf({
        status: 'ERROR',
        cause: 'NEVER_DELIVERED',
        rejections: [
          rejection({ cause: 'NEVER_DELIVERED', messages: [], refusal: { at: '2026-12-01T10:00:00Z', issues: [{ field: 'RNCComprador', messageKey: 'einvoicing.issue.buyer', params: {} }] } }),
        ],
      }),
    );
    expect(text()).toContain('RNCComprador');
    expect(text()).toContain('einvoicing.issue.buyer');
    expect(text()).toContain('invoices.detail.unreceived.title');
  });

  it('says it could not be read, and reads it again when asked', () => {
    show();
    httpMock.expectOne(url).flush({}, { status: 503, statusText: 'Unavailable' });
    fixture.detectChanges();
    expect(text()).toContain('accounts_payable.detail.self_issued_load_failed');
    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('vx-error-state button')?.click();
    answer(documentOf());
    expect(text()).toContain('E410000000007');
  });
});
