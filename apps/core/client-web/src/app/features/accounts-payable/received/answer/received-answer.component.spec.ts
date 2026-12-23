import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { of } from 'rxjs';
import { environment } from '../../../../../environments/environment';
import { provideTestCountryPack } from '../../../../core/api/country-pack.service.testing';
import { AuthService } from '../../../../core/services/auth';
import { NotificationService } from '../../../../core/services/notification';
import { ReceivedDocumentAnswer, ReceivedPurchaseDocument } from '../../../../core/services/accounts-payable';
import { ReceivedAnswerComponent } from './received-answer.component';

/** Answering a supplier's document from its row (QA-16): no screen offered what the product could do. */
describe('ReceivedAnswerComponent', () => {
  let fixture: ComponentFixture<ReceivedAnswerComponent>;
  let http: HttpTestingController;
  const URL = `${environment.apiUrl}/accounts-payable/received-documents/r1/answer`;
  const notifications = { showSuccess: jest.fn(), showHttpError: jest.fn() };
  const answered = jest.fn();

  const document: ReceivedPurchaseDocument = {
    id: 'r1', countryCode: 'DO', issuerTaxId: '131190316', issuerName: 'Ferretería Pérez', documentNumber: 'E310000000123', documentType: '31',
    issueDate: '2026-09-05', total: '1180.00', receivedAt: '2026-09-05T14:00:00Z', supplier: null, billId: null, takesAnswer: true, answer: null,
  };
  const answer = (overrides: Partial<ReceivedDocumentAnswer> = {}): ReceivedDocumentAnswer => ({
    receivedId: 'r1', verdict: 'ACCEPTED', reason: null, answeredAt: '2026-09-06T14:00:00Z',
    authority: { status: 'ACCEPTED', messages: [], notice: null }, supplier: { status: 'DELIVERED', error: null }, resendable: false,
    ...overrides,
  });

  const show = (row: Partial<ReceivedPurchaseDocument> = {}) => {
    fixture = TestBed.createComponent(ReceivedAnswerComponent);
    fixture.componentRef.setInput('row', { ...document, ...row });
    fixture.componentInstance.answered.subscribe(answered);
    fixture.detectChanges();
  };
  const element = () => fixture.nativeElement as HTMLElement;
  const button = (key: string, root: ParentNode = element()) =>
    [...root.querySelectorAll<HTMLButtonElement>('button')].find((one) => one.textContent?.trim() === `accounts_payable.received.answer.${key}`);
  const dialog = () => globalThis.document.querySelector<HTMLElement>('[role="dialog"]');

  beforeEach(async () => {
    jest.clearAllMocks();
    await TestBed.configureTestingModule({
      imports: [ReceivedAnswerComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideTestCountryPack(),
        { provide: AuthService, useValue: { isAuthenticated$: of(true), getPermissions$: () => of([]), hasPermissions: () => true } },
        { provide: NotificationService, useValue: notifications },
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    fixture.destroy();
  });

  it('accepts it after saying who receives the answer', () => {
    show();
    button('accept')?.click();
    fixture.detectChanges();
    expect(dialog()?.textContent).toContain('accounts_payable.received.answer.confirm_accept');
    http.expectNone(URL);

    button('send_accept', dialog() as HTMLElement)?.click();
    const request = http.expectOne(URL);
    expect(request.request.body).toEqual({ verdict: 'ACCEPTED' });
    request.flush(answer());
    fixture.detectChanges();

    expect(answered).toHaveBeenCalledWith(answer());
    expect(dialog()).toBeNull();
  });

  it('asks for the reason of a rejection before sending anything, on the field itself', () => {
    show();
    button('reject')?.click();
    fixture.detectChanges();
    button('send_reject', dialog() as HTMLElement)?.click();
    fixture.detectChanges();
    http.expectNone(URL);
    const field = dialog()?.querySelector('textarea') as HTMLTextAreaElement;
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(dialog()?.querySelector('[role="alert"]')?.id).toBe(field.getAttribute('aria-describedby'));

    field.value = '  Mercancía no recibida ';
    field.dispatchEvent(new Event('input'));
    button('send_reject', dialog() as HTMLElement)?.click();
    const request = http.expectOne(URL);
    expect(request.request.body).toEqual({ verdict: 'REJECTED', reason: 'Mercancía no recibida' });
    request.flush(answer({ verdict: 'REJECTED', reason: 'Mercancía no recibida' }));
  });

  it('keeps the dialog, with what was written, when it could not be sent', () => {
    show();
    button('reject')?.click();
    fixture.detectChanges();
    const field = dialog()?.querySelector('textarea') as HTMLTextAreaElement;
    field.value = 'Precio distinto';
    field.dispatchEvent(new Event('input'));
    button('send_reject', dialog() as HTMLElement)?.click();
    http.expectOne(URL).flush({ messageKey: 'einvoicing.received.recorded_as_purchase' }, { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();
    expect(notifications.showHttpError).toHaveBeenCalledWith(expect.anything(), 'accounts_payable.received.answer.failed');
    expect(dialog()?.querySelector('textarea')?.value).toBe('Precio distinto');
    expect(answered).not.toHaveBeenCalled();
  });

  it('offers no rejection of what is recorded as a purchase, and nothing where the market takes no answer', () => {
    show({ billId: 'b1' });
    expect(button('accept')).toBeDefined();
    expect(button('reject')).toBeUndefined();
    show({ takesAnswer: false });
    expect(element().querySelectorAll('button')).toHaveLength(0);
  });

  it('shows where the answer stands with each, and sends it again', () => {
    show({
      answer: answer({
        verdict: 'REJECTED', reason: 'Precio distinto', resendable: true,
        authority: { status: 'CONTINGENCY', messages: [], notice: { messageKey: 'einvoicing.transport.authority_unreachable', params: {} } },
        supplier: { status: 'FAILED', error: 'einvoicing.delivery.unreachable (timeout)' },
      }),
    });
    const text = element().textContent ?? '';
    expect(text).toContain('accounts_payable.received.answer.rejected');
    expect(text).toContain('accounts_payable.received.answer.supplier_status.failed');
    // The product's own words, never the raw detail of the exchange.
    expect(text).toContain('einvoicing.delivery.unreachable');
    expect(text).not.toContain('timeout');
    expect(text).toContain('accounts_payable.received.answer.authority_status.contingency');
    expect(text).toContain('einvoicing.transport.authority_unreachable');

    button('resend')?.click();
    http.expectOne(`${URL}/resend`).flush(answer());
    expect(answered).toHaveBeenCalledWith(answer());
  });
});
