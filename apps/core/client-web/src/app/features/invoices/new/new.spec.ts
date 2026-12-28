import { agreedTo } from '../../../../testing/consequences';
import { provideTestCountryPack } from '../../../core/api/country-pack.service.testing';
import { PaymentMethodsService } from '../../../core/api/payment-methods.service';
import { provideTestBranches } from '../../../core/tenancy/branches.service.testing';
import {
  ComponentFixture,
  TestBed,
  discardPeriodicTasks,
  fakeAsync,
  tick,
} from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { provideRouter } from '@angular/router';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { PriceListsService } from '../../masters/data/price-lists.service';
import { NewInvoicePage } from './new.page';
import { LineUnits, ProductUnits, ProductUnitsService } from '../../inventory/data/product-units.service';

import { InvoicesService, InvoicingContext } from '../../../core/services/invoices';
import type { PartyChoice, ProductChoice } from '@virtex/shared/types';
import type { RecordChoices } from '../../../shared/choices';
import { partyChoice, productChoice, provideChoices } from '../../../../testing/choices';
import { CurrenciesService } from '../../../core/api/currencies.service';
import { NotificationService } from '../../../core/services/notification';
import { AuthService } from '../../../core/services/auth';
import { authServiceMock } from '../../../../testing/service-mocks';
import { provideTranslateService } from '@ngx-translate/core';
import { removeRow, shownInRows, typeInRow } from '../../../shared/forms/form-rows.testing';

/**
 * The form takes its defaults from the tenant's market, not from a constant.
 *
 * It used to open with `USD` and an 18 % rate on every line, for every market — so a Mexican tenant
 * saw the Dominican rate and a Dominican one invoiced in dollars by default. Neither is something a
 * client can know.
 */
const catalogue = [
  productChoice('p-1', { name: 'Servicio', price: 500, kind: 'SERVICE' }),
  productChoice('p-2', { name: 'Mercancía', price: 100, stock: 3 }),
];

describe('NewInvoicePage', () => {
  let component: NewInvoicePage;
  let priceLists: { resolvePrices: jest.Mock };
  let fixture: ComponentFixture<NewInvoicePage>;
  let invoicesService: {
    taxRates: jest.Mock;
    context: jest.Mock;
    createInvoice: jest.Mock;
    getInvoiceById: jest.Mock;
    preview: jest.Mock;
    previewIssue: jest.Mock;
    issue: jest.Mock;
  };
  let notifications: { showError: jest.Mock; showSuccess: jest.Mock; showInfo: jest.Mock };

  /** One customer on thirty days, one due on receipt, one with no terms of their own. */
  const customers = [
    partyChoice('c-30', { name: 'Constructora del Este', paymentTermDays: 30 }),
    partyChoice('c-0', { name: 'Colmado La Esquina', paymentTermDays: 0 }),
    partyChoice('c-none', { name: 'Sin condiciones', paymentTermDays: null }),
  ];

  /**
   * Chooses a customer as the field does: it is in the list the server answered with, so the form
   * knows the record by the time it holds the id.
   */
  const choose = (id: string, more: Record<string, unknown> = {}): void => {
    (component as unknown as { customerChoices: RecordChoices<PartyChoice> }).customerChoices.learn(customers);
    component.invoiceForm.patchValue({ ...more, customerId: id });
  };

  const context = (overrides: Partial<InvoicingContext> = {}): InvoicingContext => ({
    ready: true,
    missing: [],
    countryCode: 'DO',
    baseCurrency: 'DOP',
    taxRates: [0.18, 0.16, 0],
    standardTaxRate: 0.18,
    taxRequiresConfiguration: false,
    // The server describes each type it will accept, rather than sending bare codes the client
    // has to know the vocabulary for. It used to send `['E31', 'E32', 'E46']` and the page looked
    // the Spanish labels up in a hardcoded record of the twelve Dominican comprobantes — which is
    // why no other market could present a document type even once its adapter existed.
    fiscalDocumentTypes: [
      { code: 'E31', labelKey: 'fiscal.do.e31', requiresBuyerTaxId: true },
      { code: 'E32', labelKey: 'fiscal.do.e32', requiresBuyerTaxId: false },
      { code: 'E46', labelKey: 'fiscal.do.e46', requiresBuyerTaxId: false },
    ],
    serviceChargeRate: 0.1,
    defaultPaymentTermDays: 0,
    today: '2026-10-10',
    ...overrides,
  });

  async function build(ctx: InvoicingContext = context()): Promise<void> {
    invoicesService = {
      context: jest.fn().mockReturnValue(of(ctx)),
      taxRates: jest.fn().mockReturnValue(of({ taxRates: ctx.taxRates, standardTaxRate: ctx.standardTaxRate })),
      createInvoice: jest.fn().mockReturnValue(of({ id: 'inv-1', invoiceNumber: 'FAC-1' })),
      previewIssue: jest.fn().mockReturnValue(of({ canExecute: true, preconditions: [], effects: [] })),
      issue: jest.fn().mockReturnValue(of({ id: 'inv-1', invoiceNumber: 'FAC-1', fiscalNumber: 'E310000000001' })),
      getInvoiceById: jest.fn(),
      // The totals are the server's now. The page used to derive them and had already diverged
      // from the server on the document discount, so the operator watched one figure and was
      // issued another.
      preview: jest.fn().mockReturnValue(
        of({
          subtotal: 1_800,
          discountTotal: 200,
          taxedTotal: 1_800,
          exemptTotal: 0,
          goodsTotal: 1_800,
          servicesTotal: 0,
          tax: 324,
          excise: 0,
          serviceCharge: 180,
          taxWithheld: 0,
          incomeTaxWithheld: 0,
          total: 2_304,
          netReceivable: 2_304,
          lines: [],
        }),
      ),
    };
    notifications = { showError: jest.fn(), showSuccess: jest.fn(), showInfo: jest.fn() };
    priceLists = {
      //  A wholesale list that prices every product at 80, whatever the quantity.
      resolvePrices: jest.fn((request: { lines: Array<{ productId: string; quantity: number }> }) =>
        of(request.lines.map((line) => ({ ...line, source: 'PRICE_LIST', price: 80, priceListId: 'pl-1', priceListName: 'Mayorista', minQuantity: 1 }))),
      ),
    };

    await TestBed.resetTestingModule()
      .configureTestingModule({
        imports: [NewInvoicePage, NoopAnimationsModule],
        providers: [
        provideTranslateService(),
        provideTestCountryPack(),
        { provide: PaymentMethodsService, useValue: { active: () => of([]), list: () => of([]) } },
        provideTestBranches(),
          { provide: InvoicesService, useValue: invoicesService },
          provideChoices({ customers, products: catalogue }),
          { provide: CurrenciesService, useValue: { getCurrencies: () => of([{ code: 'DOP', name: 'Peso', symbol: 'RD$' }]) } },
          //  Mercancía (p-2) se guarda por unidad y se empaca en cajas de 24 (INV-14).
          { provide: ProductUnitsService, useValue: productUnitsStub() },
          { provide: PriceListsService, useValue: priceLists },
          { provide: NotificationService, useValue: notifications },
        { provide: AuthService, useValue: authServiceMock({ user: { id: 'u1' }, permissions: ['*'] }) },
          provideRouter([]),
        ],
      })
      .compileComponents();

    fixture = TestBed.createComponent(NewInvoicePage);
    component = fixture.componentInstance;
    //  Lo que el campo de producto trajo al abrirse: elegir una fila es elegir un registro ya leído.
    (component as unknown as { productChoices: RecordChoices<ProductChoice> }).productChoices.learn(catalogue);
    fixture.detectChanges();
  }

  beforeEach(() => build());

  /**
   * The due date follows the customer's credit terms.
   *
   * It used to open equal to the issue date — "due on receipt" — for everyone, including customers
   * the business gives thirty days, and the ageing report then called those invoices overdue the
   * next morning.
   */
  describe('el vencimiento', () => {
    it('sale de los días de crédito del cliente', () => {
      component.invoiceForm.patchValue({ issueDate: '2026-03-05' });
      choose('c-30');

      expect(component.invoiceForm.get('dueDate')?.value).toBe('2026-04-04');
    });

    it('distingue «al contado» de «sin condiciones»', async () => {
      // Zero days is a real answer; null means "use the organization's default", and the two must
      // not collapse into each other.
      choose('c-0', { issueDate: '2026-03-05' });
      expect(component.invoiceForm.get('dueDate')?.value).toBe('2026-03-05');

      await build(context({ defaultPaymentTermDays: 15 }));
      choose('c-none', { issueDate: '2026-03-05' });
      expect(component.invoiceForm.get('dueDate')?.value).toBe('2026-03-20');
    });

    it('sale también cuando el cliente llega puesto y su registro después: copiar una factura', async () => {
      component.invoiceForm.patchValue({ issueDate: '2026-03-05', customerId: 'c-30' });
      await fixture.whenStable();
      expect(component.invoiceForm.get('dueDate')?.value).toBe('2026-04-04');
    });

    it('cruza el fin de mes sin inventar un día', () => {
      choose('c-30', { issueDate: '2026-01-31' });
      expect(component.invoiceForm.get('dueDate')?.value).toBe('2026-03-02');
    });

    it('marca la venta como a crédito cuando vence después de emitirse', () => {
      // QA A4: the method opened on «Cash» and stayed there for a 30-day invoice.
      choose('c-30', { issueDate: '2026-03-05' });
      expect(component.invoiceForm.get('payment')?.value).toEqual({ kind: 'CREDIT', code: null });
      choose('c-0');
      expect(component.invoiceForm.get('payment')?.value).toEqual({ kind: 'CASH', code: null });
    });

    it('respeta el método que el usuario eligió', () => {
      const method = component.invoiceForm.get('payment');
      method?.setValue({ kind: 'BANK_TRANSFER', code: null });
      method?.markAsDirty();
      choose('c-30', { issueDate: '2026-03-05' });
      expect(method?.value).toEqual({ kind: 'BANK_TRANSFER', code: null });
    });

    it('no pisa una fecha que el usuario escribió', () => {
      component.invoiceForm.patchValue({ issueDate: '2026-03-05' });
      component.invoiceForm.get('dueDate')!.setValue('2026-12-31');
      choose('c-30');

      expect(component.invoiceForm.get('dueDate')?.value).toBe('2026-12-31');
    });
  });

  it('dates the document with the tenant\'s today, not the browser\'s', async () => {
    // A browser on UTC dated a Dominican invoice the next day every evening after 20:00.
    await build(context({ today: '2026-10-10', defaultPaymentTermDays: 30 }));
    expect(component.invoiceForm.get('issueDate')?.value).toBe('2026-10-10');
    expect(component.invoiceForm.get('dueDate')?.value).toBe('2026-11-09');
  });

  it('takes its currency from the tenant, not from a hardcoded USD', () => {
    expect(component.invoiceForm.get('currencyCode')?.value).toBe('DOP');
  });

  it("offers the market's own rates, not a fixed 18 %", async () => {
    await build(context({ countryCode: 'MX', baseCurrency: 'MXN', taxRates: [0.16, 0.08, 0] }));
    expect(component.taxRates()).toEqual([0.16, 0.08, 0]);
    expect(component.invoiceForm.get('currencyCode')?.value).toBe('MXN');
  });

  describe('the rates of the date of the invoice (audit 2026-12-27, FU-09)', () => {
    const rateOf = (index: number) => component.lineItems.at(index).get('taxRate')!;

    it("starts a line at the country's general rate, not at the highest it levies", async () => {
      await build(context({ countryCode: 'AR', baseCurrency: 'ARS', taxRates: [0.27, 0.21, 0.105, 0], standardTaxRate: 0.21 }));
      expect(rateOf(0).value).toBe(0.21);
      component.addLineItem();
      expect(rateOf(1).value).toBe(0.21);
    });

    it('asks for those of another day, and moves the lines at the general rate to the one of that day', fakeAsync(() => {
      invoicesService.taxRates.mockReturnValue(of({ taxRates: [0.12, 0], standardTaxRate: 0.12 }));
      component.addLineItem();
      rateOf(1).setValue(0.16);
      component.invoiceForm.get('issueDate')!.setValue('2024-03-15');
      tick(300);
      expect(invoicesService.taxRates).toHaveBeenCalledWith('2024-03-15');
      expect(component.taxRates()).toEqual([0.12, 0]);
      expect([rateOf(0).value, rateOf(1).value]).toEqual([0.12, 0.16]);

      component.invoiceForm.get('issueDate')!.setValue('2026-10-10');
      expect(component.taxRates()).toEqual([0.18, 0.16, 0]);
      expect([rateOf(0).value, rateOf(1).value]).toEqual([0.18, 0.16]);
      tick(300);
      expect(invoicesService.taxRates).toHaveBeenCalledTimes(1);
    }));
  });

  it('offers the fiscal document types the market allows', () => {
    expect(component.fiscalTypes().map((t) => t.code)).toEqual(['E31', 'E32', 'E46']);
    // The label travels as a translation key, so a Chilean or Brazilian type is presentable
    // without the client carrying any market's vocabulary of its own.
    expect(component.fiscalTypes().map((t) => t.labelKey)).toEqual([
      'fiscal.do.e31',
      'fiscal.do.e32',
      'fiscal.do.e46',
    ]);
  });

  it('offers a market whose types are not Dominican at all', async () => {
    await build(
      context({
        countryCode: 'CL',
        baseCurrency: 'CLP',
        fiscalDocumentTypes: [
          { code: '33', labelKey: 'fiscal.cl.33', requiresBuyerTaxId: true },
          { code: '34', labelKey: 'fiscal.cl.34', requiresBuyerTaxId: true },
        ],
      }),
    );

    // `33` and `34` are not values of `NcfType`, and before the interface widened neither the
    // server's type nor the client's could express them.
    expect(component.fiscalTypes().map((t) => t.code)).toEqual(['33', '34']);
  });

  it('offers no document type in a market with no stamping regime', async () => {
    await build(context({ countryCode: 'US', baseCurrency: 'USD', fiscalDocumentTypes: [], taxRates: [], taxRequiresConfiguration: true }));
    expect(component.fiscalTypes()).toEqual([]);
  });

  it('warns instead of pretending the tenant can issue', async () => {
    await build(context({ ready: false, missing: ['la cuenta de Cuentas por Cobrar'] }));
    expect(component.blockers()).toEqual(['la cuenta de Cuentas por Cobrar']);
    // Said once, by the banner the form keeps on screen — not again as an error toast (QA U52).
    expect(notifications.showError).not.toHaveBeenCalled();
  });

  it('fills a line from the catalogue, including its tax treatment', () => {
    //  El campo entrega el registro elegido, no un id que la página tenga que buscar en una lista
    //  descargada de antemano.
    component.onProductSelect(0, catalogue[1]);

    expect(component.lineItems.at(0).get('unitPrice')?.value).toBe(100);
    expect(component.lineItems.at(0).get('taxTreatment')?.value).toBe('TAXED');
    expect(component.lineItems.at(0).get('taxRate')?.value).toBe(0.18);
  });

  it("takes the customer's price list over the catalogue price (FAC-PL-01)", fakeAsync(() => {
    component.invoiceForm.patchValue({ customerId: 'c-1' });
    //  The product field writes the id, then announces the record.
    component.lineItems.at(0).patchValue({ productId: catalogue[1].id });
    component.onProductSelect(0, catalogue[1]);
    tick(300);
    expect(priceLists.resolvePrices).toHaveBeenCalledWith(
      expect.objectContaining({ customerId: 'c-1', lines: [{ productId: catalogue[1].id, quantity: 1 }] }),
    );
    expect(component.lineItems.at(0).get('unitPrice')?.value).toBe(80);
    expect(component.lineItems.at(0).get('priceListName')?.value).toBe('Mayorista');
  }));

  it('sells by the box: the price is 24 pieces, the list is asked in pieces, the line says CJ (INV-14)', fakeAsync(() => {
    component.invoiceForm.patchValue({ customerId: 'c-1' });
    component.lineItems.at(0).patchValue({ productId: catalogue[1].id });
    component.onProductSelect(0, catalogue[1]);
    tick(300);
    expect(component.unitOptionsFor(0)).toEqual(['UND', 'CJ']);
    priceLists.resolvePrices.mockClear();

    component.lineItems.at(0).patchValue({ quantity: 2 });
    component.onUnitChange(0, 'CJ');
    //  At once, the catalogue's price per box; then the list's, asked for 48 pieces.
    tick(300);
    expect(priceLists.resolvePrices).toHaveBeenLastCalledWith(
      expect.objectContaining({ lines: [{ productId: catalogue[1].id, quantity: 48 }] }),
    );
    expect(component.lineItems.at(0).get('unitPrice')?.value).toBe(80 * 24);
    expect(component.stockUnitOf(0)).toBe('UND');

  }));

  it('sends the line in its unit: two boxes at the catalogue price of a box (INV-14)', () => {
    component.invoiceForm.patchValue({ customerId: 'c-1' });
    component.lineItems.at(0).patchValue({ productId: catalogue[1].id, quantity: 2 });
    component.onProductSelect(0, catalogue[1]);
    component.onUnitChange(0, 'CJ');
    //  Two boxes are 48 pieces, more than the 3 in stock: kept as a draft, not issued.
    component.saveDraft();
    const payload = invoicesService.createInvoice.mock.calls.at(-1)?.[0];
    expect(payload?.lineItems[0]).toEqual(expect.objectContaining({ quantity: 2, unitOfMeasure: 'CJ', unitPrice: 2400 }));
  });

  it('counts a shortfall in pieces: 1 box of 24 is short of 3 in stock', () => {
    component.lineItems.at(0).patchValue({ productId: catalogue[1].id });
    component.onProductSelect(0, catalogue[1]);
    component.onUnitChange(0, 'CJ');
    component.lineItems.at(0).patchValue({ quantity: 1 });
    expect(component.stockShortfall(0)).toBe(21);
  });

  it('a price typed by hand is not moved by the list afterwards', fakeAsync(() => {
    component.lineItems.at(0).patchValue({ productId: catalogue[1].id });
    component.onProductSelect(0, catalogue[1]);
    tick(300);
    component.onUnitPriceTyped(0);
    component.lineItems.at(0).patchValue({ unitPrice: 95 });
    priceLists.resolvePrices.mockClear();
    component.lineItems.at(0).patchValue({ quantity: 5 });
    tick(300);
    expect(priceLists.resolvePrices).not.toHaveBeenCalled();
    expect(component.lineItems.at(0).get('unitPrice')?.value).toBe(95);
  }));

  it('accepts a fractional quantity', () => {
    component.lineItems.at(0).patchValue({ quantity: 1.5, unitPrice: 100, taxRate: 0.18 });
    expect(component.lineItems.at(0).valid).toBe(true);
  });

  it('shows the totals the server computed, and computes none of its own', fakeAsync(() => {
    component.invoiceForm.patchValue({ customerId: 'c-1' });
    // A line needs a concept as well as a quantity: the server rejects a line that names nothing,
    // so the page does not ask it to price one. Without the description this asserts a request the
    // page is right not to make.
    component.lineItems.at(0).patchValue({
      description: 'Consultoría',
      quantity: 2,
      unitPrice: 1000,
      discountRate: 0.1,
      taxRate: 0.18,
    });
    component.invoiceForm.patchValue({ serviceChargeRate: 0.1 });
    // Debounced: the figures are worth a request, a request per keystroke is not.
    tick(300);

    expect(invoicesService.preview).toHaveBeenCalled();
    const totals = component.totals();
    expect(totals.subtotal).toBe(1800);
    expect(totals.tax).toBe(324);
    expect(totals.serviceCharge).toBe(180);
    expect(totals.total).toBe(2304);

    // The request carries quantities, prices and intent — never amounts.
    const [payload] = invoicesService.preview.mock.calls.at(-1) as [Record<string, unknown>];
    expect(payload['lineItems']).toBeDefined();
    expect(payload).not.toHaveProperty('total');
    expect(payload).not.toHaveProperty('subtotal');
    discardPeriodicTasks();
  }));

  // The first refusal ended the pipeline that asked: the figures stayed «calculando» for good,
  // whatever was corrected afterwards.
  it('prices the form again after one the server would not price', fakeAsync(() => {
    choose('c-30');
    component.lineItems.at(0).patchValue({ description: 'Consultoría', quantity: 2, unitPrice: 1000 });
    tick(300);
    expect(component.totals().total).toBe(2304);

    invoicesService.preview.mockReturnValueOnce(throwError(() => ({ status: 422 })));
    component.lineItems.at(0).patchValue({ unitPrice: -1 });
    tick(300);
    // None rather than those of another form.
    expect(component.totals().total).toBe(0);
    expect(component['totalsRead'].refreshing()).toBe(false);

    component.lineItems.at(0).patchValue({ unitPrice: 1000 });
    expect(component['totalsRead'].refreshing()).toBe(true);
    tick(300);
    expect(component.totals().total).toBe(2304);
    expect(component['totalsRead'].refreshing()).toBe(false);
    discardPeriodicTasks();
  }));

  it('asks for nothing while the form cannot be priced', fakeAsync(() => {
    // No customer: the buyer's regime decides the withholding, so there is nothing to ask for and
    // asking would answer 400 on every keystroke of an empty form.
    component.invoiceForm.patchValue({ customerId: '' });
    component.lineItems.at(0).patchValue({ quantity: 1, unitPrice: 100 });
    tick(300);

    expect(invoicesService.preview).not.toHaveBeenCalled();
    expect(component.totals().total).toBe(0);
    discardPeriodicTasks();
  }));

  it('reports a line that exceeds the stock on hand', () => {
    component.lineItems.at(0).patchValue({ productId: 'p-2', quantity: 5 });
    expect(component.stockShortfall(0)).toBe(2);
    expect(component.hasStockShortfall()).toBe(true);
  });

  it('never reports a service as short of stock: it is not stocked', () => {
    // QA M1: billing one delivery warned "1 units short of the stock on hand" and blocked issuing.
    component.lineItems.at(0).patchValue({ productId: 'p-1', quantity: 1 });
    expect(component.stockShortfall(0)).toBe(0);
    expect(component.hasStockShortfall()).toBe(false);
  });

  it('refuses to issue while a line exceeds the stock', () => {
    component.invoiceForm.patchValue({ customerId: 'c-1' });
    component.lineItems.at(0).patchValue({ productId: 'p-2', quantity: 5, unitPrice: 100 });

    component.issue();

    // El motivo va al resumen del armazón y no a un aviso que se desvanece: es una precondición
    // que hay que corregir, y un mensaje que desaparece solo obliga a adivinar qué decía.
    expect(invoicesService.createInvoice).not.toHaveBeenCalled();
    expect(component.problems()).toEqual([{ message: 'invoices.new.insufficient_stock' }]);
  });

  it('saves a draft without issuing', () => {
    component.invoiceForm.patchValue({ customerId: 'c-1' });
    component.lineItems.at(0).patchValue({ quantity: 1, unitPrice: 100 });

    component.saveDraft();

    expect(invoicesService.createInvoice).toHaveBeenCalledWith(expect.not.objectContaining({ issue: true }), expect.any(String));
    expect(invoicesService.previewIssue).not.toHaveBeenCalled();
    expect(invoicesService.issue).not.toHaveBeenCalled();
  });

  /**
   * «Emitir factura» assigned the number, posted the entry and transmitted the document on the
   * first press, and the detail page asked with the entry in view for the same thing (audit V-31).
   */
  it('issues only what was read: saves, shows what issuing would do, and asks', () => {
    component.invoiceForm.patchValue({ customerId: 'c-1' });
    component.lineItems.at(0).patchValue({ quantity: 1, unitPrice: 100 });

    component.issue();
    fixture.detectChanges();
    expect(invoicesService.previewIssue).toHaveBeenCalledWith('inv-1', component.invoiceForm.getRawValue().fiscalDocumentType || undefined);
    expect(invoicesService.issue).not.toHaveBeenCalled();

    const confirm = document.querySelector<HTMLButtonElement>('app-transition-preview .primary-button');
    confirm?.click();
    expect(invoicesService.issue).toHaveBeenCalledWith('inv-1', agreedTo('issue_invoice'), component.invoiceForm.getRawValue().fiscalDocumentType || undefined);
    expect(component.issuePreview()).toBeNull();
  });

  it('going back from the preview leaves the draft saved and issues nothing', () => {
    component.invoiceForm.patchValue({ customerId: 'c-1' });
    component.lineItems.at(0).patchValue({ quantity: 1, unitPrice: 100 });

    component.issue();
    component.keepAsDraft();
    expect(invoicesService.issue).not.toHaveBeenCalled();
    expect(component.issuePreview()).toBeNull();
  });

  it('retries the same invoice under the same idempotency draft key (FLOW-03)', () => {
    component.invoiceForm.patchValue({ customerId: 'c-1' });
    component.lineItems.at(0).patchValue({ quantity: 1, unitPrice: 100 });

    component.saveDraft();
    component.saveDraft();

    const [first, second] = invoicesService.createInvoice.mock.calls.map((call) => call[1]);
    expect(first).toBeTruthy();
    expect(second).toBe(first);
  });

  it('sends quantities and intent, never amounts', () => {
    component.invoiceForm.patchValue({ customerId: 'c-1' });
    component.lineItems.at(0).patchValue({ quantity: 2, unitPrice: 100, taxRate: 0.18 });

    component.issue();

    const payload = invoicesService.createInvoice.mock.calls[0][0];
    // Issuing is its own request, after the person agreed: a flag on the way could not be.
    expect(payload).not.toHaveProperty('issue');
    expect(payload.lineItems[0]).toEqual(
      expect.objectContaining({ quantity: 2, unitPrice: 100, taxRate: 0.18 }),
    );
    // No total, subtotal or tax amount is ever sent: the server derives them.
    expect(payload).not.toHaveProperty('total');
    expect(payload.lineItems[0]).not.toHaveProperty('taxAmount');
  });
  /** A delivery free of charge (F-07), offered only where the market has one. */
  describe('la entrega gratuita', () => {
    const offering = () => context({ gratuitousTransfer: { documentTypes: ['E32'], accountConfigured: true } });
    const checkbox = () => fixture.nativeElement.querySelector('#gratuitous') as HTMLInputElement | null;

    it('no se ofrece donde el mercado no la tiene', () => {
      expect(component.gratuitousOffer()).toBeNull();
      expect(checkbox()).toBeNull();
    });

    it('se ofrece donde el mercado la tiene', async () => {
      await build(offering());
      expect(checkbox()).not.toBeNull();
    });

    it('deja solo los comprobantes que la admiten y suelta uno que no', async () => {
      await build(offering());
      component.invoiceForm.patchValue({ fiscalDocumentType: 'E31' });
      component.invoiceForm.get('gratuitous')!.setValue(true);
      expect(component.fiscalTypes().map((t) => t.code)).toEqual(['E32']);
      expect(component.invoiceForm.get('fiscalDocumentType')?.value).toBe('');
    });

    it('envía la contraprestación gratuita sin forma de pago, descuentos, cargos ni retenciones', async () => {
      await build(offering());
      component.invoiceForm.patchValue({
        customerId: 'c-1', documentDiscountRate: 0.05, serviceChargeRate: 0.1,
        taxWithholdingRate: 0.3, incomeTaxWithholdingRate: 0.1, payment: { kind: 'CASH', code: null },
      });
      component.lineItems.at(0).patchValue({ quantity: 1, unitPrice: 100, discountRate: 0.1 });
      component.invoiceForm.get('gratuitous')!.setValue(true);

      component.saveDraft();

      const payload = invoicesService.createInvoice.mock.calls[0][0];
      expect(payload.consideration).toBe('GRATUITOUS');
      expect(payload.paymentMethod).toBeUndefined();
      expect(payload.paymentMethodCode).toBeUndefined();
      expect(payload.documentDiscountRate).toBeUndefined();
      expect(payload.serviceChargeRate).toBeUndefined();
      expect(payload.taxWithholdingRate).toBeUndefined();
      expect(payload.incomeTaxWithholdingRate).toBeUndefined();
      expect(payload.lineItems[0].discountRate).toBeUndefined();
    });

    it('una venta no declara contraprestación', () => {
      component.invoiceForm.patchValue({ customerId: 'c-1' });
      component.lineItems.at(0).patchValue({ quantity: 1, unitPrice: 100 });
      component.saveDraft();
      expect(invoicesService.createInvoice.mock.calls[0][0].consideration).toBeUndefined();
    });
  });

  // H-09: se quitaba una línea de la factura y desaparecía otra de la pantalla.
  describe('las líneas', () => {
    it('quita la que se pidió, en la pantalla y en la factura', () => {
      while (component.lineItems.length < 3) component.addLineItem();
      fixture.detectChanges();
      ['A', 'B', 'C'].forEach((name, row) => typeInRow(fixture, 'description', row, name));

      removeRow(fixture, 'description', 1);

      expect(component.lineItems.value.map((line: { description: string }) => line.description)).toEqual(['A', 'C']);
      expect(shownInRows(fixture, 'description')).toEqual(['A', 'C']);
    });
  });

  /**
   * Con las filas seguidas por su posición, quitar la primera línea dejaba en pantalla la quitada
   * mientras se emitía la otra (hallado en el navegador, 2026-12-22).
   */
  it('al quitar una línea, cada fila sigue mostrando la línea que se va a emitir', () => {
    component.addLineItem();
    component.addLineItem();
    ['Uno', 'Dos', 'Tres'].forEach((description, index) => component.lineItems.at(index).patchValue({ description, quantity: 1, unitPrice: (index + 1) * 100 }));
    fixture.detectChanges();
    component.removeLineItem(0);
    fixture.detectChanges();

    const shown = (name: string) =>
      [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLInputElement>(`tbody [formcontrolname=${name}]`)].map((input) => input.value);
    expect(shown('description')).toEqual(['Dos', 'Tres']);
    expect(shown('unitPrice')).toEqual(['200', '300']);
    expect(component.lineItems.value.map((line: { description: string }) => line.description)).toEqual(['Dos', 'Tres']);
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
