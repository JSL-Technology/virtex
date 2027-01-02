import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { LocaleStore, VirtexTranslateStore, calendarDateIn } from '@virtex/shared/ui-i18n';
import catalogue from '../../assets/i18n/es.json';
import { environment } from '../../environments/environment';
import { AuthService } from '../core/auth.service';
import type { CatalogueItem } from '../core/pos-api.service';
import { ToastService } from '../core/toast.service';
import { startTender } from '../domain/payment';
import { OfflineTillStore } from './offline-till.store';
import { TillStore } from './till.store';

/** The company's zone: the till dates its sales on the company's calendar, as `LocaleStore` does (F-45). */
const TILL_ZONE = 'America/Santo_Domingo';

const POS = `${environment.apiUrl}/pos`;
const coffee: CatalogueItem = {
  id: 'p1',
  name: 'Café',
  sku: 'CAF',
  barcode: '746',
  price: 100,
  taxRate: 0.18,
  kind: 'GOOD',
  stock: 5,
  unitOfMeasure: 'UND',
  imageUrl: null,
  categoryId: null,
  categoryName: null,
};

describe('TillStore', () => {
  let till: TillStore;
  let offline: OfflineTillStore;
  let http: HttpTestingController;
  let toast: { [k: string]: jest.Mock };

  beforeEach(() => {
    localStorage.clear();
    toast = {
      success: jest.fn(),
      error: jest.fn(),
      warning: jest.fn(),
      info: jest.fn(),
    };
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: ToastService, useValue: toast },
        {
          provide: TranslateService,
          useValue: { instant: (k: string) => `t:${k}` },
        },
        // What the till can word is what its own catalogue holds, not whatever a test names.
        {
          provide: VirtexTranslateStore,
          useValue: { canWord: (_: unknown, key: string) => key in catalogue },
        },
        {
          provide: LocaleStore,
          useValue: { setTenantContext: jest.fn(), setLanguage: jest.fn(), today: (at = new Date()) => calendarDateIn(TILL_ZONE, at) },
        },
      ],
    });
    till = TestBed.inject(TillStore);
    offline = TestBed.inject(OfflineTillStore);
    http = TestBed.inject(HttpTestingController);
    till.shift.set({
      id: 's1',
      terminalId: 'main',
      userId: 'u1',
      status: 'OPEN',
      openingBalance: 0,
      salesTotal: 0,
      salesCount: 0,
      openedAt: '',
    });
  });

  afterEach(() => http.verify());

  /** Lets the offline path (IndexedDB or its fallback, all promises) run to its end. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('sends the same idempotency key when the same cart is charged again after a failure', async () => {
    till.add(coffee);
    till
      .charge({ ...startTender(118, 'DOP'), cash: 200 })
      .subscribe({ error: () => void 0 });
    const first = http.expectOne(`${POS}/sales`);
    const key = first.request.headers.get('Idempotency-Key');
    expect(key).toBeTruthy();
    expect(first.request.body).toMatchObject({
      subtotal: 100,
      tax: 18,
      total: 118,
      payments: [{ method: 'cash', amount: 200 }],
    });
    first.error(new ProgressEvent('error'), { status: 0 });
    // Unreachable, the till tried to ring it offline, and with no comprobante reserved could not.
    await settle();
    expect(toast['error']).toHaveBeenCalledWith('pos.offline_sale.no_numbers', {});

    till.charge({ ...startTender(118, 'DOP'), cash: 200 }).subscribe();
    const retry = http.expectOne(`${POS}/sales`);
    expect(retry.request.headers.get('Idempotency-Key')).toBe(key);
    retry.flush({
      id: 'sale-1',
      total: 118,
      items: [],
      payments: [],
      changeDue: 82,
      status: 'PAID',
      createdAt: '',
    });
    http.expectOne(`${POS}/catalog`).flush([coffee]);

    expect(till.lines()).toEqual([]);
    expect(till.lastSale()?.id).toBe('sale-1');
    expect(till.shift()?.salesCount).toBe(1);
  });

  it('a new cart gets a new key', async () => {
    till.add(coffee);
    till.charge(startTender(118, 'DOP')).subscribe({ error: () => void 0 });
    const first = http.expectOne(`${POS}/sales`);
    const key = first.request.headers.get('Idempotency-Key');
    first.error(new ProgressEvent('error'), { status: 0 });
    await settle();
    till.increment('p1', 1);
    till.charge(startTender(236, 'DOP')).subscribe({ error: () => void 0 });
    const second = http.expectOne(`${POS}/sales`);
    expect(second.request.headers.get('Idempotency-Key')).not.toBe(key);
    second.error(new ProgressEvent('error'), { status: 0 });
    await settle();
  });

  describe('charging without the server (Instructivo de Contingencia de FE)', () => {
    const holding = {
      numbers: [
        { fiscalNumber: 'B0200000051', documentType: 'B02', expiresOn: '2099-12-31' },
        { fiscalNumber: 'B0200000052', documentType: 'B02', expiresOn: '2099-12-31' },
      ],
      contingencyRequired: true,
      // A contingency the server reported, covering what is rung now.
      contingencyCoveredUntil: '2099-12-31T00:00:00.000Z',
    };
    const stored = (key: string) => JSON.parse(localStorage.getItem(`virtex.pos.offline.${key}`) ?? 'null');
    const unreachable = { status: 0 };
    const cutOff = () => http.match(() => true).forEach((request) => request.error(new ProgressEvent('error'), unreachable));

    beforeEach(() => {
      localStorage.setItem('virtex.pos.offline.holding.main', JSON.stringify(holding));
    });

    it('prints nothing offline for an e-CF issuer without a declared contingency, until the cashier records one (H-05)', async () => {
      localStorage.setItem('virtex.pos.offline.holding.main', JSON.stringify({ ...holding, contingencyCoveredUntil: null }));
      till.add(coffee);
      let failed: unknown = null;
      till.charge({ ...startTender(118, 'DOP'), cash: 200 }).subscribe({ error: (error) => (failed = error) });
      http.expectOne(`${POS}/sales`).error(new ProgressEvent('error'), unreachable);
      await settle();
      expect(failed).toMatchObject({ messageKey: 'pos.offline_sale.contingency_not_declared' });
      expect(toast['error']).toHaveBeenCalledWith('pos.offline_sale.contingency_not_declared', {});
      // No number was spent and nothing was queued.
      expect(stored('holding.main').numbers).toHaveLength(2);
      expect(stored('queue.main')).toBeNull();

      await offline.attestContingency('OV-2026-000123');
      let sale: unknown = null;
      till.charge({ ...startTender(118, 'DOP'), cash: 200 }).subscribe((value) => (sale = value));
      http.expectOne(`${POS}/sales`).error(new ProgressEvent('error'), unreachable);
      await settle();
      expect(sale).toMatchObject({ fiscalNumber: 'B0200000051' });
      expect(stored('queue.main')[0].contingency).toMatchObject({ reference: 'OV-2026-000123' });
      cutOff();
      await settle();
    });

    it('rings an unreachable sale as one of its own, that says which request it stands in for', async () => {
      till.add(coffee);
      let sale: { id: string } | null = null;
      till.charge({ ...startTender(118, 'DOP'), cash: 200 }).subscribe((value) => (sale = value));
      const attempt = http.expectOne(`${POS}/sales`);
      const attemptKey = attempt.request.headers.get('Idempotency-Key');
      attempt.error(new ProgressEvent('error'), unreachable);
      await settle();

      expect(sale).toMatchObject({ fiscalNumber: 'B0200000051', fiscalDocumentType: 'B02', total: 118, changeDue: 82, offline: true });
      const [queued] = stored('queue.main');
      // The ticket carries the id the server will know the sale by, which is what it is sent under.
      const id = (sale as { id: string } | null)?.id;
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      expect(queued).toMatchObject({ key: id, payload: { total: 118, offline: { fiscalNumber: 'B0200000051', saleId: id, attemptKey } } });
      expect(attemptKey).not.toBe(id);
      expect(stored('holding.main').numbers.map((n: { fiscalNumber: string }) => n.fiscalNumber)).toEqual(['B0200000052']);
      expect(till.lines()).toEqual([]);
      expect(offline.pending()).toBe(1);
      // The company issues e-CF: the cashier is told the contingency must be declared.
      expect(toast['warning']).toHaveBeenCalledWith('pos.offline_sale.sold_contingency');
      expect(till.shift()?.salesCount).toBe(1);

      // The next one is no stand-in for a request already accounted for.
      till.catalogue.set([coffee]);
      till.add(coffee);
      offline['connectivity'].online.set(false);
      till.charge(startTender(118, 'DOP')).subscribe();
      await settle();
      cutOff();
      expect(stored('queue.main')[1].payload.offline).not.toHaveProperty('attemptKey');
      await settle();
    });

    it('remembers the lost request while the ticket is changed, and forgets it once answered', async () => {
      localStorage.setItem('virtex.pos.offline.holding.main', JSON.stringify({ ...holding, contingencyCoveredUntil: null }));
      till.add(coffee);
      till.charge(startTender(118, 'DOP')).subscribe({ error: () => void 0 });
      const lost = http.expectOne(`${POS}/sales`);
      lost.error(new ProgressEvent('error'), unreachable);
      await settle();
      // Not rung, for want of a contingency; the customer adds something and the outage goes on.
      await offline.attestContingency('OV-1');
      till.increment('p1', 1);
      offline['connectivity'].online.set(false);
      till.charge(startTender(236, 'DOP')).subscribe();
      await settle();
      expect(stored('queue.main')[0].payload.offline.attemptKey).toBe(lost.request.headers.get('Idempotency-Key'));
    });

    it('never rings offline a taxpayer’s comprobante on paper, and never a refusal', async () => {
      till.context.set({ buyerTaxIdAccepted: true } as never);
      till.add(coffee);
      till.customer.set('Comprador SRL');
      till.customerTaxId.set('131246753');
      till.charge(startTender(118, 'DOP')).subscribe({ error: () => void 0 });
      http.expectOne(`${POS}/sales`).error(new ProgressEvent('error'), unreachable);
      await settle();
      expect(toast['error']).toHaveBeenCalledWith('pos.offline_buyer_tax_id', {});
      expect(stored('queue.main')).toBeNull();

      till.customerTaxId.set('');
      till.charge(startTender(118, 'DOP')).subscribe({ error: () => void 0 });
      http.expectOne(`${POS}/sales`).flush({ messageKey: 'pos.no_open_shift' }, { status: 400, statusText: 'Bad Request' });
      http.match(`${POS}/shifts/active?terminalId=main`).forEach((request) => request.flush(null));
      await settle();
      expect(stored('queue.main')).toBeNull();
    });

    it('says so, and shows no ticket, when the device could not keep the sale', async () => {
      till.add(coffee);
      const kept = jest.spyOn(offline['store'], 'writeAll').mockRejectedValue(new Error('QuotaExceededError'));
      let sale: unknown = null;
      till.charge(startTender(118, 'DOP')).subscribe({ next: (value) => (sale = value), error: () => void 0 });
      http.expectOne(`${POS}/sales`).error(new ProgressEvent('error'), unreachable);
      await settle();
      expect(sale).toBeNull();
      expect(till.lastSale()).toBeNull();
      expect(till.lines()).toHaveLength(1);
      expect(toast['error']).toHaveBeenCalledWith('pos.offline_sale.not_kept');
      kept.mockRestore();
    });
  });

  it('keeps a company’s ticket, parked tickets and shift from another that signs in on the same till', async () => {
    const auth = TestBed.inject(AuthService);
    const signIn = (organizationId: string) => auth['_user'].set({ id: 'u1', organizationId } as never);
    // Parked by the version that kept them under the till's name alone.
    localStorage.setItem('virtex.pos.parked.main', JSON.stringify([{ id: 't0', at: '', customer: 'Ana', customerTaxId: '', lines: [] }]));
    signIn('org-1');
    till.init();
    expect(till.parked().map((ticket) => ticket.id)).toEqual(['t0']);
    till.catalogue.set([coffee]);
    till.add(coffee);
    till.park();
    till.add(coffee);

    signIn('org-2');
    till.init();
    expect(till.parked()).toEqual([]);
    expect(till.lines()).toEqual([]);
    expect(till.shift()).toBeNull();

    signIn('org-1');
    till.init();
    expect(till.parked()).toHaveLength(2);
    // What each sign-in asks the server for is no concern of this test.
    http.match(() => true);
    await settle();
    http.match(() => true);
  });

  it('when the server says prices moved, the catalogue is reloaded and the ticket re-priced', () => {
    till.add(coffee);
    till.charge(startTender(118, 'DOP')).subscribe({ error: () => void 0 });
    http
      .expectOne(`${POS}/sales`)
      .flush(
        { messageKey: 'pos.prices_changed' },
        { status: 409, statusText: 'Conflict' },
      );
    http.expectOne(`${POS}/catalog`).flush([{ ...coffee, price: 120 }]);
    expect(till.lines()[0].price).toBe(120);
    expect(toast['error']).toHaveBeenCalledWith('pos.prices_changed', {});
  });

  it('a ticket the regime refuses says why, in the till’s language (QA-05)', () => {
    till.add(coffee);
    till.charge(startTender(118, 'DOP')).subscribe({ error: () => void 0 });
    http.expectOne(`${POS}/sales`).flush(
      {
        messageKey: 'einvoicing.document_refused_before_numbering',
        params: {
          type: 'E31',
          authority: 'DGII',
          issues: [{ messageKey: 'einvoicing.do.range_authorization_has_no_expiry_date', params: {} }],
        },
      },
      { status: 422, statusText: 'Unprocessable Entity' },
    );
    expect(toast['error']).toHaveBeenCalledWith(
      'einvoicing.document_refused_before_numbering',
      expect.objectContaining({ type: 'E31', issues: 't:einvoicing.do.range_authorization_has_no_expiry_date' }),
    );
  });

  describe('the buyer’s tax ID (crédito fiscal at the till)', () => {
    const context = (buyerTaxIdAccepted: boolean) =>
      till.context.set({
        organization: { legalName: 'Tienda', taxId: '130456781', country: 'DO' },
        currency: 'DOP',
        standardTaxRate: 0.18,
        taxRequiresConfiguration: false,
        buyerTaxIdAccepted,
      });

    it('is sent with the sale where the market takes one, and cleared once the sale is made', () => {
      context(true);
      till.add(coffee);
      till.customer.set('Comprador SRL');
      till.customerTaxId.set(' 101-23456-3 ');
      till.charge(startTender(118, 'DOP')).subscribe();
      const sale = http.expectOne(`${POS}/sales`);
      expect(sale.request.body).toMatchObject({ customerName: 'Comprador SRL', customerTaxId: '101-23456-3' });
      sale.flush({ id: 'sale-1', total: 118, items: [], payments: [], changeDue: 0, status: 'PAID', createdAt: '' });
      http.expectOne(`${POS}/catalog`).flush([coffee]);
      expect(till.customerTaxId()).toBe('');
    });

    it('is never sent where the market takes none', () => {
      context(false);
      till.add(coffee);
      till.customerTaxId.set('101234563');
      till.charge(startTender(118, 'DOP')).subscribe({ error: () => void 0 });
      const sale = http.expectOne(`${POS}/sales`);
      expect(sale.request.body.customerTaxId).toBeUndefined();
      sale.error(new ProgressEvent('error'), { status: 0 });
    });

    it('travels with a parked ticket', () => {
      till.add(coffee);
      till.customer.set('Comprador SRL');
      till.customerTaxId.set('101234563');
      expect(till.park()).toBe(true);
      expect(till.customerTaxId()).toBe('');
      till.recall(till.parked()[0].id);
      expect(till.customerTaxId()).toBe('101234563');
    });
  });

  it('parks a ticket and recalls it, parking the open one in its place', () => {
    till.add(coffee);
    till.customer.set('Ana');
    expect(till.park()).toBe(true);
    expect(till.lines()).toEqual([]);
    till.catalogue.set([coffee]);
    till.add({ ...coffee, id: 'p2', name: 'Agua' });
    const parkedId = till.parked()[0].id;
    till.recall(parkedId);
    expect(till.customer()).toBe('Ana');
    expect(till.lines().map((l) => l.productId)).toEqual(['p1']);
    expect(till.parked()).toHaveLength(1);
    expect(till.parked()[0].lines[0].productId).toBe('p2');
  });

  it('refuses an out-of-stock good at the counter', () => {
    expect(till.add({ ...coffee, stock: 0 })).toBe(false);
    expect(toast['warning']).toHaveBeenCalledWith('pos.out_of_stock_named', {
      name: 'Café',
    });
  });
});
