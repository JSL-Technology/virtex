import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { TranslateModule } from '@virtex/shared/ui-i18n';
import { BankAccountFormPage } from './bank-account-form.page';
import { environment } from '../../../../../environments/environment';
import { NotificationService } from '../../../../core/services/notification';
import { provideTranslateService } from '@ngx-translate/core';
import type { AccountChoice } from '@virtex/shared/types';
import type { RecordChoices } from '../../../../shared/choices';
import { ChoicesDouble, accountChoice, provideChoices } from '../../../../../testing/choices';

/**
 * Nothing could create a bank account, and every settlement route depends on one. The assertions
 * that matter: the ledger account is asked for among the money ones in the account's currency, and
 * the two fields the server refuses to change are not offered for change either.
 */
describe('BankAccountFormPage', () => {
  let fixture: ComponentFixture<BankAccountFormPage>;
  let component: BankAccountFormPage;
  let httpMock: HttpTestingController;

  const API = environment.apiUrl;

  const bank = accountChoice('gl1', { code: '1102', name: { es: 'Banco' }, type: 'ASSET' });
  /** Kept in dollars, it takes no other currency. */
  const dollars = accountChoice('gl5', { code: '1103', name: { es: 'Banco en dólares' }, type: 'ASSET', currency: 'USD' });
  const opening = accountChoice('eq1', { code: '3901', name: { es: 'Apertura' }, type: 'EQUITY' });
  let choices: ChoicesDouble;

  const banks = [
    { id: 'bank-1', name: 'Banco Popular Dominicano', swiftBic: 'BPDODOSX', countryCode: 'DO', localCode: null, isActive: true },
    { id: 'bank-2', name: 'Banco Cerrado', swiftBic: null, countryCode: 'DO', localCode: null, isActive: false },
  ];

  const build = async (id: string | null, accounts = [bank, dollars]) => {
    choices = new ChoicesDouble({ accounts });
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [BankAccountFormPage],
      providers: [
        provideTranslateService(),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideChoices(choices),
        {
          provide: NotificationService,
          useValue: { showSuccess: jest.fn(), showError: jest.fn(), showHttpError: jest.fn() },
        },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: new Map([['id', id]]) } },
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(BankAccountFormPage);
    component = fixture.componentInstance;
    httpMock = TestBed.inject(HttpTestingController);
    fixture.detectChanges();

    httpMock.expectOne((c) => c.url === `${API}/currencies`).flush([{ code: 'DOP' }, { code: 'USD' }]);
    httpMock.expectOne((c) => c.url === `${API}/treasury/banks`).flush(banks);
    // The new-account form starts in the tenant's base currency, which the cash position states.
    httpMock
      .match((c) => c.url === `${API}/treasury/cash-position`)
      .forEach((r) => r.flush({ baseCurrency: 'DOP', accounts: [] }));
  };

  it('names the institution from the bank catalogue, as the server will', async () => {
    await build(null);
    component.form.get('bankId')?.setValue('bank-1');

    expect(component.form.get('bankName')?.value).toBe('Banco Popular Dominicano');
    expect(component.form.get('bankName')?.disabled).toBe(true);
    expect(component.form.get('swiftBic')?.value).toBe('BPDODOSX');

    component.form.patchValue({ name: 'Popular corriente', accountType: 'CHECKING', currencyCode: 'DOP', glAccountId: 'gl1' });
    component.save();
    const request = httpMock.expectOne((c) => c.url === `${API}/treasury/bank-accounts`);
    expect(request.request.body).toMatchObject({ bankId: 'bank-1', bankName: 'Banco Popular Dominicano' });
    request.flush({ id: 'b1' });
    httpMock.verify();
  });

  const lastAsked = () => choices.asked[choices.asked.length - 1];
  const pickerOf = (field: 'ledgerAccounts' | 'counterpartAccounts') =>
    (component as unknown as Record<string, RecordChoices<AccountChoice>>)[field];

  it('asks for the money accounts that take its currency, and for equity as the opening’s other side', async () => {
    await build(null);
    expect(component.form.get('currencyCode')?.value).toBe('DOP');
    pickerOf('ledgerAccounts').page('ban', 50).subscribe();
    expect(lastAsked()).toMatchObject({ purpose: 'money', narrowed: { currency: 'DOP' }, asked: { search: 'ban' } });

    component.form.get('currencyCode')?.setValue('USD');
    pickerOf('ledgerAccounts').page('', 50).subscribe();
    expect(lastAsked()).toMatchObject({ purpose: 'money', narrowed: { currency: 'USD' } });

    pickerOf('counterpartAccounts').page('', 50).subscribe();
    expect(lastAsked()).toMatchObject({ purpose: 'posting', narrowed: { types: ['EQUITY'] } });
    httpMock.verify();
  });

  it('drops the ledger account chosen when the currency changes to one it does not take', async () => {
    await build(null);
    pickerOf('ledgerAccounts').learn([bank, dollars]);
    component.form.get('currencyCode')?.setValue('USD');
    component.form.get('glAccountId')?.setValue('gl5');
    component.form.get('currencyCode')?.setValue('DOP');
    expect(component.form.get('glAccountId')?.value).toBe('');

    // One that takes any currency stays.
    component.form.get('glAccountId')?.setValue('gl1');
    component.form.get('currencyCode')?.setValue('USD');
    expect(component.form.get('glAccountId')?.value).toBe('gl1');
    httpMock.verify();
  });

  it('chooses the ledger account when only one serves, and none when there is something to choose', async () => {
    await build(null, [bank]);
    expect(component.form.get('glAccountId')?.value).toBe('gl1');
    await build(null);
    expect(component.form.get('glAccountId')?.value).toBe('');
  });

  it('proposes the chart’s opening-balance equity once a balance is declared', async () => {
    await build(null, [opening]);
    component.form.get('openingBalance')?.setValue(1_000);
    expect(choices.asked.map(({ narrowed }) => narrowed.role)).toContain('OPENING_BALANCE_EQUITY');
    expect(component.form.get('openingBalanceAccountId')?.value).toBe('eq1');
    httpMock.verify();
  });

  it('posts what the form holds', async () => {
    await build(null);
    component.form.patchValue({
      name: 'Popular corriente',
      accountType: 'CHECKING',
      currencyCode: 'DOP',
      glAccountId: 'gl1',
      accountNumber: '7901234567',
    });
    component.save();

    const request = httpMock.expectOne((c) => c.url === `${API}/treasury/bank-accounts`);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toMatchObject({
      name: 'Popular corriente',
      currencyCode: 'DOP',
      glAccountId: 'gl1',
    });
    request.flush({ id: 'b1' });
    httpMock.verify();
  });

  it('locks the currency and the control account when editing', async () => {
    await build('b1');
    httpMock.expectOne((c) => c.url === `${API}/treasury/bank-accounts/b1`).flush({
      id: 'b1',
      name: 'Popular corriente',
      bankName: null,
      accountNumber: '7901234567',
      iban: null,
      swiftBic: null,
      accountType: 'CHECKING',
      currencyCode: 'DOP',
      glAccountId: 'gl1',
      openingBalance: 0,
      openingDate: null,
      isActive: true,
      notes: null,
    });
    fixture.detectChanges();

    expect(component.isEditMode()).toBe(true);
    expect(component.form.get('currencyCode')?.disabled).toBe(true);
    expect(component.form.get('glAccountId')?.disabled).toBe(true);

    component.save();
    const request = httpMock.expectOne((c) => c.url === `${API}/treasury/bank-accounts/b1`);
    expect(request.request.method).toBe('PATCH');
    // Movements already posted were measured against both, so neither is sent.
    expect(request.request.body).not.toHaveProperty('currencyCode');
    expect(request.request.body).not.toHaveProperty('glAccountId');
    request.flush({ id: 'b1' });
    httpMock.verify();
  });

  it('does not post an incomplete form', async () => {
    await build(null);
    component.save();
    httpMock.expectNone((c) => c.url === `${API}/treasury/bank-accounts`);
    httpMock.verify();
  });
});
