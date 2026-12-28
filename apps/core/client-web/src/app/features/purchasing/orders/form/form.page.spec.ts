import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { NEVER, of } from 'rxjs';
import { partyChoice, productChoice, provideChoices } from '../../../../../testing/choices';
import { authServiceMock, notificationMock } from '../../../../../testing/service-mocks';
import { CurrenciesService } from '../../../../core/api/currencies.service';
import { ConsequencesService } from '../../../../core/consequences/consequences.service';
import { AuthService } from '../../../../core/services/auth';
import { NotificationService } from '../../../../core/services/notification';
import { provideTestBranches } from '../../../../core/tenancy/branches.service.testing';
import { ProductUnitsService } from '../../../inventory/data/product-units.service';
import { type PurchaseOrder, PurchasingService } from '../../data/purchasing.service';
import { PurchaseOrderFormPage } from './form.page';

/** What a purchase order comes to while it is typed, and what its lines are taxed at. */
describe('PurchaseOrderFormPage', () => {
  const LOCAL = partyChoice('s-local', { name: 'QA Papelera' });
  const ABROAD = partyChoice('s-abroad', { name: 'QA Paper Mill' });
  let purchasing: Record<string, jest.Mock>;

  const saved = (of: Partial<PurchaseOrder> = {}) =>
    ({
      id: 'po-1', number: 'PO-2026-000001', supplierId: LOCAL.id, status: 'DRAFT', orderDate: '2026-03-02', currencyCode: 'DOP',
      lines: [{ id: 'l-1', description: 'Resma', quantity: 10, receivedQuantity: 0, unitPrice: 100, taxRate: 0.18, unitOfMeasure: 'UND' }],
      ...of,
    }) as unknown as PurchaseOrder;

  function open(id?: string) {
    const fixture = TestBed.createComponent(PurchaseOrderFormPage);
    if (id) fixture.componentRef.setInput('id', id);
    fixture.detectChanges();
    const page = fixture.componentInstance;
    const rates = () => page.lines.getRawValue().map((line) => line.taxRate);
    /** The question waits for the typing to stop. */
    const settle = () => jest.advanceTimersByTime(300);
    settle();
    return { page, rates, settle };
  }

  beforeEach(() => {
    jest.useFakeTimers();
    purchasing = {
      taxRates: jest.fn(({ supplierId }) => of({ taxRates: [0.18, 0.16, 0], usualTaxRate: supplierId === ABROAD.id ? 0 : 0.18 })),
      getOrder: jest.fn().mockReturnValue(of(saved())),
      orderReceipts: jest.fn().mockReturnValue(of([])),
      createOrder: jest.fn().mockReturnValue(NEVER),
    };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideTranslateService(),
        provideTestBranches(),
        provideChoices({ suppliers: [LOCAL, ABROAD], products: [productChoice('p-1')] }),
        { provide: PurchasingService, useValue: purchasing },
        { provide: CurrenciesService, useValue: { getCurrencies: () => of([{ code: 'DOP' }, { code: 'CLP' }]) } },
        { provide: ProductUnitsService, useValue: { forForm: () => ({ load: jest.fn(), options: () => ['UND'], stockUnit: () => null, factor: () => 1 }) } },
        { provide: NotificationService, useValue: notificationMock() },
        { provide: ConsequencesService, useValue: { ask: jest.fn(), undoable: jest.fn() } },
        { provide: AuthService, useValue: authServiceMock({ permissions: ['procurement:view', 'procurement:manage'] }) },
      ],
    });
  });

  afterEach(() => jest.useRealTimers());

  it('gives a new line the usual rate, and its product\'s to a line with one', () => {
    const { page, rates } = open();
    expect(rates()).toEqual([0.18]);
    page.addLine();
    page.onProductChange(1, productChoice('p-1', { taxRate: 0.16, cost: 50 }));
    expect(rates()).toEqual([0.18, 0.16]);
  });

  it('takes the tax off the lines nobody chose a rate for when the supplier is abroad, and gives it back', () => {
    const { page, rates, settle } = open();
    page.addLine();
    page.onProductChange(1, productChoice('p-1', { taxRate: 0.16 }));
    page.addLine();
    page.lines.at(2).patchValue({ taxRate: 0.16 });
    page.form.patchValue({ supplierId: ABROAD.id });
    settle();
    expect(rates()).toEqual([0, 0, 0.16]);
    page.form.patchValue({ supplierId: LOCAL.id });
    settle();
    expect(rates()).toEqual([0.18, 0.16, 0.16]);
  });

  it('asks once per day and supplier, and not with every letter of the lines', () => {
    const { page, settle } = open();
    page.lines.at(0).patchValue({ description: 'Resma', quantity: 3 });
    settle();
    expect(purchasing['taxRates']).toHaveBeenCalledTimes(1);
  });

  it('sends no rate where nobody said one and there is no usual one', () => {
    purchasing['taxRates'].mockReturnValue(of({ taxRates: [], usualTaxRate: null }));
    const { page } = open();
    page.form.patchValue({ supplierId: LOCAL.id, currencyCode: 'DOP' });
    page.lines.at(0).patchValue({ description: 'Resma', quantity: 3, unitPrice: 10 });
    page.save();
    expect(purchasing['createOrder'].mock.calls[0][0].lines).toEqual([expect.objectContaining({ description: 'Resma', taxRate: undefined })]);
  });

  it('opens a saved order with the rates it was saved with, asking for those of its own day', () => {
    purchasing['getOrder'].mockReturnValue(of(saved({ supplierId: ABROAD.id })));
    const { page, rates } = open('po-1');
    expect(purchasing['taxRates'].mock.calls).toEqual([[{ date: '2026-03-02', supplierId: ABROAD.id }]]);
    expect(rates()).toEqual([0.18]);
    expect(page.form.dirty).toBe(false);
  });

  it('asks for no rates to show an order nobody can change any more', () => {
    purchasing['getOrder'].mockReturnValue(of(saved({ status: 'RECEIVED' })));
    open('po-1');
    expect(purchasing['taxRates']).not.toHaveBeenCalled();
  });

  it('comes to what the server will say, in the currency of the order', () => {
    const { page } = open();
    page.lines.at(0).patchValue({ description: 'Resma', quantity: 1, unitPrice: 990.5, taxRate: 0.18 });
    page.form.patchValue({ currencyCode: 'DOP' });
    expect(page['totals']()).toMatchObject({ subtotal: 990.5, tax: 178.29, total: 1_168.79 });
    page.form.patchValue({ currencyCode: 'CLP' });
    expect(page['totals']()).toMatchObject({ subtotal: 991, tax: 178, total: 1_169 });
    expect(page.lineTotal(page.lines.at(0).getRawValue())).toBe(1_169);
  });

  it('says what is still to arrive to the millionth, which is what the server closes the order by', () => {
    const { page } = open();
    expect(page.outstanding({ quantity: 10, receivedQuantity: 9.999999 })).toBe(0.000001);
  });
});
