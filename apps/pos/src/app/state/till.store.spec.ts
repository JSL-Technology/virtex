import { consentGiven } from '@virtex/shared/ui-consent';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { FormatService, LocaleStore, VirtexTranslateStore } from '@virtex/shared/ui-i18n';
import catalogue from '../../assets/i18n/es.json';
import { environment } from '../../environments/environment';
import { AuthService } from '../core/auth.service';
import type { CatalogueItem, PosSale } from '../core/pos-api.service';
import { ToastService } from '../core/toast.service';
import { startTender } from '../domain/payment';
import { OfflineTillStore } from './offline-till.store';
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
          useValue: { setTenantContext: jest.fn(), setLanguage: jest.fn(), today: (at = new Date()) => at.toISOString().slice(0, 10) },
        },
        // Money as `<currency> <amount>`, so a test reads which amount was formatted in which currency.
        // A number formatted for the reader as `n:<value>`, so a test reads which ones were.
        {
          provide: FormatService,
          useValue: {
            money: (value: number, currency: string | null) => `${currency} ${value.toFixed(2)}`,
            localizeParams: (params: Record<string, unknown> | null | undefined) =>
              Object.fromEntries(
                Object.entries(params ?? {}).map(([name, value]) => [name, typeof value === 'number' ? `n:${value}` : value]),
              ),
          },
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
  /** Answers what the till asks to be able to sell without the server, one question after another. */
  const leaveOffline = async () => {
    for (let round = 0; round < 4; round++) {
      http.match((request) => request.url.includes('/offline-')).forEach((request) => request.flush(null));
      await settle();
    }
  };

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
    expect(toast['error']).toHaveBeenCalledWith('pos.offline_sale.no_numbers', {});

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
    http.expectOne(`${POS}/catalog?terminalId=main`).flush([coffee]);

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
      till.charge({ ...startTender(118), cash: 200 }).subscribe({ error: (error) => (failed = error) });
      http.expectOne(`${POS}/sales`).error(new ProgressEvent('error'), unreachable);
      await settle();
      expect(failed).toMatchObject({ messageKey: 'pos.offline_sale.contingency_not_declared' });
      expect(toast['error']).toHaveBeenCalledWith('pos.offline_sale.contingency_not_declared', {});
      // No number was spent and nothing was queued.
      expect(stored('holding.main').numbers).toHaveLength(2);
      expect(stored('queue.main')).toBeNull();

      await offline.attestContingency('OV-2026-000123');
      let sale: unknown = null;
      till.charge({ ...startTender(118), cash: 200 }).subscribe((value) => (sale = value));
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
      till.charge({ ...startTender(118), cash: 200 }).subscribe((value) => (sale = value));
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
      till.charge(startTender(118)).subscribe();
      await settle();
      cutOff();
      expect(stored('queue.main')[1].payload.offline).not.toHaveProperty('attemptKey');
      await settle();
    });

    it('remembers the lost request while the ticket is changed, and forgets it once answered', async () => {
      localStorage.setItem('virtex.pos.offline.holding.main', JSON.stringify({ ...holding, contingencyCoveredUntil: null }));
      till.add(coffee);
      till.charge(startTender(118)).subscribe({ error: () => void 0 });
      const lost = http.expectOne(`${POS}/sales`);
      lost.error(new ProgressEvent('error'), unreachable);
      await settle();
      // Not rung, for want of a contingency; the customer adds something and the outage goes on.
      await offline.attestContingency('OV-1');
      till.increment('p1', 1);
      offline['connectivity'].online.set(false);
      till.charge(startTender(236)).subscribe();
      await settle();
      expect(stored('queue.main')[0].payload.offline.attemptKey).toBe(lost.request.headers.get('Idempotency-Key'));
    });

    it('never rings offline a taxpayer’s comprobante on paper, and never a refusal', async () => {
      till.context.set({ buyerTaxIdAccepted: true } as never);
      till.add(coffee);
      till.customer.set('Comprador SRL');
      till.customerTaxId.set('131246753');
      till.charge(startTender(118)).subscribe({ error: () => void 0 });
      http.expectOne(`${POS}/sales`).error(new ProgressEvent('error'), unreachable);
      await settle();
      expect(toast['error']).toHaveBeenCalledWith('pos.offline_buyer_tax_id', {});
      expect(stored('queue.main')).toBeNull();

      till.customerTaxId.set('');
      till.charge(startTender(118)).subscribe({ error: () => void 0 });
      http.expectOne(`${POS}/sales`).flush({ messageKey: 'pos.no_open_shift' }, { status: 400, statusText: 'Bad Request' });
      http.match(`${POS}/shifts/active?terminalId=main`).forEach((request) => request.flush(null));
      await settle();
      expect(stored('queue.main')).toBeNull();
    });

    it('says so, and shows no ticket, when the device could not keep the sale', async () => {
      till.add(coffee);
      const kept = jest.spyOn(offline['store'], 'writeAll').mockRejectedValue(new Error('QuotaExceededError'));
      let sale: unknown = null;
      till.charge(startTender(118)).subscribe({ next: (value) => (sale = value), error: () => void 0 });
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
    till.charge(startTender(118)).subscribe({ error: () => void 0 });
    http
      .expectOne(`${POS}/sales`)
      .flush(
        { messageKey: 'pos.prices_changed' },
        { status: 409, statusText: 'Conflict' },
      );
    // Asked for this terminal: what its branch's warehouse can still sell (INV-07).
    http.expectOne(`${POS}/catalog?terminalId=main`).flush([{ ...coffee, price: 120 }]);
    expect(till.lines()[0].price).toBe(120);
    expect(toast['error']).toHaveBeenCalledWith('pos.prices_changed', {});
  });

  it('another terminal reads its own stock: the catalogue is asked again for that till (INV-07)', async () => {
    expect(till.switchTerminal('caja-2')).toBe(true);
    // Its shift, if it has one, is that till's.
    http.match((request) => request.url.startsWith(`${POS}/shifts`)).forEach((request) => request.flush(null));
    const catalogue = http.expectOne(`${POS}/catalog?terminalId=caja-2`);
    catalogue.flush([{ ...coffee, stock: 0 }]);
    expect(till.catalogue()[0].stock).toBe(0);
    // What the till keeps for selling without the server is read apart, for the new terminal too: it
    // has its own tests, and asks for one thing after another.
    await leaveOffline();
  });

  describe('where every sale carries a fiscal receipt (audit 2026-11-07, INV-02)', () => {
    const context = (fiscalReceipt: {
      required: boolean;
      types: string[];
      blocker: 'issuer_tax_id' | 'fiscal_attributes' | 'no_range' | null;
      missingFields?: string[];
    }) =>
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
      // Audit 2026-12-13, F-06: what every receipt declares and the company has not set, by name.
      context({ required: true, types: ['E32', 'B02'], blocker: 'fiscal_attributes', missingFields: ['Tipo de ingreso'] });
      expect(till.receiptBlocked()).toEqual({ key: 'pos.fiscal_attributes_missing', params: { fields: 'Tipo de ingreso' } });
    });

    it('a refusal for an answer every receipt declares names it and re-reads what the till may issue', () => {
      context({ required: true, types: ['E32', 'B02'], blocker: null });
      till.add(coffee);
      till.charge(startTender(118)).subscribe({ error: () => void 0 });
      http.expectOne(`${POS}/sales`).flush(
        { messageKey: 'pos.fiscal_attributes_missing', params: { fields: 'Tipo de ingreso' } },
        { status: 400, statusText: 'Bad Request' },
      );
      expect(toast['error']).toHaveBeenCalledWith('pos.fiscal_attributes_missing', { fields: 'Tipo de ingreso' });
      expect(till.lines().map((line) => line.productId)).toEqual(['p1']);
      http.expectOne(`${POS}/context`).flush({
        organization: { legalName: 'Tienda', taxId: '130456781', country: 'DO' },
        currency: 'DOP',
        standardTaxRate: 0.18,
        taxRequiresConfiguration: false,
        buyerTaxIdAccepted: true,
        fiscalReceipt: { required: true, types: ['E32', 'B02'], blocker: 'fiscal_attributes', missingFields: ['Tipo de ingreso'] },
      });
      expect(till.receiptBlocked()?.key).toBe('pos.fiscal_attributes_missing');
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

    it('opening a shift re-reads it: a range registered meanwhile is in force', async () => {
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
      // What it needs to sell without the server is prepared apart (`OfflineTillStore`).
      await leaveOffline();
      http.expectOne(`${POS}/context`).flush({
        organization: { legalName: 'Tienda', taxId: '130456781', country: 'DO' },
        currency: 'DOP',
        standardTaxRate: 0.18,
        taxRequiresConfiguration: false,
        fiscalReceipt: { required: true, types: ['E32', 'B02'], blocker: null },
      });
      expect(till.receiptBlocked()).toBeNull();
      // The shift's branch decides the warehouse its sales leave from: the stock is read again (INV-07).
      http.expectOne(`${POS}/catalog?terminalId=main`).flush([{ ...coffee, stock: 2 }]);
      expect(till.catalogue()[0].stock).toBe(2);
    });
  });

  it('a difference above what a cashier may close with is refused with both amounts in the till’s currency (INV-03)', () => {
    till.context.set({
      organization: { legalName: 'Tienda', taxId: '130456781', country: 'DO' },
      currency: 'DOP',
      standardTaxRate: 0.18,
      taxRequiresConfiguration: false,
    });
    till.closeShift(750, consentGiven('close_till_shift'), 'Billete roto').subscribe({ error: () => void 0 });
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

  it('a ticket the regime refuses says why, in the till’s language (QA-05)', () => {
    till.add(coffee);
    till.charge(startTender(118)).subscribe({ error: () => void 0 });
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
      till.charge(startTender(118)).subscribe();
      const sale = http.expectOne(`${POS}/sales`);
      expect(sale.request.body).toMatchObject({ customerName: 'Comprador SRL', customerTaxId: '101-23456-3' });
      sale.flush({ id: 'sale-1', total: 118, items: [], payments: [], changeDue: 0, status: 'PAID', createdAt: '' });
      http.expectOne(`${POS}/catalog?terminalId=main`).flush([coffee]);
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
  describe('discounts at the till (audit 2026-11-07, INV-04)', () => {
    const tea: CatalogueItem = { ...coffee, id: 'p2', name: 'Té', sku: 'TE', barcode: '747', price: 50 };
    const organization = { legalName: 'Tienda', taxId: '130456781', country: 'DO' };
    const context = (cashierDiscountLimitBps?: number) =>
      till.context.set({
        organization,
        currency: 'DOP',
        standardTaxRate: 0.18,
        taxRequiresConfiguration: false,
        ...(cashierDiscountLimitBps === undefined ? {} : { cashierDiscountLimitBps }),
      });
    /** Who is signed in at the till, with these permissions (a cashier, or a supervisor). */
    const signIn = (permissions: string[]) => {
      TestBed.inject(AuthService).resolveSession().subscribe();
      http.expectOne(`${environment.apiUrl}/auth/session`).flush({
        authenticated: true,
        user: { id: 'u1', email: 'qa-cajero@example.test', permissions },
      });
    };
    const CASHIER = ['pos:view', 'pos:operate'];
    const SUPERVISOR = ['pos:view', 'pos:operate', 'pos:manage_shifts'];

    it('sends each line with its own discount and its share of the ticket’s, the totals net of them', () => {
      context(10_000);
      signIn(CASHIER);
      till.add(coffee, 2);
      till.add(tea);
      expect(till.setLineDiscount('p1', { kind: 'percent', value: 10 })).toBe(true);
      // 23.00 off the ticket, spread over what the lines come to after their own: 180 and 50.
      expect(till.setTicketDiscount({ kind: 'amount', value: 23 })).toBe(true);
      expect(till.totals()).toMatchObject({ gross: 250, discount: 43, subtotal: 207, tax: 37.26, total: 244.26 });

      till.charge(startTender(244.26)).subscribe();
      const sale = http.expectOne(`${POS}/sales`);
      expect(sale.request.body).toMatchObject({
        items: [
          { productId: 'p1', price: 100, quantity: 2, discountAmount: 38 },
          { productId: 'p2', price: 50, quantity: 1, discountAmount: 5 },
        ],
        subtotal: 207,
        tax: 37.26,
        total: 244.26,
      });
      sale.flush({ id: 'sale-1', total: 244.26, items: [], payments: [], changeDue: 0, status: 'PAID', createdAt: '' });
      http.expectOne(`${POS}/catalog?terminalId=main`).flush([coffee, tea]);
      // The next customer's ticket starts without this one's discounts.
      expect(till.lines()).toEqual([]);
      expect(till.ticketDiscount()).toBeNull();
    });

    it('a line without a discount is sent as it always was', () => {
      context(10_000);
      signIn(CASHIER);
      till.add(coffee);
      till.add(tea);
      till.setLineDiscount('p1', { kind: 'amount', value: 5 });
      till.charge(startTender(171.1)).subscribe({ error: () => void 0 });
      const sale = http.expectOne(`${POS}/sales`);
      expect(sale.request.body.items[0].discountAmount).toBe(5);
      expect(sale.request.body.items[1]).not.toHaveProperty('discountAmount');
      sale.error(new ProgressEvent('error'), { status: 0 });
    });

    it('refuses a cashier a discount past the company’s limit, naming the product and the limit', () => {
      context(1000);
      signIn(CASHIER);
      till.add(coffee);
      expect(till.setLineDiscount('p1', { kind: 'percent', value: 10 })).toBe(true);
      expect(till.setLineDiscount('p1', { kind: 'amount', value: 10.01 })).toBe(false);
      expect(toast['warning']).toHaveBeenCalledWith('pos.discount_needs_supervisor', { product: 'Café', limit: 'n:10' });
      // What was granted before stays.
      expect(till.lines()[0].discount).toEqual({ kind: 'percent', value: 10 });
      // A ticket discount on top would take the line past the limit as well.
      expect(till.setTicketDiscount({ kind: 'percent', value: 1 })).toBe(false);
      expect(till.ticketDiscount()).toBeNull();
      // Taking a discount off is never refused.
      expect(till.setLineDiscount('p1', null)).toBe(true);
      expect(till.lines()[0].discount).toBeNull();
    });

    it('where only a supervisor grants discounts, a cashier is told so', () => {
      context(0);
      signIn(CASHIER);
      till.add(coffee);
      expect(till.setLineDiscount('p1', { kind: 'percent', value: 1 })).toBe(false);
      expect(toast['warning']).toHaveBeenCalledWith('pos.discount_supervisor_only', { product: 'Café' });
    });

    it('a supervisor signed in at the till grants any discount', () => {
      context(0);
      signIn(SUPERVISOR);
      till.add(coffee);
      expect(till.setLineDiscount('p1', { kind: 'percent', value: 50 })).toBe(true);
      expect(till.discountPastLimit()).toBeNull();
      expect(till.totals()).toMatchObject({ discount: 50, subtotal: 50, tax: 9, total: 59 });
    });

    it('a till that does not know the policy offers no discount', () => {
      context();
      signIn(SUPERVISOR);
      till.add(coffee);
      expect(till.discountsOffered()).toBe(false);
      expect(till.setLineDiscount('p1', { kind: 'percent', value: 5 })).toBe(false);
      expect(till.setTicketDiscount({ kind: 'percent', value: 5 })).toBe(false);
      expect(till.totals().discount).toBe(0);
    });

    it('a discount that ends up past the limit stops the charge before anything is sent', () => {
      context(1000);
      signIn(CASHIER);
      till.add(coffee, 2);
      // 20.00 off 200.00: 10 %, within the limit…
      expect(till.setLineDiscount('p1', { kind: 'amount', value: 20 })).toBe(true);
      // …until one unit goes back to the shelf: 20.00 off 100.00.
      till.setQuantity('p1', 1);
      expect(till.discountPastLimit()).toEqual({
        key: 'pos.discount_needs_supervisor',
        params: { product: 'Café', limit: 'n:10' },
      });
      let failed: unknown = null;
      till.charge(startTender(94.4)).subscribe({ error: (error) => (failed = error) });
      expect((failed as Error).message).toBe('pos.discount_needs_supervisor');
      expect(toast['error']).toHaveBeenCalledWith('pos.discount_needs_supervisor', { product: 'Café', limit: 'n:10' });
      http.expectNone(`${POS}/sales`);
    });

    it('a refusal from the server re-reads the policy and names the limit as the reader writes it', () => {
      context(1000);
      signIn(CASHIER);
      till.add(coffee);
      till.setLineDiscount('p1', { kind: 'percent', value: 10 });
      till.charge(startTender(106.2)).subscribe({ error: () => void 0 });
      http.expectOne(`${POS}/sales`).flush(
        { messageKey: 'pos.discount_needs_supervisor', params: { product: 'Café', limit: 5 } },
        { status: 403, statusText: 'Forbidden' },
      );
      expect(toast['error']).toHaveBeenCalledWith('pos.discount_needs_supervisor', { product: 'Café', limit: 'n:5' });
      // The limit was lowered meanwhile: the till now says so on the ticket and does not charge it.
      http.expectOne(`${POS}/context`).flush({
        organization,
        currency: 'DOP',
        standardTaxRate: 0.18,
        taxRequiresConfiguration: false,
        cashierDiscountLimitBps: 500,
      });
      expect(till.discountPastLimit()).toEqual({
        key: 'pos.discount_needs_supervisor',
        params: { product: 'Café', limit: 'n:5' },
      });
      expect(till.lines()[0].discount).toEqual({ kind: 'percent', value: 10 });
    });

    it('a parked ticket keeps its discounts; clearing the ticket drops them', () => {
      context(10_000);
      signIn(CASHIER);
      till.add(coffee);
      till.setLineDiscount('p1', { kind: 'amount', value: 10 });
      till.setTicketDiscount({ kind: 'percent', value: 5 });
      expect(till.park()).toBe(true);
      expect(till.ticketDiscount()).toBeNull();
      till.catalogue.set([coffee]);
      till.recall(till.parked()[0].id);
      expect(till.lines()[0].discount).toEqual({ kind: 'amount', value: 10 });
      expect(till.ticketDiscount()).toEqual({ kind: 'percent', value: 5 });
      // 10.00 off the line, then 5 % of the 90.00 left: 4.50.
      expect(till.totals()).toMatchObject({ gross: 100, discount: 14.5, subtotal: 85.5 });
      till.clearTicket();
      expect(till.ticketDiscount()).toBeNull();
      expect(till.lines()).toEqual([]);
    });

    it('a sale rung offline carries its discounts, on the ticket and to the server', async () => {
      localStorage.setItem(
        'virtex.pos.offline.holding.main',
        JSON.stringify({
          numbers: [{ fiscalNumber: 'B0200000051', documentType: 'B02', expiresOn: '2099-12-31' }],
          contingencyRequired: false,
          contingencyCoveredUntil: null,
        }),
      );
      context(10_000);
      signIn(CASHIER);
      till.add(coffee);
      till.setLineDiscount('p1', { kind: 'percent', value: 10 });
      let sale: PosSale | null = null;
      till.charge({ ...startTender(106.2), cash: 110 }).subscribe((value) => (sale = value));
      http.expectOne(`${POS}/sales`).error(new ProgressEvent('error'), { status: 0 });
      await settle();
      expect(sale).toMatchObject({
        subtotal: 90,
        discountTotal: 10,
        tax: 16.2,
        total: 106.2,
        changeDue: 3.8,
        items: [{ productId: 'p1', discountAmount: 10, lineSubtotal: 90, lineTax: 16.2 }],
      });
      const queued = JSON.parse(localStorage.getItem('virtex.pos.offline.queue.main') ?? '[]');
      expect(queued[0].payload.items[0]).toMatchObject({ productId: 'p1', discountAmount: 10 });
      expect(queued[0].payload).toMatchObject({ subtotal: 90, tax: 16.2, total: 106.2 });
      // The till hands it over at once; still unreachable, it stays queued.
      http.match(() => true).forEach((request) => request.error(new ProgressEvent('error'), { status: 0 }));
      await settle();
    });
  });

  // ── Store devices (V6) ────────────────────────────────────────────────────────────────────

  describe('weighed products and scanned labels (V6)', () => {
    const cheese: CatalogueItem = { ...coffee, id: 'w1', name: 'QA-Queso', barcode: null, sku: 'QA-QSO', unitOfMeasure: 'KG', price: 400, taxRate: 0, stock: 10, weighed: true, scalePlu: '123' };
    const pills: CatalogueItem = { ...coffee, id: 's1', name: 'QA-Tabletas', barcode: '7460000000017', trackingMethod: 'SERIAL_NUMBER', stock: 3 };

    beforeEach(() => {
      till.catalogue.set([coffee, cheese, pills]);
      till.context.set({ scaleLabelFormats: [{ prefix: '20', prefixes: ['20'], pluDigits: 5, value: 'WEIGHT', decimals: 3, weightUnit: 'KG', valueCheckDigit: false }] } as never);
    });

    it('asks for a weight before adding a product sold by weight, and adds what the scale read', () => {
      expect(till.add(cheese)).toBe(true);
      expect(till.lines()).toHaveLength(0);
      expect(till.weighPending()).toBe(cheese);
      expect(till.addWeighed(0)).toBe(false);
      expect(till.addWeighed(1.235)).toBe(true);
      expect(till.weighPending()).toBeNull();
      expect(till.lines()[0]).toMatchObject({ productId: 'w1', quantity: 1.235, weighed: true });
    });

    it('re-weighs to grow a weighed line, and says how to make it smaller', () => {
      till.add(cheese, 1);
      till.increment('w1', 1);
      expect(till.weighPending()).toBe(cheese);
      till.cancelWeigh();
      till.increment('w1', -1);
      expect(till.lines()[0].quantity).toBe(1);
      expect(toast['info']).toHaveBeenCalledWith('pos.weigh.remove_to_reweigh', { name: 'QA-Queso' });
    });

    it('adds a scale label with its weight, and a GS1 code with its serial, in one scan', () => {
      expect(till.addByCode('2000123012353')).toBe(true);
      expect(till.lines()[0]).toMatchObject({ productId: 'w1', quantity: 1.235 });
      expect(till.addByCode('(01)07460000000017(21)QA-S-1')).toBe(true);
      expect(till.lines()[1]).toMatchObject({ productId: 's1', serials: ['QA-S-1'] });
      expect(till.serialPending()).toBeNull();
    });

    it('tells the cashier why a label was refused, and leaves unknown codes to the search', () => {
      expect(till.addByCode('2009999012351')).toBe(true);
      expect(toast['warning']).toHaveBeenCalledWith('pos.scan.scale_plu_unknown', { plu: '9999' });
      expect(till.addByCode('(01)07460000000017(17)200101')).toBe(true);
      expect(toast['warning']).toHaveBeenCalledWith('pos.scan.gs1_expired', { name: 'QA-Tabletas', expiry: '2020-01-01' });
      expect(till.addByCode('NADA')).toBe(false);
      expect(till.lines()).toHaveLength(0);
    });
  });

  describe('opening the drawer with no sale (V6)', () => {
    it('records the opening on the shift first, and says when no drawer is wired to pulse', () => {
      let opened: boolean | undefined;
      till.openDrawerWithoutSale('QA-cambio para el cliente', consentGiven('open_till_drawer')).subscribe((result) => (opened = result));
      const request = http.expectOne(`${POS}/shifts/s1/drawer-openings`);
      expect(request.request.method).toBe('POST');
      expect(request.request.body).toEqual({ reason: 'QA-cambio para el cliente' });
      request.flush({ id: 'o1' });
      return settle().then(() => {
        expect(opened).toBe(false);
        expect(toast['warning']).toHaveBeenCalledWith('pos.drawer.recorded_not_opened');
      });
    });

    it('does not open the drawer when the server refuses to record it', () => {
      till.openDrawerWithoutSale('QA-sin permiso', consentGiven('open_till_drawer')).subscribe({ error: () => undefined });
      http.expectOne(`${POS}/shifts/s1/drawer-openings`).flush({ message: 'pos.forbidden' }, { status: 403, statusText: 'Forbidden' });
      expect(toast['error']).toHaveBeenCalled();
      expect(toast['warning']).not.toHaveBeenCalled();
    });
  });
});

