import { NotificationService } from '../../../core/services/notification';
import { of, BehaviorSubject } from 'rxjs';
import { FormGroup } from '@angular/forms';
import { DOMINICAN_TEST_PACK, provideMutableTestCountryPack, testCountryPack } from '../../../core/api/country-pack.service.testing';
import type { VendorBillQuote } from '../../../core/services/accounts-payable';
import { PaymentMethodsService } from '../../../core/api/payment-methods.service';
import { provideTestBranches } from '../../../core/tenancy/branches.service.testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, ParamMap, convertToParamMap, provideRouter } from '@angular/router';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { VendorBillFormPage } from './form.page';
import { AuthService } from '../../../core/services/auth';
import { DialogService } from '../../../core/services/dialog.service';
import { environment } from '../../../../environments/environment';

/**
 * The request body is the contract, and it was wrong in every field.
 *
 * The form posted `supplierId`, `billNumber`, `issueDate` and
 * `lineItems[{description, quantity, price}]`. `CreateVendorBillDto` on the server requires
 * `vendorId`, `date`, `dueDate` and `lines[{product, quantity, unitPrice, total}]`, and the global
 * pipe runs with `whitelist` and `forbidNonWhitelisted`, so the POST was rejected twice over —
 * unknown properties, and three required ones missing. No bill could be created from this screen,
 * and the component turned the 400 into a generic "could not save".
 *
 * These assertions are about the body, not the rendering, because the body is what broke.
 */
describe('VendorBillFormPage', () => {
  let fixture: ComponentFixture<VendorBillFormPage>;
  let component: VendorBillFormPage;
  let httpMock: HttpTestingController;
  let pack: ReturnType<typeof provideMutableTestCountryPack>;
  /** The bill the page is opened on; none is a new one. */
  let route: BehaviorSubject<ParamMap>;

  const API = environment.apiUrl;

  const suppliers = [
    { id: 's1', name: 'Suplidora del Caribe' },
    { id: 's2', name: 'Licencias SA' },
  ];

  const accounts = [
    {
      id: 'a1',
      code: '5101',
      name: { es: 'Gastos operativos', en: 'Operating expenses' },
      type: 'EXPENSE',
      isPostable: true,
      isActive: true,
      isBlockedForPosting: false,
    },
    {
      id: 'a2',
      code: '4101',
      name: { es: 'Ingresos' },
      type: 'REVENUE',
      isPostable: true,
      isActive: true,
      isBlockedForPosting: false,
    },
    {
      id: 'a3',
      code: '5199',
      name: { es: 'Gasto bloqueado' },
      type: 'EXPENSE',
      isPostable: true,
      isActive: true,
      isBlockedForPosting: true,
    },
    {
      id: 'a4',
      code: '5100',
      name: { es: 'Encabezado de gastos' },
      type: 'EXPENSE',
      isPostable: false,
      isActive: true,
      isBlockedForPosting: false,
    },
    {
      // A control account. Postable, unblocked, an asset — and never something a purchase is
      // charged to: money leaves the till when the bill is PAID, not when it is recorded.
      id: 'a5',
      code: '1101',
      name: { es: 'Efectivo en caja' },
      type: 'ASSET',
      isPostable: true,
      isActive: true,
      isBlockedForPosting: false,
      systemRole: 'CASH',
    },
    {
      // The receivables control account. Charging a supplier invoice here would corrupt the
      // ageing report, and it was offered.
      id: 'a6',
      code: '1120',
      name: { es: 'Cuentas por cobrar' },
      type: 'ASSET',
      isPostable: true,
      isActive: true,
      isBlockedForPosting: false,
      systemRole: 'ACCOUNTS_RECEIVABLE',
    },
    {
      id: 'a7',
      code: '5198',
      name: { es: 'Gasto dado de baja' },
      type: 'EXPENSE',
      isPostable: true,
      isActive: false,
      isBlockedForPosting: false,
    },
  ];

  /** The company's payment terms (ARQ-11): NET00 is the default, NET30 a supplier's. */
  const terms = [
    { id: 't-00', code: 'NET00', name: 'Contado', isDefault: true, installments: [{ percentage: 100, dueDays: 0 }], earlyPaymentDiscount: null },
    { id: 't-30', code: 'NET30', name: 'Neto 30', isDefault: false, installments: [{ percentage: 100, dueDays: 30 }], earlyPaymentDiscount: null },
  ];
  const flushTerms = () =>
    httpMock.match((r) => r.url === `${API}/payment-terms/options`).forEach((r) => r.flush(terms));

  const flushPickers = () => {
    flushTerms();
    //  Ni la lista de proveedores ni el plan de cuentas se descargan al abrir: los dos selectores
    //  buscan en el servidor mientras el usuario teclea. Lo que queda es lo que la página sí
    //  necesita saber de entrada.
    // The currency is chosen from the tenant's own list now, not typed into a three-character box
    // where a code the tenant does not hold is accepted and then refused with an exchange-rate
    // error. Same source the sales invoice uses.
    // The books' base currency, which is what the field starts on. The sibling payment screen in
    // this module reads it from the same place.
    httpMock
      .expectOne((r) => r.url === `${API}/treasury/cash-position`)
      .flush({ asOfDate: '2026-09-14', baseCurrency: 'DOP', accounts: [], total: 0 });
    httpMock.expectOne(`${API}/currencies`).flush([
      { id: 'c1', code: 'DOP', name: 'Peso dominicano', symbol: 'RD$' },
      { id: 'c2', code: 'USD', name: 'US dollar', symbol: '$' },
    ]);
  };

  const purchaseField = (key: string, codes: string[]) => ({
    ...DOMINICAN_TEST_PACK.purchases.fiscalAttributes[0],
    key,
    required: false,
    options: codes.map((code) => ({ code, label: code, labelKey: `accounts_payable.option.${code}`, appliesTo: null, exclusive: false, onlyWith: null })),
  });

  /** What the server answers while the bill is typed; each test states what it is about. */
  const quoteOf = (over: Partial<VendorBillQuote> = {}): VendorBillQuote => ({
    taxRates: [0.18, 0.16, 0],
    usualTaxRate: 0.18,
    subtotal: 10_000,
    taxAmount: 1_800,
    computedTaxAmount: 1_800,
    taxToCost: 0,
    taxProportional: 0,
    creditsPurchaseTax: true,
    taxWithheld: 0,
    incomeTaxWithheld: 0,
    suggested: { taxWithheld: 0, incomeTaxWithheld: 0 },
    regimes: [],
    openQuestion: null,
    fiscalAttributes: {},
    total: 11_800,
    payable: 11_800,
    problems: [],
    ...over,
  });

  /** Let the pause in the typing pass and answer the question the form then asks. */
  const answerQuote = (answer: VendorBillQuote = quoteOf()) => {
    jest.advanceTimersByTime(300);
    const request = httpMock.expectOne(`${API}/accounts-payable/quote`);
    request.flush(answer);
    fixture.detectChanges();
    return request.request.body;
  };

  /**
   * Los dos selectores piden el nombre del registro cuyo id acaba de entrar en el control, que es
   * lo que muestran mientras el usuario no busque. Un test que rellena el formulario a mano
   * dispara lo mismo que la pantalla, así que aquí se responde igual.
   */
  const flushResolvedPickers = () => {
    flushTerms();
    // A row that was replaced took its question with it.
    const answer = (url: string, body: object) => httpMock.match(url).forEach((r) => !r.cancelled && r.flush(body));
    answer(`${API}/suppliers/s1`, suppliers[0]);
    answer(`${API}/chart-of-accounts/a1`, accounts[0]);
  };

  beforeEach(async () => {
    // Only the clock the form waits on: a promise still settles by itself.
    jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick'] });
    pack = provideMutableTestCountryPack();
    route = new BehaviorSubject(convertToParamMap({}));
    await TestBed.configureTestingModule({
      imports: [VendorBillFormPage],
      providers: [
        pack.provider,
        { provide: PaymentMethodsService, useValue: { active: () => of([]), list: () => of([]) } },
        provideTestBranches(),provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        { provide: ActivatedRoute, useValue: { paramMap: route, snapshot: { paramMap: convertToParamMap({}), queryParamMap: convertToParamMap({}) } } }],
    }).compileComponents();

    fixture = TestBed.createComponent(VendorBillFormPage);
    component = fixture.componentInstance;
    httpMock = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
  });

  afterEach(() => {
    flushResolvedPickers();
    httpMock.verify();
    jest.useRealTimers();
  });

  /**
   * Postable and unblocked was not enough.
   *
   * Cash and Accounts Receivable are postable, unblocked, active asset accounts, so the picker
   * offered both — it invited the operator to charge a supplier invoice to the till, or to what
   * customers owe us, which silently corrupts the ageing report. The filter now reads the same
   * `systemRole` the automatic postings resolve against.
   */
  it('offers only accounts a purchase can actually be charged to', (done) => {
    flushPickers();
    //  La búsqueda va al servidor, pero el filtro de qué cuenta admite un gasto sigue siendo del
    //  cliente: es una regla del producto, la misma que aplican los asientos automáticos.
    // Protected by design (only the template calls it); a unit test reaching past that on
    // purpose is the accepted escape hatch, not a visibility bug to fix.
    (component as any).searchExpenseAccounts('', 20).subscribe((offered: { code: string }[]) => {
      expect(offered.map((account) => account.code)).toEqual(['5101']);
      done();
    });
    httpMock.expectOne((r) => r.url === `${API}/chart-of-accounts`).flush(accounts);
  });

  /**
   * The name stays a translation map in the component and `| vxName` resolves it in the template,
   * so switching language re-renders the list instead of leaving it in the language it was fetched
   * in. What matters is therefore what the option actually says, not what the signal holds — and
   * saying it this way is also what catches the defect this guards: an account rendered unguarded
   * reads `[object Object]` on screen while every assertion about the component still passes.
   */
  it('renders an account name out of its translation map instead of printing an object', () => {
    flushPickers();

    //  El nombre sigue siendo un mapa de traducciones dentro del componente; quien lo resuelve es
    //  la función que el campo usa para etiquetar, no el `<option>` que ya no existe. El defecto
    //  que esto vigila —una cuenta pintada como `[object Object]`— se ve aquí igual de bien.
    // Same escape hatch as above: `accountLabel` is protected by design.
    const label = (component as any).accountLabel(accounts[0]);

    expect(label).not.toContain('[object Object]');
    expect(label.startsWith('5101 — ')).toBe(true);
    expect(Object.values(accounts[0].name)).toContain(label.replace('5101 — ', ''));
  });

  it('posts the field names the server actually requires', () => {
    flushPickers();

    component.form.patchValue({
      vendorId: 's1',
      date: '2026-03-15',
      dueDate: '2026-04-15',
      taxAmount: 1800,
    });
    component.lines.at(0).patchValue({
      product: 'Servicio de hosting',
      quantity: 2,
      unitPrice: 5000,
      expenseAccountId: 'a1',
    });

    component.save();

    const request = httpMock.expectOne(`${API}/accounts-payable`);
    expect(request.request.method).toBe('POST');

    const body = request.request.body;
    expect(body.vendorId).toBe('s1');
    expect(body.date).toBe('2026-03-15');
    expect(body.dueDate).toBe('2026-04-15');
    expect(body.lines).toEqual([
      {
        product: 'Servicio de hosting',
        quantity: 2,
        unitPrice: 5000,
        total: 10_000,
        expenseAccountId: 'a1',
        // A free expense line says whether it buys goods or services; services unless chosen.
        nature: 'SERVICES',
      },
    ]);
    // The goods/services split follows from the lines on the server. The form used to send the
    // whole subtotal as services, which reported every purchase of goods as services (AP-02).
    expect(body.servicesAmount).toBeUndefined();
    expect(body.goodsAmount).toBeUndefined();

    // And none of the names the server would reject as unknown properties.
    expect(body.supplierId).toBeUndefined();
    expect(body.billNumber).toBeUndefined();
    expect(body.issueDate).toBeUndefined();
    expect(body.lineItems).toBeUndefined();

    request.flush({ id: 'bill-1' });
  });

  /**
   * The total sent is the one the server gave for these very figures, so the bill recorded is the
   * one read on the screen. The form used to work it out itself and be refused over a cent.
   */
  it('holds the server to the total it showed, and to none while its answer is on the way', () => {
    flushPickers();
    component.form.patchValue({ vendorId: 's1', date: '2026-03-15', dueDate: '2026-04-15', serviceCharge: 1000 });
    component.lines.at(0).patchValue({ product: 'Comida', quantity: 1, unitPrice: 10_000, taxRate: 0.18, expenseAccountId: 'a1' });
    expect(answerQuote(quoteOf({ total: 12_800, payable: 12_800 }))).toMatchObject({ serviceCharge: 1000 });
    expect(component.totals().total).toBe(12_800);

    component.save();
    const answered = httpMock.expectOne(`${API}/accounts-payable`);
    expect(answered.request.body.total).toBe(12_800);
    answered.flush({ message: 'x' }, { status: 500, statusText: 'Error' });

    component.lines.at(0).patchValue({ quantity: 2 });
    component.save();
    const typing = httpMock.expectOne(`${API}/accounts-payable`);
    expect(typing.request.body.total).toBeUndefined();
    typing.flush({ id: 'bill-1' });
  });

  describe('a bill raised from a purchase order (ARQ-05)', () => {
    const order = {
      id: 'po-1',
      number: 'PO-2026-000009',
      supplierId: 's1',
      currencyCode: 'CLP',
      lines: [{ id: 'l1', description: 'Válvula', quantity: 1, receivedQuantity: 1, billedQuantity: 0, unitPrice: 1003, taxRate: 0.18 }],
    };
    const raiseFrom = () =>
      (component as unknown as { prefillFromPurchaseOrder(id: string): void }).prefillFromPurchaseOrder('po-1');

    it("asks the server for the bill in the order's currency, and shows its figures in that currency's units", () => {
      flushPickers();
      component.form.patchValue({ date: '2026-09-14' });
      raiseFrom();
      httpMock.expectOne(`${API}/procurement/orders/po-1`).flush(order);

      // A peso chileno has no cents: 1003 × 18 % is 181, where rounding to the cent gave 180.54.
      const asked = answerQuote(quoteOf({ subtotal: 1003, taxAmount: 181, computedTaxAmount: 181, total: 1184, payable: 1184 }));
      expect(asked).toMatchObject({ date: '2026-09-14', currencyCode: 'CLP', lines: [{ quantity: 1, unitPrice: 1003, taxRate: 0.18 }] });
      expect(component.totals()).toMatchObject({ subtotal: 1003, taxAmount: 181, total: 1184 });
      expect(component.amountFormat()).toBe('1.0-0');
      expect(component.isLoading()).toBe(false);
    });
  });

  it('carries the fiscal breakdown the ledger entry is posted from', () => {
    flushPickers();

    component.form.patchValue({
      vendorId: 's1',
      date: '2026-03-15',
      dueDate: '2026-04-15',
      taxAmount: 1800,
      withholdingStated: true,
      taxWithheld: 540,
      incomeTaxWithheld: 1000,
      withholdingOverrideReason: ' Designado agente por resolución ',
      taxToCost: 200,
      paymentMethodCode: 'TRANSFER',
    });
    // What the market's authority asks about the purchase, by the keys the market declares: the
    // test pack's market asks for its purchase classification and nothing else.
    component.form.get('fiscalAttributes')?.get('purchaseCategory')?.setValue('09');
    component.lines.at(0).patchValue({
      product: 'Honorarios',
      quantity: 1,
      unitPrice: 10_000,
      expenseAccountId: 'a1',
    });

    component.save();

    const request = httpMock.expectOne(`${API}/accounts-payable`);
    const body = request.request.body;
    expect(body.taxAmount).toBe(1800);
    expect(body.taxWithheld).toBe(540);
    expect(body.incomeTaxWithheld).toBe(1000);
    expect(body.withholdingOverrideReason).toBe('Designado agente por resolución');
    expect(body.taxToCost).toBe(200);
    expect(body.fiscalAttributes).toEqual({ purchaseCategory: '09' });
    expect(body.paymentMethodCode).toBe('TRANSFER');
    request.flush({ id: 'bill-1' });
  });

  /**
   * The purchase states what its own market's authority asks, and nothing else.
   *
   * There used to be a `purchaseCategory` control defaulted to the DGII's «06 Compras de
   * mercancías» and an `isrRetentionType` the screen never showed, on every purchase of every
   * market — so a Mexican or US company's bill carried a Dominican classification nobody chose and
   * the purchases return filed it. The fields are the market's now: what it declares is asked for,
   * what it does not declare cannot be sent.
   */
  it('asks only what the market declares, and defaults none of it', () => {
    flushPickers();

    // `protected`, so the template may read it and the public API does not grow for a test.
    expect(component['fiscalFields']().map((field) => field.key)).toEqual(['purchaseCategory']);
    const group = component.form.get('fiscalAttributes') as FormGroup;
    expect(Object.keys(group.controls)).toEqual(['purchaseCategory']);
    // Nothing is preselected: a classification nobody chose is not a classification.
    expect(group.get('purchaseCategory')?.value).toBe('');

    component.form.patchValue({ vendorId: 's1', date: '2026-03-15', dueDate: '2026-04-15' });
    component.lines.at(0).patchValue({ product: 'Café', quantity: 1, unitPrice: 1000, expenseAccountId: 'a1' });
    component.save();

    const request = httpMock.expectOne(`${API}/accounts-payable`);
    // Unanswered: the field is absent, the server takes the purchase, and the return names it
    // rather than filing a guess.
    expect(request.request.body.fiscalAttributes).toBeUndefined();
    request.flush({ id: 'bill-1' });
  });

  /** QA-10: the form asked for the withholding by hand and sent zeros, which the server refused. */
  it('shows what must be withheld with its norm, and states none of it when saving', () => {
    flushPickers();
    component.form.patchValue({ vendorId: 's1', date: '2026-12-01', dueDate: '2026-12-31' });
    component.lines.at(0).patchValue({ product: 'Honorarios', quantity: 1, unitPrice: 10_000, taxRate: 0.18, expenseAccountId: 'a1' });
    answerQuote(
      quoteOf({
        taxWithheld: 1_800,
        incomeTaxWithheld: 1_500,
        suggested: { taxWithheld: 1_800, incomeTaxWithheld: 1_500 },
        regimes: [
          { code: 'R1', kind: 'VAT', rate: 1, legalBasis: 'Decreto 293-11' },
          { code: 'R2', kind: 'INCOME', rate: 0.15, legalBasis: 'Ley 30-26' },
        ],
        payable: 8_500,
      }),
    );
    expect(component.totals()).toMatchObject({ total: 11_800, withheld: 3_300, payable: 8_500 });
    const section = fixture.nativeElement.querySelector('app-bill-tax-section') as HTMLElement;
    expect([...section.querySelectorAll('output')].map((output) => output.textContent?.replace(/\D/g, ''))).toEqual(['180000', '180000', '150000']);
    expect(section.querySelector('#taxWithheld')).toBeNull();

    component.save();
    const request = httpMock.expectOne(`${API}/accounts-payable`);
    for (const figure of ['taxAmount', 'taxWithheld', 'incomeTaxWithheld', 'withholdingOverrideReason']) {
      expect(request.request.body[figure]).toBeUndefined();
    }
    expect(request.request.body.lines[0].taxRate).toBe(0.18);
    request.flush({ id: 'bill-1' });
  });

  it('withholding another amount starts from what applies, and going back states nothing again', () => {
    flushPickers();
    component.form.patchValue({ vendorId: 's1' });
    answerQuote(quoteOf({ suggested: { taxWithheld: 1_800, incomeTaxWithheld: 1_500 }, taxWithheld: 1_800, incomeTaxWithheld: 1_500 }));
    const section = () => fixture.nativeElement.querySelector('app-bill-tax-section') as HTMLElement;
    const press = (label: string) => {
      const button = [...section().querySelectorAll('button')].find((item) => item.textContent?.includes(label));
      button?.click();
      fixture.detectChanges();
    };

    press('withholding_adjust');
    expect(component.form.value).toMatchObject({ withholdingStated: true, taxWithheld: 1_800, incomeTaxWithheld: 1_500 });
    component.form.patchValue({ taxWithheld: 0 });
    answerQuote(quoteOf({ problems: [{ field: 'withholding', messageKey: 'accounts_payable.withholding_differs_from_regime', params: {} }] }));
    expect(section().querySelector('[role=alert]')?.textContent).toContain('withholding_differs_from_regime');

    press('withholding_use_regimes');
    expect(component.form.value).toMatchObject({ withholdingStated: false, taxWithheld: null, withholdingOverrideReason: '' });
    expect(answerQuote()).not.toHaveProperty('taxWithheld');
  });

  it('says a tax carried to cost beyond the tax there is before the bill is saved, even with the section folded', () => {
    flushPickers();
    component.form.patchValue({ vendorId: 's1' });
    answerQuote();
    component.form.patchValue({ taxToCost: 1_900 });
    const problem = { field: 'taxToCost' as const, messageKey: 'accounts_payable.tax_to_cost_exceeds_tax', params: { cost: 1_900, taxAmount: 1_800 } };
    expect(answerQuote(quoteOf({ problems: [problem] })).taxToCost).toBe(1_900);
    const section = fixture.nativeElement.querySelector('app-bill-tax-section') as HTMLElement;
    expect(section.querySelector('#taxToCost')).not.toBeNull();
    expect(section.querySelector('[role=alert]')?.textContent).toContain('tax_to_cost_exceeds_tax');
  });

  it('states the whole tax as cost, with nothing to type, for a company whose regime credits none (R-11)', () => {
    flushPickers();
    component.form.patchValue({ vendorId: 's1' });
    answerQuote(quoteOf({ creditsPurchaseTax: false, taxToCost: 1_800 }));
    const section = fixture.nativeElement.querySelector('app-bill-tax-section') as HTMLElement;
    expect(section.textContent).toContain('tax_all_cost');
    expect([...section.querySelectorAll('output')].map((output) => output.textContent?.replace(/\D/g, ''))).toEqual(['180000', '180000']);
    const other = [...section.querySelectorAll('button')].find((item) => item.textContent?.includes('other_amounts'));
    other?.click();
    fixture.detectChanges();
    expect(section.querySelector('#exciseAmount')).not.toBeNull();
    expect(section.querySelector('#taxToCost')).toBeNull();
    expect(section.querySelector('#taxProportional')).toBeNull();
  });

  it('sends the person to the supplier\'s record when what to withhold depends on it', () => {
    flushPickers();
    component.form.patchValue({ vendorId: 's1' });
    answerQuote(quoteOf({ openQuestion: 'SUPPLIER_NOT_CLASSIFIED' }));
    const link = fixture.nativeElement.querySelector('app-bill-tax-section a') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('/contacts/suppliers/s1/edit');
  });

  // The 606 asks which kind of income was withheld from, and stayed blank until month end.
  it('shows the kind of income the rule settles, lets it follow the purchase, and keeps a person\'s choice', () => {
    pack.set(
      testCountryPack({
        purchases: { ...DOMINICAN_TEST_PACK.purchases, fiscalAttributes: [purchaseField('purchaseCategory', ['02', '03']), purchaseField('isrRetentionType', ['01', '02', '03'])] },
      }),
    );
    fixture.detectChanges();
    flushPickers();
    const kind = () => component.form.get('fiscalAttributes.isrRetentionType');
    expect(answerQuote(quoteOf({ fiscalAttributes: { isrRetentionType: '02' } })).fiscalAttributes).toBeUndefined();
    expect(kind()?.value).toBe('02');

    component.form.get('fiscalAttributes.purchaseCategory')?.setValue('03');
    // What the rule settled is not repeated back as if somebody had said it.
    expect(answerQuote(quoteOf({ fiscalAttributes: { purchaseCategory: '03', isrRetentionType: '01' } })).fiscalAttributes).toEqual({ purchaseCategory: '03' });
    expect(kind()?.value).toBe('01');

    kind()?.setValue('03');
    expect(answerQuote(quoteOf({ fiscalAttributes: { purchaseCategory: '03', isrRetentionType: '03' } })).fiscalAttributes).toEqual({
      purchaseCategory: '03',
      isrRetentionType: '03',
    });
    expect(kind()?.value).toBe('03');
  });

  describe('the rate of each line (QA-11)', () => {
    it('starts a line at the usual rate, follows it while nobody chooses, and keeps what a person chose', () => {
      flushPickers();
      component.addLine();
      answerQuote();
      expect(component.lines.value.map((line: { taxRate: number }) => line.taxRate)).toEqual([0.18, 0.18]);

      component.lines.at(1).get('taxRate')?.setValue(0.16);
      component.lines.at(1).get('taxRate')?.markAsDirty();
      // A supplier abroad does not charge the market's tax: the usual rate is none.
      component.form.patchValue({ vendorId: 's1' });
      answerQuote(quoteOf({ usualTaxRate: 0 }));
      expect(component.lines.value.map((line: { taxRate: number }) => line.taxRate)).toEqual([0, 0.16]);
      answerQuote(quoteOf({ usualTaxRate: 0 }));
    });

    it('asks for the tax as one figure where the market has no rates to offer', () => {
      flushPickers();
      answerQuote(quoteOf({ taxRates: [], usualTaxRate: null, computedTaxAmount: null }));
      expect(fixture.nativeElement.querySelector('select[formcontrolname=taxRate]')).toBeNull();
      expect(fixture.nativeElement.querySelector('#taxAmount')).not.toBeNull();
    });
  });

  describe('who issues the document (QA-01)', () => {
    const issueMyself = () => {
      flushPickers();
      component.form.patchValue({ vendorId: 's1', date: '2026-12-01', dueDate: '2026-12-31', issuer: 'COMPANY' });
      component.lines.at(0).patchValue({ product: 'Plomería', quantity: 1, unitPrice: 10_000, taxRate: 0.18, expenseAccountId: 'a1' });
      fixture.detectChanges();
    };

    it('asks which one, and does not save until it is said', () => {
      issueMyself();
      const offered = [...fixture.nativeElement.querySelectorAll('#selfIssuedDocumentType option')].map((option) => (option as HTMLOptionElement).value);
      expect(offered).toEqual(['', 'E41', 'E43', 'E47']);
      expect(fixture.nativeElement.querySelector('#supplierFiscalNumber')).toBeNull();
      component.save();
      httpMock.expectNone(`${API}/accounts-payable`);
      expect(component.problems().map((problem) => problem.fieldId)).toEqual(['selfIssuedDocumentType']);
    });

    it('sends the document to issue and no number, not even one typed before', () => {
      issueMyself();
      component.form.patchValue({ supplierFiscalNumber: 'B0100000001', selfIssuedDocumentType: 'E41', serviceCharge: 50 });
      expect(answerQuote()).toMatchObject({ selfIssuedDocumentType: 'E41', serviceCharge: 0 });
      component.save();
      const body = httpMock.expectOne(`${API}/accounts-payable`);
      expect(body.request.body).toMatchObject({ selfIssuedDocumentType: 'E41', serviceCharge: 0 });
      expect(body.request.body.supplierFiscalNumber).toBeUndefined();
      body.flush({ id: 'bill-1' });
    });

    it('asks where a typed number of such a document came from', () => {
      flushPickers();
      component.form.patchValue({ vendorId: 's1', supplierFiscalNumber: 'B0100000001' });
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('#issuedElsewhere')).toBeNull();
      component.form.patchValue({ supplierFiscalNumber: 'e410000000007', issuedElsewhere: true });
      component.lines.at(0).patchValue({ product: 'Plomería', quantity: 1, unitPrice: 100, expenseAccountId: 'a1' });
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('#issuedElsewhere')).not.toBeNull();
      component.save();
      const request = httpMock.expectOne(`${API}/accounts-payable`);
      expect(request.request.body).toMatchObject({ supplierFiscalNumber: 'e410000000007', issuedElsewhere: true });
      request.flush({ id: 'bill-1' });
    });

    it('asks it too of a paper number, once the server says an electronic document was owed', () => {
      flushPickers();
      component.form.patchValue({ vendorId: 's1', supplierFiscalNumber: 'b1100000007' });
      component.lines.at(0).patchValue({ product: 'Plomería', quantity: 1, unitPrice: 100, expenseAccountId: 'a1' });
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('#issuedElsewhere')).toBeNull();
      component.save();
      const first = httpMock.expectOne(`${API}/accounts-payable`);
      expect(first.request.body.issuedElsewhere).toBeUndefined();
      first.flush({ messageKey: 'accounts_payable.self_issued_document_on_paper' }, { status: 400, statusText: 'Bad Request' });
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('#issuedElsewhere')).not.toBeNull();
      component.form.patchValue({ issuedElsewhere: true });
      component.save();
      const second = httpMock.expectOne(`${API}/accounts-payable`);
      expect(second.request.body).toMatchObject({ supplierFiscalNumber: 'b1100000007', issuedElsewhere: true });
      second.flush({ id: 'bill-1' });
    });

    it('is not asked in a market whose authority has no such document', () => {
      pack.set(testCountryPack({ purchases: { fiscalAttributes: [], selfIssuedDocuments: [] } }));
      fixture.detectChanges();
      flushPickers();
      expect(fixture.nativeElement.querySelector('#issuer')).toBeNull();
    });
  });

  describe('correcting a draft', () => {
    const draft = {
      id: 'b1',
      vendorId: 's1',
      status: 'DRAFT',
      date: '2026-12-01',
      dueDate: '2026-12-31',
      currencyCode: 'DOP',
      selfIssuedDocumentType: 'E41',
      supplierFiscalNumber: null,
      taxAmount: 900,
      taxWithheld: 900,
      incomeTaxWithheld: 750,
      total: 5_900,
      fiscalAttributes: { purchaseCategory: '09' },
      lines: [
        { id: 'l1', product: 'Pintura', quantity: 1, unitPrice: 5_000, total: 5_000, taxRate: 0.18, expenseAccountId: 'a1', nature: 'SERVICES' },
        { id: 'l2', product: 'Brochas', quantity: 2, unitPrice: 10, total: 20, taxRate: 0.16, expenseAccountId: 'a1', nature: 'SERVICES' },
      ],
    };
    const cells = (name: string) =>
      [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLInputElement>(`[formcontrolname=${name}]`)].map((input) => input.value);
    const open = (bill: object = draft) => {
      flushPickers();
      route.next(convertToParamMap({ id: 'b1' }));
      httpMock.expectOne(`${API}/accounts-payable/b1`).flush(bill);
      httpMock.match(`${API}/accounts-payable/b1/attachments`).forEach((request) => request.flush([]));
      fixture.detectChanges();
    };

    /** The row stayed on the empty line the page starts with: what was typed in it went nowhere. */
    it('shows the lines it has, takes what is typed in them, and keeps row and line together when one goes', () => {
      open();
      expect(cells('product')).toEqual(['Pintura', 'Brochas']);

      const price = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('[formcontrolname=unitPrice]');
      if (price) price.value = '6000';
      price?.dispatchEvent(new Event('input'));
      price?.dispatchEvent(new Event('change'));
      expect(component.lines.at(0).value.unitPrice).toBe(6_000);

      component.removeLine(0);
      fixture.detectChanges();
      expect(cells('product')).toEqual(['Brochas']);
      expect(component.lines.at(0).value.product).toBe('Brochas');
      answerQuote();
    });

    it('sends the lines, what is no longer said as said to be nothing, and no figure nobody took over', () => {
      open();
      answerQuote(quoteOf({ total: 5_920 }));
      component.form.patchValue({ issuer: 'SUPPLIER' });
      component.save();
      const request = httpMock.expectOne(`${API}/accounts-payable/b1`);
      expect(request.request.method).toBe('PATCH');
      expect(request.request.body).toMatchObject({
        selfIssuedDocumentType: null,
        supplierFiscalNumber: '',
        taxOverrideReason: null,
        withholdingOverrideReason: null,
      });
      expect(request.request.body.lines).toHaveLength(2);
      for (const figure of ['taxAmount', 'taxWithheld', 'incomeTaxWithheld']) expect(request.request.body[figure]).toBeUndefined();
      request.flush({ id: 'b1' });
    });

    it('keeps the exceptions it was recorded with, reasons included', () => {
      open({ ...draft, selfIssuedDocumentType: null, supplierFiscalNumber: 'B0100000001', taxAmount: 905, taxOverrideReason: 'Redondeo', withholdingOverrideReason: 'Exento', taxWithheld: 0, incomeTaxWithheld: 0 });
      expect(answerQuote()).toMatchObject({ taxAmount: 905, taxOverrideReason: 'Redondeo', taxWithheld: 0, incomeTaxWithheld: 0, withholdingOverrideReason: 'Exento' });
    });
  });

  it('will not save a document with nothing on it', () => {
    flushPickers();
    expect(component.canSave()).toBe(false);
  });

  /**
   * A bill read from the supplier's document is a suggestion. It fills only what nobody has typed,
   * writes nothing that failed its market's check (a document number of the wrong shape), and the
   * file goes with the bill as its evidence.
   */
  it('fills untouched fields from a read document, keeps the person\'s own, and saves the file with the bill', () => {
    flushPickers();
    component.form.get('date')?.setValue('2026-10-02');
    component.form.get('date')?.markAsDirty();

    const capture = {
      attachment: { id: 'att-1', fileName: 'factura.jpg', mimeType: 'image/jpeg' },
      market: { countryCode: 'DO', generic: false, documentKind: 'NCF' },
      documentKind: 'invoice',
      supplier: { match: { id: 's1', name: 'Suplidora del Caribe', taxId: '131246753' }, name: 'Suplidora', taxId: '131246753', taxIdValid: true, registry: null },
      bill: {
        supplierFiscalNumber: 'B01-123',
        modifiedSupplierFiscalNumber: null,
        date: '2026-10-01',
        dueDate: '2026-10-31',
        currencyCode: 'DOP',
        paymentMethodCode: null,
        fiscalAttributes: { purchaseCategory: '06' },
        taxAmount: 180,
        serviceCharge: null,
        subtotal: 1000,
        total: 1180,
      },
      lines: [{ description: 'Café', quantity: 4, unitPrice: 250, total: 1000, productId: null, expenseAccountId: 'a1', matchedBy: 'history' }],
      checks: {
        supplierDocument: { status: 'invalid', error: 'format', type: null, warnings: [] },
        arithmetic: [],
        duplicateBillId: null,
        sameFileBillId: null,
        otherBuyerTaxId: '101234563',
      },
      confidence: { supplier: 0.9, document: 0.4, dates: 0.9, amounts: 0.9, lines: 0.8 },
    };
    (component as any).keepAttachment({ ...capture.attachment, vendorBillId: null, fileSize: 10, createdAt: '' });
    component.capture.set(capture as any);
    (component as any).applyCapture(capture);

    expect(component.form.get('vendorId')?.value).toBe('s1');
    expect(component.form.get('date')?.value).toBe('2026-10-02'); // typed by the person: kept
    expect(component.form.get('dueDate')?.value).toBe('2026-10-31');
    expect(component.form.get('supplierFiscalNumber')?.value).toBe(''); // failed its check: not written in
    expect(component.captureNotes().map((note) => note.key)).toContain('accounts_payable.capture.document_error.format');
    expect(component.captureNotes()).toContainEqual({ key: 'accounts_payable.capture.other_buyer', params: { taxId: '101234563' }, tone: 'warning' });
    // A code the market does ask for is filled in, under the market's own key.
    expect(component.form.get('fiscalAttributes')?.get('purchaseCategory')?.value).toBe('06');
    expect(component.confidenceOf('vendorId')).toBe(0.9);
    expect(component.confidenceOf('date')).toBeNull();
    expect(component.totals().total).toBe(1180);

    // 180 on 1,000 is one rate on every line: once the rates in force are known, the lines say it.
    answerQuote(quoteOf({ subtotal: 1000, taxAmount: 180, computedTaxAmount: null, total: 1180 }));
    expect(component.form.value).toMatchObject({ taxStated: false, taxAmount: null });
    expect(component.lines.at(0).value.taxRate).toBe(0.18);

    component.save();
    const request = httpMock.expectOne(`${API}/accounts-payable`);
    expect(request.request.body.attachmentIds).toEqual(['att-1']);
    expect(request.request.body.lines[0]).toMatchObject({ product: 'Café', quantity: 4, unitPrice: 250, expenseAccountId: 'a1' });
    request.flush({ id: 'bill-1' });
  });

  /**
   * A supplier's e-CF the receptor accepted: the server reads the signed document, and the form is
   * filled from it as from an uploaded one — the excise it states included — with the XML kept.
   */
  it('fills the form from a received electronic document and keeps its XML', () => {
    flushPickers();
    (component as any).prefillFromReceived('r-1');
    const request = httpMock.expectOne(`${API}/accounts-payable/received-documents/r-1/suggestion`);
    expect(request.request.method).toBe('POST');
    request.flush({
      attachment: { id: 'att-x', fileName: 'E310000000124.xml', mimeType: 'application/xml' },
      market: { countryCode: 'DO', generic: false, documentKind: 'NCF' },
      documentKind: 'invoice',
      supplier: { match: { id: 's1', name: 'Suplidora del Caribe', taxId: '130862346' }, name: 'Suplidora', taxId: '130862346', taxIdValid: true, registry: null },
      bill: {
        supplierFiscalNumber: 'E310000000124',
        modifiedSupplierFiscalNumber: null,
        date: '2026-09-05',
        dueDate: null,
        currencyCode: 'DOP',
        paymentMethodCode: null,
        fiscalAttributes: {},
        taxAmount: 180,
        serviceCharge: null,
        exciseAmount: 100,
        otherTaxes: null,
        subtotal: 1000,
        total: 1280,
      },
      lines: [{ description: 'Bebida', quantity: 1, unitPrice: 1000, total: 1000, productId: null, expenseAccountId: 'a1', matchedBy: 'history' }],
      checks: { supplierDocument: { status: 'ok', error: null, type: 'E31', warnings: [] }, arithmetic: [], duplicateBillId: null, sameFileBillId: null },
      confidence: { supplier: 1, document: 1, dates: 1, amounts: 1, lines: 1 },
    });

    expect(component.form.get('vendorId')?.value).toBe('s1');
    expect(component.form.get('supplierFiscalNumber')?.value).toBe('E310000000124');
    expect(component.form.get('date')?.value).toBe('2026-09-05');
    expect(component.form.get('exciseAmount')?.value).toBe(100);
    expect(component.attachments().map((attachment) => attachment.id)).toEqual(['att-x']);
  });

  /** «Registrar factura» from a received e-CF: the bill comes out whole, not just its header (QA-17). */
  describe('a bill from the supplier’s electronic document (QA-17)', () => {
    const received = (overrides: { bill?: object; lines?: object[] } = {}) => ({
      attachment: { id: 'att-x', fileName: 'E310000000101.xml', mimeType: 'application/xml' },
      source: 'ELECTRONIC_DOCUMENT',
      market: { countryCode: 'DO', generic: false, documentKind: 'NCF' },
      documentKind: 'invoice',
      supplier: {
        match: null,
        name: 'Otra Empresa SRL',
        taxId: '101010632',
        taxIdValid: true,
        registry: null,
        contact: { address: 'Av. Lincoln 500', email: 'fe@otra.example', phone: null },
      },
      bill: {
        supplierFiscalNumber: 'E310000000101',
        modifiedSupplierFiscalNumber: null,
        date: '2026-12-19',
        dueDate: '2027-01-18',
        currencyCode: 'DOP',
        paymentMethodCode: '04',
        fiscalAttributes: {},
        taxAmount: 2700,
        serviceCharge: null,
        subtotal: 15000,
        total: 17700,
        ...overrides.bill,
      },
      lines: overrides.lines ?? [
        { description: 'Mantenimiento de servidores', quantity: 1, unitPrice: 15000, total: 15000, taxRate: 0.18, nature: 'SERVICES', productId: null, expenseAccountId: null, matchedBy: null },
      ],
      checks: { supplierDocument: { status: 'ok', error: null, type: 'E31', warnings: [] }, arithmetic: [], duplicateBillId: null, sameFileBillId: null },
      confidence: { supplier: 1, document: 1, dates: 1, amounts: 1, lines: 1 },
    });
    const receive = (overrides: Parameters<typeof received>[0] = {}) => {
      flushPickers();
      (component as any).prefillFromReceived('r-1');
      httpMock.expectOne(`${API}/accounts-payable/received-documents/r-1/suggestion`).flush(received(overrides));
      fixture.detectChanges();
    };
    const page = () => fixture.nativeElement as HTMLElement;

    it('shows its lines, with their rate and nature, and no «AI» on what nobody inferred', () => {
      receive();
      expect(page().querySelector<HTMLInputElement>('[formcontrolname="product"]')?.value).toBe('Mantenimiento de servidores');
      expect(component.lines.at(0).value).toMatchObject({ quantity: 1, unitPrice: 15000, taxRate: 0.18, nature: 'SERVICES' });
      expect(component.form.value).toMatchObject({ taxStated: false, taxAmount: null });
      const badges = [...page().querySelectorAll('app-reading-badge span')].map((badge) => badge.textContent?.trim());
      expect(badges.length).toBeGreaterThan(0);
      expect(new Set(badges)).toEqual(new Set(['accounts_payable.capture.document_badge']));
    });

    // A company without AI attached the XML and typed the bill anyway: nothing in it needs a model.
    it('fills the form from the XML attached where there is no AI, and only keeps a photo', () => {
      flushPickers();
      fixture.detectChanges();
      expect(page().textContent).toContain('accounts_payable.capture.intro_attach_electronic');
      const choose = (name: string) => component.onDocumentSelected({ target: { files: [new File(['x'], name)], value: name } } as never);
      const kept = (id: string, fileName: string) => ({ id, vendorBillId: null, fileName, mimeType: 'x', fileSize: 1, createdAt: '' });

      choose('recibo.jpg');
      httpMock.expectOne(`${API}/accounts-payable/attachments`).flush({ ...kept('att-j', 'recibo.jpg'), reading: null });
      expect(component.capture()).toBeNull();
      expect(component.form.get('supplierFiscalNumber')?.value).toBe('');

      choose('E310000000101.xml');
      const reading = received();
      httpMock
        .expectOne(`${API}/accounts-payable/attachments`)
        .flush({ ...kept('att-x', 'E310000000101.xml'), reading: { ...reading, checks: { ...reading.checks, otherBuyerTaxId: '101234563' } } });
      expect(component.form.get('supplierFiscalNumber')?.value).toBe('E310000000101');
      expect(component.lines.at(0).value).toMatchObject({ quantity: 1, unitPrice: 15000, taxRate: 0.18, nature: 'SERVICES' });
      expect(component.captureNotes().map((note) => note.key)).toContain('accounts_payable.capture.other_buyer');
      expect(component.attachments()).toEqual([kept('att-j', 'recibo.jpg'), kept('att-x', 'E310000000101.xml')]);
    });

    const createButton = () => [...page().querySelectorAll('button')].find((item) => item.textContent?.includes('accounts_payable.capture.create_supplier'));

    it('offers no supplier to create to who may not create one', () => {
      receive();
      expect(page().textContent).toContain('accounts_payable.capture.supplier_unknown');
      expect(createButton()).toBeUndefined();
    });

    it('creates the supplier from what the document says and chooses it, without leaving the bill', () => {
      jest.spyOn(TestBed.inject(AuthService), 'hasPermissions').mockImplementation((needed) => needed.every((one) => one === 'suppliers:create'));
      receive();
      createButton()?.click();
      const request = httpMock.expectOne((r) => r.url === `${API}/suppliers` && r.method === 'POST');
      expect(request.request.body).toEqual({ name: 'Otra Empresa SRL', taxId: '101010632', address: 'Av. Lincoln 500', email: 'fe@otra.example' });
      const created = { id: 's9', name: 'Otra Empresa SRL', taxId: '101010632' };
      request.flush(created);
      fixture.detectChanges();
      // The picker shows its name and the form reads its payment term (ARQ-11): both ask for it.
      const readers = httpMock.match(`${API}/suppliers/s9`);
      expect(readers.length).toBeGreaterThan(0);
      readers.forEach((r) => r.flush(created));
      expect(component.form.get('vendorId')?.value).toBe('s9');
      expect(component.newSupplier()).toBeNull();
      expect(component.lines.at(0).value.product).toBe('Mantenimiento de servidores');
    });

    it('keeps the tax the supplier declared when an excise is inside its base, and says why', () => {
      receive({ bill: { taxAmount: 198, exciseAmount: 100, subtotal: 1000, total: 1298 }, lines: [{ ...received().lines[0], unitPrice: 1000, total: 1000 }] });
      expect(component.form.value).toMatchObject({ taxStated: true, taxAmount: 198, taxOverrideReason: 'accounts_payable.capture.tax_as_stated' });
    });

    it('says a discount over the whole document is already in its lines', () => {
      receive({ bill: { documentAdjustment: -100 } });
      expect(component.captureNotes()).toContainEqual({ key: 'accounts_payable.capture.document_discount', params: { amount: 100 }, tone: 'info' });
    });
  });

  /**
   * AP-03: a bill the server takes for a probable duplicate (same supplier, date and total, nothing
   * to tell them apart) is asked about, not refused — and the confirmed retry is the same form,
   * under the same idempotency key, so a double click on «Registrar» still records one bill.
   */
  it('asks before recording a probable duplicate, and resends from the same form', async () => {
    const confirm = jest.spyOn(TestBed.inject(DialogService), 'confirm').mockResolvedValue(true);
    flushPickers();
    component.form.patchValue({ vendorId: 's1', date: '2026-03-15', dueDate: '2026-04-15', supplierInvoiceNumber: '' });
    component.lines.at(0).patchValue({ product: 'Hosting', quantity: 1, unitPrice: 100, expenseAccountId: 'a1' });

    component.save();
    const first = httpMock.expectOne(`${API}/accounts-payable`);
    const key = first.request.headers.get('Idempotency-Key');
    expect(key).toBeTruthy();
    expect(first.request.body.allowPossibleDuplicate).toBeUndefined();
    first.flush(
      { messageKey: 'accounts_payable.possible_duplicate_bill', params: { supplier: 'S', date: '2026-03-15', total: 100 } },
      { status: 409, statusText: 'Conflict' },
    );
    await Promise.resolve();
    await Promise.resolve();

    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ message: 'accounts_payable.possible_duplicate_bill' }));
    const second = httpMock.expectOne(`${API}/accounts-payable`);
    expect(second.request.body.allowPossibleDuplicate).toBe(true);
    expect(second.request.headers.get('Idempotency-Key')).toBe(key);
    second.flush({ id: 'bill-1' });
  });

  it('sends the supplier invoice number where the market asks for it apart', () => {
    flushPickers();
    component.form.patchValue({ vendorId: 's1', date: '2026-03-15', dueDate: '2026-04-15', supplierInvoiceNumber: ' FAC-0123 ' });
    component.lines.at(0).patchValue({ product: 'Hosting', quantity: 1, unitPrice: 100, expenseAccountId: 'a1' });
    component.save();
    const request = httpMock.expectOne(`${API}/accounts-payable`);
    expect(request.request.body.supplierInvoiceNumber).toBe('FAC-0123');
    request.flush({ id: 'bill-1' });
  });
  /**
   * ARQ-11: the form was born with due date = today and always sent it, so the supplier's term
   * never applied from this screen. Now the date follows the supplier's term until one is typed,
   * and the term travels to the server, which computes the dates the bill keeps.
   */
  describe('the due date (ARQ-11)', () => {
    it("follows the supplier's term and sends the term, not a date", () => {
      flushPickers();
      component.form.patchValue({ date: '2026-03-15' });
      expect(component.form.get('dueDate')?.value).toBe('2026-03-15'); // company default: NET00

      component.form.patchValue({ vendorId: 's1' });
      // The picker resolves the name and the form reads the term: both ask for the same record.
      httpMock.match(`${API}/suppliers/s1`).forEach((r) => r.flush({ ...suppliers[0], paymentTermId: 't-30' }));
      expect(component.form.get('dueDate')?.value).toBe('2026-04-14');

      component.lines.at(0).patchValue({ product: 'Hosting', quantity: 1, unitPrice: 100, expenseAccountId: 'a1' });
      component.save();
      const request = httpMock.expectOne(`${API}/accounts-payable`);
      expect(request.request.body.dueDate).toBeUndefined();
      expect(request.request.body.paymentTermId).toBeUndefined(); // the supplier's: the server resolves it
      request.flush({ id: 'bill-1' });
    });

    it('sends a term chosen on the bill', () => {
      flushPickers();
      component.form.patchValue({ vendorId: 's1', date: '2026-03-15', paymentTermId: 't-30' });
      expect(component.form.get('dueDate')?.value).toBe('2026-04-14');
      component.lines.at(0).patchValue({ product: 'Hosting', quantity: 1, unitPrice: 100, expenseAccountId: 'a1' });
      component.save();
      const request = httpMock.expectOne(`${API}/accounts-payable`);
      expect(request.request.body.paymentTermId).toBe('t-30');
      expect(request.request.body.dueDate).toBeUndefined();
      request.flush({ id: 'bill-1' });
    });

    it('keeps a typed date and sends it alone, without a term', () => {
      flushPickers();
      component.form.patchValue({ vendorId: 's1', date: '2026-03-15', paymentTermId: 't-30' });
      component.form.patchValue({ dueDate: '2026-05-01' });
      expect(component.form.get('paymentTermId')?.value).toBeNull();
      component.form.patchValue({ date: '2026-03-20' }); // moving the issue date does not move it
      expect(component.form.get('dueDate')?.value).toBe('2026-05-01');
      component.lines.at(0).patchValue({ product: 'Hosting', quantity: 1, unitPrice: 100, expenseAccountId: 'a1' });
      component.save();
      const request = httpMock.expectOne(`${API}/accounts-payable`);
      expect(request.request.body.dueDate).toBe('2026-05-01');
      expect(request.request.body.paymentTermId).toBeUndefined();
      request.flush({ id: 'bill-1' });
    });
  });
});
