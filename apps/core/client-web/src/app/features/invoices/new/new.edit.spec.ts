import { consentGiven } from '@virtex/shared/ui-consent';
import { agreedTo } from '../../../../testing/consequences';
import { TestBed, ComponentFixture } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { Subject, of, throwError } from 'rxjs';
import { NewInvoicePage } from './new.page';
import { LineUnits, ProductUnits, ProductUnitsService } from '../../inventory/data/product-units.service';

import { Invoice, InvoicesService, InvoicingContext } from '../../../core/services/invoices';
import { provideTestCountryPack } from '../../../core/api/country-pack.service.testing';
import { PaymentMethodsService } from '../../../core/api/payment-methods.service';
import { provideTestBranches } from '../../../core/tenancy/branches.service.testing';
import { partyChoice, productChoice, provideChoices } from '../../../../testing/choices';
import { CurrenciesService } from '../../../core/api/currencies.service';
import { PriceListsService } from '../../masters/data/price-lists.service';
import { NotificationService } from '../../../core/services/notification';
import { AuthService } from '../../../core/services/auth';
import { authServiceMock } from '../../../../testing/service-mocks';

/**
 * Editing a draft (`/invoices/:id/edit`).
 *
 * The server replaced a draft's contents and no screen called it: a draft could be issued as it
 * stood or discarded. The edit screen is the composing screen, filled with exactly what the draft
 * states — including the document discount and the service charge, which the invoice did not keep
 * until now — and it saves with `PUT`, issuing as a separate request.
 */
const context: InvoicingContext = {
  ready: true,
  missing: [],
  countryCode: 'DO',
  baseCurrency: 'DOP',
  taxRates: [0.18, 0.16, 0],
  standardTaxRate: 0.18,
  taxRequiresConfiguration: false,
  fiscalDocumentTypes: [{ code: 'E31', labelKey: 'fiscal.do.e31', requiresBuyerTaxId: true }],
  serviceChargeRate: 0.1,
  defaultPaymentTermDays: 0,
  today: '2026-10-10',
} as InvoicingContext;

const draft = {
  id: 'inv-9',
  invoiceNumber: 'FAC-9',
  status: 'Draft',
  type: 'INVOICE',
  customerId: 'c-30',
  customerName: 'Constructora del Este',
  issueDate: '2026-09-01',
  dueDate: '2026-10-15',
  currencyCode: 'USD',
  paymentMethod: 'CREDIT',
  paymentMethodCode: null,
  consideration: 'ONEROUS',
  documentDiscountRate: 0.1,
  serviceChargeRate: 0.1,
  withholdingOverrideReason: null,
  withholdingOverrideTaxRate: null,
  withholdingOverrideIncomeTaxRate: null,
  notes: 'Entrega en obra',
  lineItems: [
    { productId: 'p-2', description: 'Mercancía', quantity: 3, price: 95, discountRate: 0.05, taxTreatment: 'TAXED', taxRate: 0.18 },
  ],
} as unknown as Invoice;

describe('NewInvoicePage, editing a draft', () => {
  let fixture: ComponentFixture<NewInvoicePage>;
  let component: NewInvoicePage;
  let invoices: Record<string, jest.Mock>;
  let notifications: Record<string, jest.Mock>;
  let navigate: jest.SpyInstance;
  let contextAnswer: Subject<InvoicingContext>;

  async function build(loaded: Invoice | Error = draft): Promise<void> {
    contextAnswer = new Subject<InvoicingContext>();
    invoices = {
      context: jest.fn(() => contextAnswer),
      getInvoiceById: jest.fn(() => (loaded instanceof Error ? throwError(() => loaded) : of(loaded))),
      preview: jest.fn(() => of({ subtotal: 0, discountTotal: 0, taxedTotal: 0, exemptTotal: 0, goodsTotal: 0, servicesTotal: 0, tax: 0, excise: 0, serviceCharge: 0, taxWithheld: 0, incomeTaxWithheld: 0, total: 0, netReceivable: 0, lines: [] })),
      taxRates: jest.fn(() => of({ taxRates: [0.18, 0.16, 0], standardTaxRate: 0.18 })),
      createInvoice: jest.fn(),
      updateDraft: jest.fn(() => of({ ...draft })),
      previewIssue: jest.fn(() => of({ canExecute: true, preconditions: [], effects: [] })),
      issue: jest.fn(() => of({ ...draft, status: 'Pending', fiscalNumber: 'E310000000009' })),
    };
    notifications = { showError: jest.fn(), showSuccess: jest.fn(), showInfo: jest.fn(), showHttpError: jest.fn() };

    await TestBed.resetTestingModule()
      .configureTestingModule({
        imports: [NewInvoicePage, NoopAnimationsModule],
        providers: [
          provideTranslateService(),
          provideTestCountryPack(),
          provideTestBranches(),
          provideRouter([]),
          {
            provide: ActivatedRoute,
            useValue: { snapshot: { paramMap: convertToParamMap({ id: 'inv-9' }), queryParamMap: convertToParamMap({}) } },
          },
          { provide: PaymentMethodsService, useValue: { active: () => of([]), list: () => of([]) } },
          { provide: InvoicesService, useValue: invoices },
          provideChoices({
            customers: [partyChoice('c-30', { name: 'Constructora del Este', paymentTermDays: 30 })],
            products: [productChoice('p-2', { name: 'Mercancía', price: 100, stock: 3 })],
          }),
          { provide: CurrenciesService, useValue: { getCurrencies: () => of([]) } },
          //  Mercancía (p-2) se guarda por unidad y se empaca en cajas de 24 (INV-14).
          { provide: ProductUnitsService, useValue: productUnitsStub() },
          { provide: PriceListsService, useValue: { resolvePrices: jest.fn(() => of([])) } },
          { provide: NotificationService, useValue: notifications },
        { provide: AuthService, useValue: authServiceMock({ user: { id: 'u1' }, permissions: ['*'] }) },
        ],
      })
      .compileComponents();

    navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    fixture = TestBed.createComponent(NewInvoicePage);
    component = fixture.componentInstance;
    fixture.detectChanges();
  }

  it('offers the rates of the date of the draft, and leaves its lines at the one they were saved with', async () => {
    await build();
    jest.useFakeTimers();
    invoices['taxRates'].mockReturnValue(of({ taxRates: [0.17, 0], standardTaxRate: 0.17 }));
    contextAnswer.next(context);
    jest.advanceTimersByTime(300);
    jest.useRealTimers();
    expect(invoices['taxRates']).toHaveBeenCalledWith('2026-09-01');
    expect(component.taxRates()).toEqual([0.17, 0]);
    expect(component.lineItems.at(0).get('taxRate')?.value).toBe(0.18);
  });

  it('fills the form with what the draft states, after the context defaults and not under them', async () => {
    await build();
    // The draft arrived first; the context's defaults (DOP, service charge off, today) come later.
    contextAnswer.next(context);
    const value = component.invoiceForm.getRawValue();
    expect(value).toMatchObject({
      customerId: 'c-30',
      issueDate: '2026-09-01',
      dueDate: '2026-10-15',
      currencyCode: 'USD',
      payment: { kind: 'CREDIT', code: null },
      documentDiscountRate: 0.1,
      serviceChargeRate: 0.1,
      notes: 'Entrega en obra',
    });
    expect(value.lineItems).toEqual([
      expect.objectContaining({ productId: 'p-2', quantity: 3, unitPrice: 95, discountRate: 0.05, autoPrice: false }),
    ]);
    expect(component.invoiceForm.dirty).toBe(false);
  });

  it('saves with PUT, without the issue flag, and does not create a second document', async () => {
    await build();
    contextAnswer.next(context);
    component.saveDraft();
    expect(invoices['createInvoice']).not.toHaveBeenCalled();
    expect(invoices['updateDraft']).toHaveBeenCalledWith('inv-9', expect.not.objectContaining({ issue: expect.anything() }));
    const [, body] = invoices['updateDraft'].mock.calls[0];
    expect(body).toMatchObject({ documentDiscountRate: 0.1, serviceChargeRate: 0.1, currencyCode: 'USD' });
    expect(invoices['issue']).not.toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith(['/invoices', 'inv-9']);
  });

  it('issues as a second request, agreed to, once the edit is saved', async () => {
    await build();
    contextAnswer.next(context);
    component.issue();
    expect(invoices['updateDraft']).toHaveBeenCalled();
    expect(invoices['issue']).not.toHaveBeenCalled();
    component.issueSaved(consentGiven('issue_invoice'));
    expect(invoices['issue']).toHaveBeenCalledWith('inv-9', agreedTo('issue_invoice'), undefined);
  });

  it('keeps the saved edit and says so when the issue is refused', async () => {
    await build();
    contextAnswer.next(context);
    invoices['issue'].mockReturnValue(throwError(() => new Error('range exhausted')));
    component.issue();
    component.issueSaved(consentGiven('issue_invoice'));
    expect(notifications['showHttpError']).toHaveBeenCalledWith(expect.any(Error), 'invoices.new.draft_saved_not_issued');
    expect(component.isSaving()).toBe(false);
    expect(navigate).not.toHaveBeenCalledWith(['/invoices', 'inv-9']);
  });

  it('restores a withholding stated against the regime, with its reason', async () => {
    await build({
      ...draft,
      withholdingOverrideReason: 'Designación de agente de retención de esta semana',
      withholdingOverrideTaxRate: 0.3,
      withholdingOverrideIncomeTaxRate: 0.02,
    } as Invoice);
    contextAnswer.next(context);
    component.saveDraft();
    const [, body] = invoices['updateDraft'].mock.calls[0];
    expect(body).toMatchObject({
      taxWithholdingRate: 0.3,
      incomeTaxWithholdingRate: 0.02,
      withholdingOverrideReason: 'Designación de agente de retención de esta semana',
    });
  });

  it('sends an issued document back to its page: it is corrected by note, not edited', async () => {
    await build({ ...draft, status: 'Pending' } as Invoice);
    expect(notifications['showError']).toHaveBeenCalledWith('invoices.new.only_drafts_can_be_edited');
    expect(navigate).toHaveBeenCalledWith(['/invoices', 'inv-9']);
  });
});

/** The units the server would offer: p-2 by the piece or by the box of 24; anything else, its own. */
function productUnitsStub(): Pick<ProductUnitsService, 'unitsOf' | 'forForm'> {
  const unitsOf = (productId: string) =>
    of<ProductUnits | null>(
      productId === 'p-2'
        ? { productId, stockUnit: 'UND', purchaseUnit: 'CJ', salesUnit: 'UND', units: [{ unitOfMeasure: 'UND', factor: 1 }, { unitOfMeasure: 'CJ', factor: 24 }] }
        : { productId, stockUnit: 'UND', purchaseUnit: 'UND', salesUnit: 'UND', units: [{ unitOfMeasure: 'UND', factor: 1 }] },
    );
  const stub = { unitsOf } as Pick<ProductUnitsService, 'unitsOf' | 'forForm'>;
  stub.forForm = () => new LineUnits(stub as ProductUnitsService);
  return stub;
}
