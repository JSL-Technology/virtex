import { of } from 'rxjs';
import { FormGroup } from '@angular/forms';
import { provideTestCountryPack } from '../../../core/api/country-pack.service.testing';
import { PaymentMethodsService } from '../../../core/api/payment-methods.service';
import { provideTestBranches } from '../../../core/tenancy/branches.service.testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { LocaleStore, TranslateModule } from '@virtex/shared/ui-i18n';
import { VendorBillFormPage } from './form.page';
import { DialogService } from '../../../core/services/dialog.service';
import { environment } from '../../../../environments/environment';
import { removeRow, shownInRows, typeInRow } from '../../../shared/forms/form-rows.testing';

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

  const paymentMethods = [{ code: '03', name: 'Cheque', nameTranslations: { es: 'Cheque', en: 'Cheque QA' } }];

  const flushPickers = () => {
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

  /**
   * Los dos selectores piden el nombre del registro cuyo id acaba de entrar en el control, que es
   * lo que muestran mientras el usuario no busque. Un test que rellena el formulario a mano
   * dispara lo mismo que la pantalla, así que aquí se responde igual.
   */
  const flushResolvedPickers = () => {
    httpMock.match((r) => r.url === `${API}/suppliers/s1`).forEach((r) => r.flush(suppliers[0]));
    httpMock
      .match((r) => r.url === `${API}/chart-of-accounts/a1`)
      .forEach((r) => r.flush(accounts[0]));
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [VendorBillFormPage],
      providers: [
        provideTestCountryPack(),
        { provide: PaymentMethodsService, useValue: { active: () => of(paymentMethods), list: () => of(paymentMethods) } },
        provideTestBranches(),provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    }).compileComponents();

    fixture = TestBed.createComponent(VendorBillFormPage);
    component = fixture.componentInstance;
    httpMock = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
  });

  afterEach(() => {
    flushResolvedPickers();
    httpMock.verify();
  });

  it('ofrece la forma de pago en el idioma de quien lee, no solo en el del libro (V-23)', () => {
    // The row was typed without its translations, so the template asked for a field that was always
    // undefined and nothing said so until the templates were compiled in strict mode.
    flushPickers();
    const locale = TestBed.inject(LocaleStore);
    locale.setTenantContext({ booksLanguage: 'es' } as Parameters<LocaleStore['setTenantContext']>[0]);
    locale.setLanguage('en');
    fixture.detectChanges();
    const options = [...(fixture.nativeElement as HTMLElement).querySelectorAll('option')].map((option) => option.textContent?.trim());
    expect(options).toContain('03 — Cheque QA');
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

  it('sends the document total the server will compute for itself', () => {
    flushPickers();

    component.form.patchValue({
      vendorId: 's1',
      date: '2026-03-15',
      dueDate: '2026-04-15',
      taxAmount: 1800,
      serviceCharge: 1000,
    });
    component.lines.at(0).patchValue({
      product: 'Comida',
      quantity: 1,
      unitPrice: 10_000,
      expenseAccountId: 'a1',
    });

    component.save();

    const request = httpMock.expectOne(`${API}/accounts-payable`);
    // subtotal 10 000 + tax 1 800 + service charge 1 000. The server recomputes this and rejects
    // the request if the two disagree, so a client that guesses differently fails loudly.
    expect(request.request.body.total).toBe(12_800);
    request.flush({ id: 'bill-1' });
  });

  it('carries the fiscal breakdown the ledger entry is posted from', () => {
    flushPickers();

    component.form.patchValue({
      vendorId: 's1',
      date: '2026-03-15',
      dueDate: '2026-04-15',
      taxAmount: 1800,
      taxWithheld: 540,
      incomeTaxWithheld: 1000,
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

  it('shows what the supplier is owed after withholding', () => {
    flushPickers();

    component.form.patchValue({
      vendorId: 's1',
      taxAmount: 1800,
      taxWithheld: 540,
      incomeTaxWithheld: 1000,
    });
    component.lines.at(0).patchValue({
      product: 'Honorarios',
      quantity: 1,
      unitPrice: 10_000,
      expenseAccountId: 'a1',
    });

    const totals = component.totals();
    expect(totals.total).toBe(11_800);
    expect(totals.withheld).toBe(1540);
    expect(totals.payable).toBe(10_260);
  });

  // H-09: la fila visible seguía atada a la línea en blanco con la que se abre el formulario.
  it('shows what the purchase order brought, and sends what is corrected in the row', () => {
    flushPickers();
    (component as any).prefillFromPurchaseOrder('po-1');
    httpMock.expectOne(`${API}/procurement/orders/po-1`).flush({
      id: 'po-1',
      number: 'PO-2026-000001',
      supplierId: 's1',
      currencyCode: 'DOP',
      lines: [
        { id: 'l1', productId: 'p1', description: 'Café molido', quantity: 4, receivedQuantity: 4, billedQuantity: 0, unitPrice: 200, taxRate: 0 },
      ],
    });
    fixture.detectChanges();

    expect(shownInRows(fixture, 'product')).toEqual(['Café molido']);
    expect(shownInRows(fixture, 'quantity')).toEqual(['4']);
    expect(shownInRows(fixture, 'unitPrice')).toEqual(['200']);

    typeInRow(fixture, 'quantity', 0, '3');
    typeInRow(fixture, 'unitPrice', 0, '150');
    component.save();

    const request = httpMock.expectOne((r) => r.method === 'POST' && r.url === `${API}/accounts-payable`);
    expect(request.request.body.lines[0]).toMatchObject({ product: 'Café molido', quantity: 3, unitPrice: 150 });
    request.flush({ id: 'b1' });
  });

  it('takes away the line it was asked to, on screen as well as in the document', () => {
    flushPickers();
    component.addLine();
    component.addLine();
    fixture.detectChanges();
    ['A', 'B', 'C'].forEach((name, row) => typeInRow(fixture, 'product', row, name));

    removeRow(fixture, 'product', 1);

    expect(component.lines.value.map((line: { product: string }) => line.product)).toEqual(['A', 'C']);
    expect(shownInRows(fixture, 'product')).toEqual(['A', 'C']);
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
    // A code the market does ask for is filled in, under the market's own key.
    expect(component.form.get('fiscalAttributes')?.get('purchaseCategory')?.value).toBe('06');
    expect(component.confidenceOf('vendorId')).toBe(0.9);
    expect(component.confidenceOf('date')).toBeNull();
    expect(component.totals().total).toBe(1180);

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
});
