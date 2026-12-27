import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';

import { environment } from '../../../environments/environment';
import { accountChoice, partyChoice, productChoice } from '../../../testing/choices';
import { Choices } from './choices.service';

/** What each list asks the server, and how its records read (FU-47). */
describe('Choices', () => {
  let http: HttpTestingController;
  let choices: Choices;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideTranslateService(), provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    choices = TestBed.inject(Choices);
  });
  afterEach(() => http.verify());

  /** The address asked, without the server's own part. */
  const askedNow = () => {
    const [{ request }] = http.match(() => true);
    return request.urlWithParams.replace(environment.apiUrl, '');
  };

  it('says what each choice is for, and leaves to the server which records serve', () => {
    choices.accounts('purchase').page('papel', 50).subscribe();
    expect(askedNow()).toBe('/chart-of-accounts/choices?purpose=purchase&limit=50&search=papel');
    choices.products('sale').page('', 50).subscribe();
    expect(askedNow()).toBe('/inventory/choices?purpose=sale&limit=50');
    choices.customers('document').page('', 50).subscribe();
    expect(askedNow()).toBe('/customers/choices?purpose=document&limit=50');
    choices.suppliers('any').page('', 50).subscribe();
    expect(askedNow()).toBe('/suppliers/choices?purpose=any&limit=50');
    choices.people().page('ana', 50).subscribe();
    expect(askedNow()).toBe('/workflow-engine/people/choices?limit=50&search=ana');
  });

  it('reads what the field narrows each time it asks: the currency of a bank account may change', () => {
    let currency = 'DOP';
    const accounts = choices.accounts('money', () => ({ currency }));
    accounts.page('', 50).subscribe();
    expect(askedNow()).toBe('/chart-of-accounts/choices?purpose=money&currency=DOP&limit=50');
    currency = 'USD';
    accounts.page('', 50).subscribe();
    expect(askedNow()).toBe('/chart-of-accounts/choices?purpose=money&currency=USD&limit=50');
    choices.accounts('posting', () => ({ types: ['REVENUE', 'EXPENSE'], role: 'SALES_REVENUE' })).page('', 1).subscribe();
    expect(askedNow()).toBe('/chart-of-accounts/choices?purpose=posting&types=REVENUE,EXPENSE&role=SALES_REVENUE&limit=1');
  });

  it('names the records a document holds by their ids', async () => {
    const products = choices.products('purchase');
    products.one('p-1').subscribe();
    products.one('p-2').subscribe();
    await Promise.resolve();
    expect(askedNow()).toBe('/inventory/choices?purpose=purchase&ids=p-1,p-2');
  });

  it('an account reads as code and name; goods on the shelf by their code and unit', () => {
    expect(choices.accounts('any').label(accountChoice('a', { code: '5101', name: { es: 'Papelería' } }))).toBe('5101 — Papelería');
    const chair = productChoice('p', { sku: 'SIL-1', name: 'Silla', unitOfMeasure: 'UND' });
    expect(choices.products('stock').label(chair)).toBe('SIL-1 · Silla (UND)');
    expect([choices.products('sale').label(chair), choices.products('sale').detail(chair)]).toEqual(['Silla', 'SIL-1']);
    expect(choices.customers('any').detail(partyChoice('c', { taxId: '131000001' }))).toBe('131000001');
  });
});
