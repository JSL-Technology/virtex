import { provideTestBranches } from '../../../core/tenancy/branches.service.testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { CustomerReceiptFormPage } from './form.page';
import { environment } from '../../../../environments/environment';
import { shownInRows, typeInRow } from '../../../shared/forms/form-rows.testing';

/**
 * The page it replaces had four fields and a save method whose body was a `console.log` saying the
 * feature was not connected. What matters now: it posts, it carries the withholdings that settle a
 * receivable without cash arriving, and the currency follows the account rather than the user —
 * the server refuses a receipt whose currency the account cannot receive.
 */
describe('CustomerReceiptFormPage', () => {
  let fixture: ComponentFixture<CustomerReceiptFormPage>;
  let component: CustomerReceiptFormPage;
  let httpMock: HttpTestingController;

  const API = environment.apiUrl;

  const bankAccounts = [
    {
      id: 'b1',
      name: 'Popular corriente',
      bankName: null,
      accountNumber: null,
      iban: null,
      swiftBic: null,
      accountType: 'CHECKING' as const,
      currencyCode: 'DOP',
      glAccountId: 'gl1',
      openingBalance: 0,
      openingDate: null,
      isActive: true,
      notes: null,
    },
    {
      id: 'b2',
      name: 'Reservas USD',
      bankName: null,
      accountNumber: null,
      iban: null,
      swiftBic: null,
      accountType: 'SAVINGS' as const,
      currencyCode: 'USD',
      glAccountId: 'gl2',
      openingBalance: 0,
      openingDate: null,
      isActive: true,
      notes: null,
    },
  ];

  const invoice = {
    id: 'i1',
    invoiceNumber: 'FAC-001',
    customerId: 'c1',
    balance: 11_800,
    currencyCode: 'DOP',
    status: 'Pending',
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [CustomerReceiptFormPage],
      providers: [
        provideTestBranches(),provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    }).compileComponents();

    fixture = TestBed.createComponent(CustomerReceiptFormPage);
    component = fixture.componentInstance;
    httpMock = TestBed.inject(HttpTestingController);
    fixture.detectChanges();

    //  Ya no se pide la cartera entera al abrir: el selector de cliente busca en el servidor
    //  cuando el usuario teclea. Las cuentas bancarias sí, porque son una lista corta y cerrada.
    httpMock.expectOne((c) => c.url === `${API}/treasury/bank-accounts`).flush(bankAccounts);
    fixture.detectChanges();
  });

  /**
   * Selecting a customer loads two things: what they still owe, and what they have already paid
   * ahead. `advances` defaults to nothing on account, which is the ordinary case.
   */
  const pickCustomer = (advances: { currencyCode: string; amount: number; baseAmount: number }[] = []) => {
    //  Como en pantalla: el selector escribe el id en el control y avisa con el registro. El
    //  campo pide entonces el nombre del cliente, que es lo que muestra mientras no se busque.
    component.form.patchValue({ customerId: 'c1' });
    fixture.detectChanges();
    httpMock.expectOne((c) => c.url === `${API}/customers/c1`).flush({ id: 'c1', name: 'Cliente' });
    component.onCustomerChange('c1');
    httpMock.expectOne((c) => c.url === `${API}/invoices`).flush({
      items: [
        invoice,
        { ...invoice, id: 'i2', balance: 0 },
        // A draft is not a receivable: it has a balance but the server refuses a receipt against
        // it, so the picker must not offer it.
        { ...invoice, id: 'i3', status: 'Draft' },
      ],
      total: 3,
      page: 1,
      limit: 200,
      pages: 1,
    });
    httpMock
      .expectOne((c) => c.url === `${API}/customer-payments/advances/c1`)
      .flush(advances);
  };

  it('takes the currency from the bank account, not the user', () => {
    expect(component.form.value.currencyCode).toBe('DOP');
    //  El selector entrega el registro elegido, no su id: la moneda se lee de la cuenta.
    component.onBankAccountChange(component.activeBankAccounts().find((a) => a.id === 'b2')!);
    expect(component.form.value.currencyCode).toBe('USD');
    httpMock.verify();
  });

  it('offers only invoices that still owe something and can actually be collected', () => {
    pickCustomer();
    expect(component.openInvoices().map((i) => i.id)).toEqual(['i1']);
    httpMock.verify();
  });

  // QA M-07: a 5,000 invoice added to a 3,640 receipt applied 5,000 and showed «No aplicado −1,360».
  it('applies what is left of the money received, not the whole balance', () => {
    pickCustomer();
    component.form.patchValue({ amountReceived: 3_640 });
    component.addInvoice(component.openInvoices()[0]);

    expect(component.lines.at(0).value.amount).toBe(3_640);
    expect(component.totals().unapplied).toBe(0);
    httpMock.verify();
  });

  it('applies the whole balance while nothing received has been entered', () => {
    pickCustomer();
    component.addInvoice(component.openInvoices()[0]);
    expect(component.lines.at(0).value.amount).toBe(11_800);
    httpMock.verify();
  });

  it('settles an invoice from an advance, with no cash received', () => {
    pickCustomer([{ currencyCode: 'DOP', amount: 20_000, baseAmount: 20_000 }]);
    component.addInvoice(component.openInvoices()[0]);
    component.lines.at(0).patchValue({ amount: 11_800 });
    component.form.patchValue({ customerId: 'c1', amountReceived: 0 });
    component.applyFullAdvance();

    expect(component.availableAdvance()).toBe(20_000);
    expect(component.form.value.advanceApplied).toBe(11_800);
    expect(component.totals().unapplied).toBe(0);

    component.save();
    const request = httpMock.expectOne((c) => c.url === `${API}/customer-payments`);
    expect(request.request.body).toMatchObject({ amountReceived: 0, advanceApplied: 11_800 });
    request.flush({ id: 'r2' });
    httpMock.verify();
  });

  it('refuses a draw larger than what the customer holds on account', () => {
    pickCustomer([{ currencyCode: 'DOP', amount: 500, baseAmount: 500 }]);
    component.addInvoice(component.openInvoices()[0]);
    component.lines.at(0).patchValue({ amount: 11_800 });
    component.form.patchValue({ customerId: 'c1', amountReceived: 0, advanceApplied: 11_800 });

    component.save();
    httpMock.expectNone((c) => c.url === `${API}/customer-payments`);
    httpMock.verify();
  });

  it('refuses a receipt funded by neither cash nor an advance', () => {
    pickCustomer();
    component.form.patchValue({ customerId: 'c1', amountReceived: 0 });

    component.save();
    httpMock.expectNone((c) => c.url === `${API}/customer-payments`);
    httpMock.verify();
  });

  // H-09: la fila mostraba el primer dígito tecleado y lo que se corregía en ella no se enviaba.
  it('shows what it applies as the amount received is typed, and sends what is corrected in the row', () => {
    pickCustomer();
    for (const typed of ['3', '30', '300']) {
      component.form.patchValue({ amountReceived: Number(typed) });
      fixture.detectChanges();
    }
    expect(component.lines.value.map((line: { amount: number }) => line.amount)).toEqual([300]);
    expect(shownInRows(fixture, 'amount')).toEqual(['300']);

    typeInRow(fixture, 'amount', 0, '250');
    expect(component.lines.at(0).value.amount).toBe(250);
    httpMock.verify();
  });

  it('counts withholding as settling the invoice, not as cash', () => {
    pickCustomer();
    component.addInvoice(component.openInvoices()[0]);
    component.lines.at(0).patchValue({ amount: 10_000, taxWithheld: 1_800 });

    // 10,000 arrives, 1,800 the customer paid to the authority on our behalf: 11,800 settled.
    expect(component.settledBy(component.lines.at(0).value)).toBe(11_800);
    httpMock.verify();
  });

  it('posts the receipt with its lines', () => {
    pickCustomer();
    component.addInvoice(component.openInvoices()[0]);
    component.lines.at(0).patchValue({ amount: 10_000, taxWithheld: 1_800 });
    component.form.patchValue({ customerId: 'c1', amountReceived: 10_000 });

    component.save();
    const request = httpMock.expectOne((c) => c.url === `${API}/customer-payments`);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toMatchObject({
      customerId: 'c1',
      bankAccountId: 'b1',
      currencyCode: 'DOP',
      amountReceived: 10_000,
    });
    expect(request.request.body.lines[0]).toMatchObject({
      invoiceId: 'i1',
      amount: 10_000,
      taxWithheld: 1_800,
    });
    request.flush({ id: 'r1' });
    httpMock.verify();
  });

  // FU-34: the form said CHEQUE, a word no other document uses, and the State's withholding could not be declared.
  it('says how it was paid in the words every other document uses', () => {
    pickCustomer();
    component.form.patchValue({ customerId: 'c1', amountReceived: 500 });
    const select: HTMLSelectElement = fixture.nativeElement.querySelector('vx-payment-method select');
    select.selectedIndex = [...select.options].findIndex((option) => option.textContent?.includes('CHECK'));
    select.dispatchEvent(new Event('change'));

    component.save();
    const request = httpMock.expectOne((c) => c.url === `${API}/customer-payments`);
    expect(request.request.body).toMatchObject({ paymentMethod: 'CHECK' });
    expect(request.request.body.paymentMethodCode).toBeUndefined();
    request.flush({ id: 'r3' });
    httpMock.verify();
  });

  it('carries an overpayment as unapplied rather than refusing it', () => {
    pickCustomer();
    component.addInvoice(component.openInvoices()[0]);
    component.lines.at(0).patchValue({ amount: 5_000 });
    component.form.patchValue({ customerId: 'c1', amountReceived: 8_000 });

    // A customer paying ahead had nowhere to be recorded before; the difference is a credit.
    expect(component.totals().unapplied).toBe(3_000);
    httpMock.verify();
  });

  it('refuses to post when more is applied than was received', () => {
    pickCustomer();
    component.addInvoice(component.openInvoices()[0]);
    component.lines.at(0).patchValue({ amount: 11_800 });
    component.form.patchValue({ customerId: 'c1', amountReceived: 1_000 });

    component.save();
    httpMock.expectNone((c) => c.url === `${API}/customer-payments`);
    httpMock.verify();
  });
});
