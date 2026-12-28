import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, convertToParamMap, type ParamMap, provideRouter } from '@angular/router';
import { ReplaySubject } from 'rxjs';
import { environment } from '../../../../environments/environment';
import { provideTestCountryPack } from '../../../core/api/country-pack.service.testing';
import type { VendorBill } from '../../../core/services/accounts-payable';
import { DialogService } from '../../../core/services/dialog.service';
import { NotificationService } from '../../../core/services/notification';
import { notificationMock } from '../../../../testing/service-mocks';
import { offerOf } from '../../../../testing/document-actions';
import { ConsequencesService } from '../../../core/consequences/consequences.service';
import { VendorBillDetailPage } from './detail.page';

describe('VendorBillDetailPage', () => {
  let fixture: ComponentFixture<VendorBillDetailPage>;
  let httpMock: HttpTestingController;
  let address: ReplaySubject<ParamMap>;
  const dialog = { prompt: jest.fn(), confirm: jest.fn() };
  const notifications = notificationMock();
  const AP = `${environment.apiUrl}/accounts-payable`;

  const show = (over: Partial<VendorBill> = {}) => {
    const bill: VendorBill = {
      id: 'b1',
      vendorId: 's1',
      vendor: { id: 's1', name: 'Plomero' },
      date: '2026-12-01',
      dueDate: '2026-12-31',
      status: 'OPEN',
      currencyCode: 'DOP',
      exchangeRate: 1,
      goodsAmount: 100,
      servicesAmount: 0,
      taxAmount: 18,
      taxWithheld: 0,
      incomeTaxWithheld: 0,
      taxToCost: 0,
      taxProportional: 0,
      exciseAmount: 0,
      otherTaxes: 0,
      serviceCharge: 0,
      total: 118,
      totalInBaseCurrency: 118,
      balance: 118,
      supplierFiscalNumber: null,
      selfIssuedDocumentType: null,
      lines: [{ id: 'l1', product: 'Cable', quantity: 1.234567, unitPrice: 0.001234, total: 0, taxRate: 0.18 }],
      ...over,
    };
    httpMock.expectOne(`${AP}/b1`).flush(bill);
    httpMock.match(() => true).forEach((request) => {
      if (!request.cancelled) request.flush(request.request.url.endsWith('/fiscal-document') ? { document: null } : request.request.url.includes('debit-notes') ? { items: [] } : []);
    });
    fixture.detectChanges();
  };
  /** The actions of the bill's own bar, by whether they are there for it. */
  const offered = (id: string) => !offerOf((fixture.componentInstance as unknown as { actions: () => Parameters<typeof offerOf>[0] }).actions()).absent.includes(id);
  const settle = async () => {
    for (let turn = 0; turn < 4; turn++) await Promise.resolve();
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    address = new ReplaySubject<ParamMap>(1);
    await TestBed.configureTestingModule({
      imports: [VendorBillDetailPage],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideTestCountryPack(),
        { provide: ActivatedRoute, useValue: { paramMap: address, snapshot: { paramMap: convertToParamMap({ id: 'b1' }) } } },
        { provide: DialogService, useValue: dialog },
        { provide: NotificationService, useValue: notifications },
      ],
    }).compileComponents();
    address.next(convertToParamMap({ id: 'b1' }));
    fixture = TestBed.createComponent(VendorBillDetailPage);
    httpMock = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
  });

  // V-14: a bill posted at once, for want of any approval policy, answered «se envió a aprobación».
  it.each([
    ['OPEN', 'showSuccess', 'accounts_payable.detail.submitted.open'],
    ['PENDING_APPROVAL', 'showSuccess', 'accounts_payable.detail.submitted.pending_approval'],
    ['ON_HOLD', 'showWarning', 'accounts_payable.detail.submitted.on_hold'],
  ] as const)('says what became of a submitted bill: %s', async (status, tone, key) => {
    show({ status: 'DRAFT' });
    jest.spyOn(TestBed.inject(ConsequencesService), 'ask').mockResolvedValue({} as never);
    void fixture.componentInstance.submitForApproval();
    await settle();
    httpMock.expectOne(`${AP}/b1/submit-for-approval`).flush({ id: 'b1', status });
    expect(notifications[tone]).toHaveBeenCalledWith(key);
  });

  it('reads the bill once however many times it was read before, and another after one that failed', () => {
    show();
    fixture.componentInstance['billRead'].load();
    fixture.componentInstance['billRead'].load();
    address.next(convertToParamMap({ id: 'b2' }));
    TestBed.tick();
    const second = httpMock.match(`${AP}/b2`);
    expect(second.length).toBe(1);
    second[0].flush({}, { status: 500, statusText: 'Server Error' });
    expect(fixture.componentInstance['billRead'].error()).toBe('accounts_payable.detail.supplier_bill_could_not_loaded');
    address.next(convertToParamMap({ id: 'b3' }));
    TestBed.tick();
    expect(httpMock.match(`${AP}/b3`).length).toBe(1);
  });

  it('waits for a supplier\'s number only on a bill the supplier documents', () => {
    show();
    expect(offered('record-supplier-document')).toBe(true);
    expect(fixture.nativeElement.querySelector('app-self-issued-document')).toBeNull();
    fixture.componentInstance['billRead'].update((shown) => ({ ...shown, bill: { ...shown.bill, selfIssuedDocumentType: 'E41' } }));
    fixture.detectChanges();
    expect(offered('record-supplier-document')).toBe(false);
    expect(fixture.nativeElement.querySelector('app-self-issued-document')).not.toBeNull();
  });

  it('shows each line\'s rate, and its quantity and price with the decimals they were recorded with', () => {
    show();
    const cells = [...(fixture.nativeElement as HTMLElement).querySelectorAll('tbody tr:first-child td')].map((cell) => cell.textContent?.trim() ?? '');
    expect(cells.some((cell) => /1[.,]234567/.test(cell))).toBe(true);
    expect(cells.some((cell) => /0[.,]001234/.test(cell))).toBe(true);
    expect(cells.some((cell) => /^18\s?%$/.test(cell))).toBe(true);
  });

  // QA-01: an E41 typed as the supplier's was taken without question, with nothing behind it.
  it.each([
    ['E410000000007', 'accounts_payable.self_issued_document_typed'],
    ['B1100000007', 'accounts_payable.self_issued_document_on_paper'],
  ])('asks where a number of the company\'s own document came from, and records it only once confirmed: %s', async (document, messageKey) => {
    show();
    dialog.prompt.mockResolvedValue(` ${document} `);
    dialog.confirm.mockResolvedValue(true);
    void fixture.componentInstance.recordSupplierDocument();
    await settle();
    const first = httpMock.expectOne(`${AP}/b1/supplier-fiscal-number`);
    expect(first.request.body).toEqual({ supplierFiscalNumber: document });
    first.flush({ messageKey }, { status: 400, statusText: 'Bad Request' });
    await settle();
    expect(dialog.confirm).toHaveBeenCalledWith(expect.objectContaining({ messageParams: { document } }));
    const second = httpMock.expectOne(`${AP}/b1/supplier-fiscal-number`);
    expect(second.request.body).toEqual({ supplierFiscalNumber: document, issuedElsewhere: true });
    expect(notifications.showHttpError).not.toHaveBeenCalled();
  });

  it('says why any other number was refused, and asks nothing else', async () => {
    show();
    dialog.prompt.mockResolvedValue('X');
    void fixture.componentInstance.recordSupplierDocument();
    await settle();
    httpMock.expectOne(`${AP}/b1/supplier-fiscal-number`).flush({ messageKey: 'accounts_payable.other' }, { status: 400, statusText: 'Bad Request' });
    await settle();
    expect(dialog.confirm).not.toHaveBeenCalled();
    expect(notifications.showHttpError).toHaveBeenCalledTimes(1);
  });
});
