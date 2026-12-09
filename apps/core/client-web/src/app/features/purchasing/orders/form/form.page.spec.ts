import { provideTestBranches } from '../../../../core/tenancy/branches.service.testing';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { DOCUMENT_CHANGED_CODE, DocumentLifecycle } from '@virtex/shared/types';
import { PurchaseOrderFormPage } from './form.page';
import { NotificationService } from '../../../../core/services/notification';
import { DialogService } from '../../../../core/services/dialog.service';
import { environment } from '../../../../../environments/environment';
import { apiErrorBody } from '../../../../../testing/api-errors';

/**
 * QA-003: an order awaiting approval was editable here, and the approval was taken on whatever it
 * said at the click. The form now reads what may be edited from the lifecycle the server declares,
 * and takes a decision on the version it shows.
 */
describe('PurchaseOrderFormPage (QA-003)', () => {
  const API = environment.apiUrl;
  let http: HttpTestingController;
  const notifications = {
    showSuccess: jest.fn(),
    showWarning: jest.fn(),
    showError: jest.fn(),
    showHttpError: jest.fn(),
    // The server's sentence for an error, as the real service resolves it from the error's key.
    httpErrorMessage: jest.fn((error: { error?: { messageKey?: string } }, fallback: string) => error?.error?.messageKey ?? fallback),
  };
  const dialog = { confirm: jest.fn(async () => true) };

  const LIFECYCLE: DocumentLifecycle = {
    documentType: 'purchase-order',
    labelKey: 'x',
    stages: [
      { status: 'DRAFT', labelKey: 'x', next: ['PENDING_APPROVAL'], editable: true },
      { status: 'PENDING_APPROVAL', labelKey: 'x', next: ['APPROVED', 'DRAFT', 'CANCELLED'] },
      { status: 'APPROVED', labelKey: 'x', next: [] },
      { status: 'CLOSED', labelKey: 'x', next: [] },
    ],
  };

  const order = (overrides: Record<string, unknown> = {}) => ({
    id: 'po-1',
    number: 'PO-2026-000006',
    version: 3,
    supplierId: 's1',
    supplier: { id: 's1', name: 'OfiSuministros SRL' },
    orderDate: '2026-09-01',
    expectedDate: null,
    status: 'PENDING_APPROVAL',
    currencyCode: 'DOP',
    subtotal: 500,
    taxTotal: 90,
    total: 590,
    branchId: null,
    notes: null,
    lines: [{ id: 'l1', description: 'Resma', quantity: 1, receivedQuantity: 0, unitPrice: 500, taxRate: 0.18, unitOfMeasure: 'UND' }],
    ...overrides,
  });

  let current = order();

  /** Answers the requests the form makes besides the ones a test is about. */
  function answerTheRest(): void {
    for (const req of http.match(() => true)) {
      if (req.cancelled) continue;
      const url = req.request.url;
      if (url.endsWith('/lifecycles')) req.flush([LIFECYCLE]);
      else if (url.endsWith('/procurement/orders/po-1') && req.request.method === 'GET') req.flush(current);
      else if (url.includes('/receipts')) req.flush([]);
      else if (url.includes('/currencies')) req.flush([]);
      else req.flush(url.includes('suppliers') || url.includes('products') ? { rows: [], page: 1, pageSize: 50, total: 0, hasMore: false } : []);
    }
  }

  async function create(initial: Record<string, unknown> = {}) {
    current = order(initial);
    TestBed.configureTestingModule({
      imports: [PurchaseOrderFormPage],
      providers: [
        provideTestBranches(),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: NotificationService, useValue: notifications },
        { provide: DialogService, useValue: dialog },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(PurchaseOrderFormPage);
    fixture.componentInstance.id = 'po-1';
    fixture.detectChanges();
    answerTheRest();
    // The lifecycles arrive through a promise: let it settle, or every test would only ever see
    // the fail-closed state and pass for the wrong reason.
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  afterEach(() => jest.clearAllMocks());

  it('lets a draft be edited, by the declared lifecycle', async () => {
    const fixture = await create({ status: 'DRAFT' });
    expect(fixture.componentInstance.editable()).toBe(true);
    expect(fixture.componentInstance.form.enabled).toBe(true);
    expect(fixture.componentInstance.lines.at(0).enabled).toBe(true);
  });

  it('shows an order awaiting approval read-only, by the declared lifecycle', async () => {
    const fixture = await create();
    expect(fixture.componentInstance.editable()).toBe(false);
    expect(fixture.componentInstance.form.disabled).toBe(true);
    // Including the lines loaded after the form was disabled.
    expect(fixture.componentInstance.lines.at(0).disabled).toBe(true);
    expect(fixture.componentInstance.canWithdraw()).toBe(true);
  });

  it('offers each step exactly when the declared lifecycle allows it', async () => {
    const fixture = await create();
    const page = fixture.componentInstance;
    // PENDING_APPROVAL → APPROVED | DRAFT (withdraw) | CANCELLED, per LIFECYCLE above.
    expect([page.canApprove(), page.canWithdraw(), page.canSubmit(), page.canSend()]).toEqual([true, true, false, false]);
    // A closed order is final: the old copy offered «Anular» on it, and the server refused.
    page.current.set({ ...page.current()!, status: 'CLOSED' } as never);
    expect(page.canCancel()).toBe(false);
    expect(page.canClose()).toBe(false);
  });

  it('approves the version that is on screen', async () => {
    const fixture = await create();
    await fixture.componentInstance.approve();
    const req: TestRequest = http.expectOne((r) => r.url === `${API}/procurement/orders/po-1/approve`);
    expect(req.request.body).toEqual({ expectedVersion: 3 });
    req.flush(order({ status: 'APPROVED', version: 4 }));
    expect(notifications.showSuccess).toHaveBeenCalledWith('purchasing.orders.form.done.approved', { number: 'PO-2026-000006' });
  });

  it('reloads, and decides nothing, when the order changed since it was shown', async () => {
    const fixture = await create();
    await fixture.componentInstance.approve();
    http
      .expectOne((r) => r.url === `${API}/procurement/orders/po-1/approve`)
      .flush(apiErrorBody(409, DOCUMENT_CHANGED_CODE, { number: 'PO-2026-000006' }, DOCUMENT_CHANGED_CODE), {
        status: 409,
        statusText: 'Conflict',
      });

    http.expectOne((r) => r.url === `${API}/procurement/orders/po-1` && r.method === 'GET').flush(order({ version: 5, total: 99_999 }));
    expect(fixture.componentInstance.current()?.version).toBe(5);
    expect(notifications.showWarning).toHaveBeenCalledWith('purchasing.orders.form.done.reloaded_changed', { number: 'PO-2026-000006' });
    expect(notifications.showHttpError).not.toHaveBeenCalled();
  });

  /**
   * ARQ-05: the figures are the server's tax engine's — per line rounded to the order's currency,
   * every rate checked on the order's date. The form used to multiply and round to cents itself.
   */
  describe('totals', () => {
    const previews = () => http.match((r) => r.url === `${API}/procurement/orders/preview`);
    afterEach(() => jest.useRealTimers());

    it("shows a saved order's own totals, and prices its lines on the order's date and currency", async () => {
      jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
      const fixture = await create();
      const page = fixture.componentInstance;
      expect([page.subtotal(), page.taxTotal(), page.total()]).toEqual([500, 90, 590]);

      jest.advanceTimersByTime(300);
      const [req] = previews();
      expect(req.request.body).toEqual({ date: '2026-09-01', currencyCode: 'DOP', lines: [{ quantity: 1, unitPrice: 500, taxRate: 0.18 }] });
      req.flush({ lines: [{ amount: 500, taxRate: 0.18, taxId: 't18', taxAmount: 90 }], subtotal: 500, taxTotal: 90, total: 590 });
      expect(page.lineTotal(0)).toBe(590);
    });

    it('shows what the server computed for an edited order, not a sum of its own', async () => {
      jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
      const fixture = await create({ status: 'DRAFT', currencyCode: 'JPY' });
      const page = fixture.componentInstance;
      jest.advanceTimersByTime(300);
      previews().forEach((req) => req.flush({ lines: [{ amount: 500, taxRate: 0.18, taxId: null, taxAmount: 90 }], subtotal: 500, taxTotal: 90, total: 590 }));

      page.lines.at(0).patchValue({ unitPrice: 1003 });
      // Edited: the figures on screen are the last answer, marked as being recomputed.
      expect(page.totalsPending()).toBe(true);
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.totals').getAttribute('aria-busy')).toBe('true');
      jest.advanceTimersByTime(300);
      const [req] = previews();
      expect(req.request.body.lines).toEqual([{ quantity: 1, unitPrice: 1003, taxRate: 0.18 }]);
      // A yen has no cents: 1003 × 18 % is 181, where the form's cent rounding gave 180.54.
      req.flush({ lines: [{ amount: 1003, taxRate: 0.18, taxId: null, taxAmount: 181 }], subtotal: 1003, taxTotal: 181, total: 1184 });
      expect([page.subtotal(), page.taxTotal(), page.total(), page.lineTotal(0)]).toEqual([1003, 181, 1184, 1184]);
    });

    it('says why there are no figures when the server refuses, and asks again on the next change', async () => {
      jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
      const fixture = await create({ status: 'DRAFT' });
      const page = fixture.componentInstance;
      page.lines.at(0).patchValue({ taxRate: 0.07 });
      jest.advanceTimersByTime(300);
      previews().forEach((req) =>
        req.flush(apiErrorBody(400, 'invoices.tax_rate_rate_not_valid_country'), { status: 400, statusText: 'Bad Request' }),
      );
      expect(page.totals()).toBeNull();
      expect(page.totalsUnavailable()).toBe('failed');
      fixture.detectChanges();
      // The server's reason, not a generic «could not be calculated».
      expect(fixture.nativeElement.querySelector('.totals__unavailable')?.textContent).toContain('invoices.tax_rate_rate_not_valid_country');

      page.lines.at(0).patchValue({ taxRate: 0.18 });
      jest.advanceTimersByTime(300);
      expect(previews()).toHaveLength(1);
    });

    it('asks nothing while a rate is out of range, and says so', async () => {
      jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
      const fixture = await create({ status: 'DRAFT' });
      const page = fixture.componentInstance;
      jest.advanceTimersByTime(300);
      previews().forEach((req) => req.flush({ lines: [], subtotal: 0, taxTotal: 0, total: 0 }));
      page.lines.at(0).patchValue({ taxRate: 7 });
      jest.advanceTimersByTime(300);
      expect(previews()).toHaveLength(0);
      expect(page.totalsUnavailable()).toBe('invalid');
    });
  });
});
