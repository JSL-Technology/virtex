import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { FormatService, LocaleStore } from '@virtex/shared/ui-i18n';
import { environment } from '../../environments/environment';
import type { CatalogueItem } from '../core/pos-api.service';
import { ToastService } from '../core/toast.service';
import { startTender } from '../domain/payment';
import { TillStore } from './till.store';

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
        // Every key "exists", so the server's message key is shown as-is.
        {
          provide: TranslateService,
          useValue: { instant: (k: string) => `t:${k}` },
        },
        {
          provide: LocaleStore,
          useValue: { setTenantContext: jest.fn(), setLanguage: jest.fn() },
        },
        // Money as `<currency> <amount>`, so a test reads which amount was formatted in which currency.
        {
          provide: FormatService,
          useValue: { money: (value: number, currency: string | null) => `${currency} ${value.toFixed(2)}` },
        },
      ],
    });
    till = TestBed.inject(TillStore);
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
      .charge({ ...startTender(118), cash: 200 })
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
    expect(toast['error']).toHaveBeenCalledWith('pos.offline_sale.no_numbers');

    till.charge({ ...startTender(118), cash: 200 }).subscribe();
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
    till.charge(startTender(118)).subscribe({ error: () => void 0 });
    const first = http.expectOne(`${POS}/sales`);
    const key = first.request.headers.get('Idempotency-Key');
    first.error(new ProgressEvent('error'), { status: 0 });
    await settle();
    till.increment('p1', 1);
    till.charge(startTender(236)).subscribe({ error: () => void 0 });
    const second = http.expectOne(`${POS}/sales`);
    expect(second.request.headers.get('Idempotency-Key')).not.toBe(key);
    second.error(new ProgressEvent('error'), { status: 0 });
    await settle();
  });

  describe('offline (Instructivo de Contingencia de FE)', () => {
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

    beforeEach(() => {
      localStorage.setItem('virtex.pos.offline.holding.main', JSON.stringify(holding));
    });

    it('prints nothing offline for an e-CF issuer without a declared contingency, until the cashier records one (H-05)', async () => {
      localStorage.setItem('virtex.pos.offline.holding.main', JSON.stringify({ ...holding, contingencyCoveredUntil: null }));
      await (till as unknown as { restoreOffline(): Promise<void> }).restoreOffline?.();
      till.add(coffee);
      let failed: unknown = null;
      till.charge({ ...startTender(118), cash: 200 }).subscribe({ error: (error) => (failed = error) });
      http.expectOne(`${POS}/sales`).error(new ProgressEvent('error'), { status: 0 });
      await settle();
      expect((failed as Error | null)?.message).toBe('pos.offline_sale.contingency_not_declared');
      expect(toast['error']).toHaveBeenCalledWith('pos.offline_sale.contingency_not_declared');
      // No number was spent and nothing was queued.
      expect(stored('holding.main').numbers).toHaveLength(2);
      expect(stored('queue.main')).toBeNull();

      await till.attestContingency('OV-2026-000123');
      let sale: unknown = null;
      till.charge({ ...startTender(118), cash: 200 }).subscribe((value) => (sale = value));
      http.expectOne(`${POS}/sales`).error(new ProgressEvent('error'), { status: 0 });
      await settle();
      expect(sale).toMatchObject({ fiscalNumber: 'B0200000051' });
      expect(stored('queue.main')[0].contingency).toMatchObject({ reference: 'OV-2026-000123' });
      http.match(() => true).forEach((request) => request.error(new ProgressEvent('error'), { status: 0 }));
      await settle();
    });

    it('rings an unreachable sale on the next reserved comprobante, kept on the device before the ticket', async () => {
      till.add(coffee);
      let sale: unknown = null;
      till.charge({ ...startTender(118), cash: 200 }).subscribe((value) => (sale = value));
      const attempt = http.expectOne(`${POS}/sales`);
      const key = attempt.request.headers.get('Idempotency-Key');
      attempt.error(new ProgressEvent('error'), { status: 0 });
      await settle();

      expect(sale).toMatchObject({ fiscalNumber: 'B0200000051', fiscalDocumentType: 'B02', total: 118, changeDue: 82, offline: true });
      const queue = stored('queue.main');
      expect(queue).toHaveLength(1);
      expect(queue[0]).toMatchObject({ key, payload: { total: 118, offline: { fiscalNumber: 'B0200000051' } } });
      expect(stored('holding.main').numbers.map((n: { fiscalNumber: string }) => n.fiscalNumber)).toEqual(['B0200000052']);
      expect(till.lines()).toEqual([]);
      expect(till.offlinePending()).toBe(1);
      // The company issues e-CF: the cashier is told the contingency must be declared.
      expect(toast['warning']).toHaveBeenCalledWith('pos.offline_sale.sold_contingency');
      // The stock it took, on the till's own copy of the catalogue.
      expect(till.shift()?.salesCount).toBe(1);
      // The device still believes it is online, so the till tries to hand the sale over at once —
      // with the key it was rung with; the server is still unreachable and the sale stays queued.
      const delivery = http.expectOne(`${POS}/sales`);
      expect(delivery.request.headers.get('Idempotency-Key')).toBe(key);
      expect(delivery.request.body.offline.fiscalNumber).toBe('B0200000051');
      delivery.error(new ProgressEvent('error'), { status: 0 });
      await settle();
      expect(till.offlinePending()).toBe(1);
    });

    it('never rings offline a taxpayer’s comprobante, and never a refusal', async () => {
      till.context.set({ buyerTaxIdAccepted: true } as never);
      till.add(coffee);
      till.customer.set('Comprador SRL');
      till.customerTaxId.set('131246753');
      till.charge(startTender(118)).subscribe({ error: () => void 0 });
      http.expectOne(`${POS}/sales`).error(new ProgressEvent('error'), { status: 0 });
      await settle();
      expect(toast['error']).toHaveBeenCalledWith('pos.offline_buyer_tax_id');
      expect(stored('queue.main')).toBeNull();

      till.customerTaxId.set('');
      till.charge(startTender(118)).subscribe({ error: () => void 0 });
      http.expectOne(`${POS}/sales`).flush({ messageKey: 'pos.no_open_shift' }, { status: 400, statusText: 'Bad Request' });
      http.match(`${POS}/shifts/active?terminalId=main`).forEach((request) => request.flush(null));
      await settle();
      expect(stored('queue.main')).toBeNull();
    });

    it('hands the queue to the server with the key it was rung with, and keeps what the server refuses', async () => {
      const queued = (key: string, fiscalNumber: string) => ({
        key,
        payload: { terminalId: 'main', items: [], subtotal: 100, tax: 18, total: 118, payments: [], offline: { fiscalNumber, issuedAt: '2026-12-11T14:00:00.000Z' } },
        sale: { id: `offline-${key}` },
      });
      localStorage.setItem('virtex.pos.offline.queue.main', JSON.stringify([queued('k1', 'B0200000049'), queued('k2', 'B0200000050')]));

      const done = till.syncOffline();
      await settle();
      const first = http.expectOne(`${POS}/sales`);
      expect(first.request.headers.get('Idempotency-Key')).toBe('k1');
      expect(first.request.body.offline.fiscalNumber).toBe('B0200000049');
      first.flush({ id: 'sale-49', total: 118, items: [], payments: [], changeDue: 0, status: 'PAID', createdAt: '' });
      await settle();
      http
        .expectOne(`${POS}/sales`)
        .flush({ messageKey: 'einvoicing.paper_document_requires_contingency' }, { status: 400, statusText: 'Bad Request' });
      await done;
      http.match(() => true).forEach((request) => request.flush(request.request.url.endsWith('/catalog') ? [] : null));

      const queue = stored('queue.main');
      expect(queue.map((item: { key: string }) => item.key)).toEqual(['k2']);
      expect(queue[0].errorKey).toBe('einvoicing.paper_document_requires_contingency');
      expect(toast['success']).toHaveBeenCalledWith('pos.offline_sale.synced', { count: 1 });
    });

    it('does not offer again a reserved number a queued sale already printed', async () => {
      localStorage.setItem(
        'virtex.pos.offline.queue.main',
        JSON.stringify([{ key: 'k1', payload: { offline: { fiscalNumber: 'B0200000051' } }, sale: {} }]),
      );
      till.topUpOfflineNumbers();
      const reserve = http.expectOne(`${POS}/offline-numbers`);
      expect(reserve.request.body).toEqual({ terminalId: 'main', count: 20 });
      reserve.flush(holding);
      await settle();
      expect(stored('holding.main').numbers.map((n: { fiscalNumber: string }) => n.fiscalNumber)).toEqual(['B0200000052']);
      // The queued sale itself is offered to the server meanwhile; it is still unreachable.
      http.match(`${POS}/sales`).forEach((request) => request.error(new ProgressEvent('error'), { status: 0 }));
      await settle();
    });
  });

  it('when the server says prices moved, the catalogue is reloaded and the ticket re-priced', () => {
    till.add(coffee);
    till.charge(startTender(118)).subscribe({ error: () => void 0 });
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

  describe('where every sale carries a fiscal receipt (audit 2026-11-07, INV-02)', () => {
    const context = (fiscalReceipt: { required: boolean; types: string[]; blocker: 'issuer_tax_id' | 'no_range' | null }) =>
      till.context.set({
        organization: { legalName: 'Tienda', taxId: '130456781', country: 'DO' },
        currency: 'DOP',
        standardTaxRate: 0.18,
        taxRequiresConfiguration: false,
        buyerTaxIdAccepted: true,
        fiscalReceipt,
      });

    it('says above the ticket, before the first charge, why no receipt can be drawn', () => {
      context({ required: true, types: ['E32', 'B02'], blocker: 'no_range' });
      expect(till.receiptBlocked()).toEqual({
        key: 'pos.consumer_receipt_unavailable',
        params: { types: 'E32, B02' },
      });
      context({ required: true, types: ['E32', 'B02'], blocker: 'issuer_tax_id' });
      expect(till.receiptBlocked()).toEqual({ key: 'pos.issuer_tax_id_required', params: {} });
    });

    it('says nothing when a receipt can be drawn, where none is required, or to an older server', () => {
      context({ required: true, types: ['E32', 'B02'], blocker: null });
      expect(till.receiptBlocked()).toBeNull();
      context({ required: false, types: [], blocker: null });
      expect(till.receiptBlocked()).toBeNull();
      till.context.set({
        organization: { legalName: 'Tienda', taxId: null, country: 'CO' },
        currency: 'COP',
        standardTaxRate: 0.19,
        taxRequiresConfiguration: false,
      });
      expect(till.receiptBlocked()).toBeNull();
    });

    it('a refusal names the receipt types, keeps the ticket, and re-reads what the till may issue', () => {
      context({ required: true, types: ['E32', 'B02'], blocker: null });
      till.add(coffee);
      till.charge(startTender(118)).subscribe({ error: () => void 0 });
      http.expectOne(`${POS}/sales`).flush(
        { messageKey: 'pos.consumer_receipt_unavailable', params: { types: 'E32, B02' } },
        { status: 400, statusText: 'Bad Request' },
      );
      expect(toast['error']).toHaveBeenCalledWith('pos.consumer_receipt_unavailable', { types: 'E32, B02' });
      expect(till.lines().map((line) => line.productId)).toEqual(['p1']);
      http.expectOne(`${POS}/context`).flush({
        organization: { legalName: 'Tienda', taxId: '130456781', country: 'DO' },
        currency: 'DOP',
        standardTaxRate: 0.18,
        taxRequiresConfiguration: false,
        buyerTaxIdAccepted: true,
        fiscalReceipt: { required: true, types: ['E32', 'B02'], blocker: 'no_range' },
      });
      expect(till.receiptBlocked()?.key).toBe('pos.consumer_receipt_unavailable');
    });

    it('opening a shift re-reads it: a range registered meanwhile is in force', () => {
      till.shift.set(null);
      till.openShift(500).subscribe();
      http.expectOne(`${POS}/shifts`).flush({
        id: 's2',
        terminalId: 'main',
        userId: 'u1',
        status: 'OPEN',
        openingBalance: 500,
        salesTotal: 0,
        salesCount: 0,
        openedAt: '',
      });
      // The offline reserve is topped up as before; refused here, the till simply sells online.
      http
        .expectOne(`${POS}/offline-numbers`)
        .flush({ messageKey: 'pos.offline_numbers.no_range' }, { status: 400, statusText: 'Bad Request' });
      http.expectOne(`${POS}/context`).flush({
        organization: { legalName: 'Tienda', taxId: '130456781', country: 'DO' },
        currency: 'DOP',
        standardTaxRate: 0.18,
        taxRequiresConfiguration: false,
        fiscalReceipt: { required: true, types: ['E32', 'B02'], blocker: null },
      });
      expect(till.receiptBlocked()).toBeNull();
    });
  });

  it('a difference above what a cashier may close with is refused with both amounts in the till’s currency (INV-03)', () => {
    till.context.set({
      organization: { legalName: 'Tienda', taxId: '130456781', country: 'DO' },
      currency: 'DOP',
      standardTaxRate: 0.18,
      taxRequiresConfiguration: false,
    });
    till.closeShift(750, 'Billete roto').subscribe({ error: () => void 0 });
    http.expectOne(`${POS}/shifts/s1/close`).flush(
      { messageKey: 'pos.variance_needs_supervisor', params: { variance: -250, threshold: 100 } },
      { status: 403, statusText: 'Forbidden' },
    );
    expect(toast['error']).toHaveBeenCalledWith('pos.variance_needs_supervisor', {
      variance: 'DOP -250.00',
      threshold: 'DOP 100.00',
    });
    // The shift stays open: nothing was closed.
    expect(till.shift()?.id).toBe('s1');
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
      till.charge(startTender(118)).subscribe();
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
      till.charge(startTender(118)).subscribe({ error: () => void 0 });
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
