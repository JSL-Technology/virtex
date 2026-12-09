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
  const notifications = { showSuccess: jest.fn(), showWarning: jest.fn(), showError: jest.fn(), showHttpError: jest.fn() };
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
});
