import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { consentGiven } from '@virtex/shared/ui-consent';
import { CreateInvoiceDto, InvoicesService } from './invoices';

/**
 * The server issues an invoice on creation unless it is told not to. No screen may leave that to
 * chance: creating saves a draft, and issuing is a request of its own that somebody agreed to.
 */
describe('InvoicesService', () => {
  let service: InvoicesService;
  let http: HttpTestingController;
  const draft = { customerId: 'c1', issueDate: '2026-10-10', dueDate: '2026-10-10', lineItems: [] } as unknown as CreateInvoiceDto;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(InvoicesService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('creates always as a draft, and says so', () => {
    service.createInvoice(draft, 'form-1').subscribe();
    const request = http.expectOne((r) => r.method === 'POST' && r.url.endsWith('/invoices'));
    expect(request.request.body).toEqual({ ...draft, issue: false });
    request.flush({ id: 'i1' });
  });

  it('issues in a request of its own, once, however many times it is pressed', () => {
    service.issue('i1', consentGiven('issue_invoice')).subscribe();
    service.issue('i1', consentGiven('issue_invoice')).subscribe();
    const pressed = http.match((r) => r.url.endsWith('/invoices/i1/issue'));
    expect(new Set(pressed.map((r) => r.request.headers.get('Idempotency-Key'))).size).toBe(1);
    pressed.forEach((r) => r.flush({ id: 'i1' }));
  });
});
