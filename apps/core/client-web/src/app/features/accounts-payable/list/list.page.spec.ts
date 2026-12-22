import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { environment } from '../../../../environments/environment';
import { VendorBillsListPage } from './list.page';

describe('VendorBillsListPage', () => {
  let fixture: ComponentFixture<VendorBillsListPage>;
  let httpMock: HttpTestingController;

  const bill = (over: Record<string, unknown>) => ({
    id: 'b',
    vendor: { id: 's1', name: 'Plomero' },
    date: '2026-12-01',
    dueDate: '2026-12-31',
    status: 'OPEN',
    total: 100,
    balance: 100,
    currencyCode: 'DOP',
    supplierFiscalNumber: null,
    selfIssuedDocumentType: null,
    selfIssuedStanding: null,
    ...over,
  });

  const show = (bills: unknown[]) => {
    httpMock.match((request) => request.url.startsWith(`${environment.apiUrl}/accounts-payable`)).forEach((request) => request.flush(bills));
    fixture.detectChanges();
  };
  const rows = () => [...(fixture.nativeElement as HTMLElement).querySelectorAll('tbody tr')].map((row) => row.textContent ?? '');

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [VendorBillsListPage],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    }).compileComponents();
    fixture = TestBed.createComponent(VendorBillsListPage);
    httpMock = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
  });

  // QA-01: a purchase the company documents itself read «without a fiscal number», as if it were the supplier's debt.
  it('says a bill waits for the company\'s own document, not for the supplier\'s number', () => {
    show([bill({ id: 'own', status: 'DRAFT', selfIssuedDocumentType: 'E41' }), bill({ id: 'theirs' })]);
    expect(rows()[0]).toContain('accounts_payable.list.self_issued_unnumbered');
    expect(rows()[0]).not.toContain('accounts_payable.list.no_fiscal_number');
    expect(rows()[1]).toContain('accounts_payable.list.no_fiscal_number');
  });

  it('marks the document its authority has not taken, and leaves an accepted one alone', () => {
    show([
      bill({ id: 'rejected', selfIssuedDocumentType: 'E41', supplierFiscalNumber: 'E410000000001', selfIssuedStanding: { status: 'REJECTED' } }),
      bill({ id: 'accepted', selfIssuedDocumentType: 'E41', supplierFiscalNumber: 'E410000000002', selfIssuedStanding: { status: 'ACCEPTED' } }),
    ]);
    expect(rows()[0]).toContain('invoices.detail.regime.status.rejected');
    expect(rows()[1]).not.toContain('invoices.detail.regime.status');
  });
});
