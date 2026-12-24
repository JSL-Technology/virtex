import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import { LocaleStore, VirtexTranslateStore } from '@virtex/shared/ui-i18n';
import { Observable, of, throwError } from 'rxjs';
import catalogue from '../../assets/i18n/es.json';
import { MemoryStore } from '../../testing/memory-store';
import { CompanyKey, companyKey, sealedKit, useWebCrypto } from '../../testing/signing-kit';
import { AuthService } from '../core/auth.service';
import { ConnectivityService } from '../core/connectivity.service';
import { OfflineSignerService } from '../core/offline-signer.service';
import { OfflineStore } from '../core/offline-store.service';
import { PosApiService, PosShift, ProcessSalePayload } from '../core/pos-api.service';
import { ToastService } from '../core/toast.service';
import { CartLine, Discount, cartTotals, priceLines } from '../domain/cart';
import type { OfflineHolding, QueuedSale } from '../domain/offline-sale';
import { OfflineOrder, OfflineTillStore } from './offline-till.store';

const SCOPE = 'org-1.main';
const unreachable = () => throwError(() => new HttpErrorResponse({ status: 0 }));
const refuse = (messageKey: string, params: object = {}, status = 400) =>
  throwError(() => new HttpErrorResponse({ status, error: { messageKey, params } }));

const paper = (n: number) => ({ fiscalNumber: `B02000000${n}`, documentType: 'B02', expiresOn: '2099-12-31' });
const electronic = (type: 'E32' | 'E31', n: number) => ({ fiscalNumber: `${type}00000000${n}`, documentType: type, expiresOn: type === 'E31' ? '2099-12-31' : null, electronic: true });

/** The till on its own: what it keeps ready, what it rings, and what it hands over afterwards. */
describe('OfflineTillStore', () => {
  let company: CompanyKey;
  let kept: MemoryStore;
  let store: OfflineTillStore;
  let signer: OfflineSignerService;
  let connectivity: ConnectivityService;
  let api: Record<string, jest.Mock>;
  let toast: Record<string, jest.Mock>;
  const user = signal<{ id: string; organizationId: string } | null>(null);

  const settle = async () => {
    for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setTimeout(resolve, 0));
  };
  const inStore = <T>(what: string, scope = SCOPE) => kept.kept.get(`${what}.${scope}`) as T;
  const numbersKept = () => inStore<OfflineHolding>('holding').numbers.map((number) => number.fiscalNumber);

  const shift = (over: Partial<PosShift> = {}): PosShift => ({
    id: 's1', terminalId: 'main', userId: 'u1', status: 'OPEN', openingBalance: 0, salesTotal: 0, salesCount: 0, openedAt: '2026-12-22T12:00:00.000Z', ...over,
  });
  const line: CartLine = { productId: 'p1', name: 'Café', sku: 'CAF', price: 100, quantity: 1, taxRate: 0.18, kind: 'GOOD', stock: 5 };
  /** A ticket's lines and totals, as the till charges them. */
  const charged = (lines: CartLine[], ticket: Discount | null = null) => ({ lines: priceLines(lines, ticket), totals: cartTotals(lines, 0.18, ticket) });
  const order = (over: Partial<OfflineOrder> = {}): OfflineOrder => ({
    shift: shift(), ...charged([line]), payments: [{ method: 'cash', amount: 200 }], changeDue: 82,
    customerName: '', customerTaxId: '', attemptKey: null, ...over,
  });
  const queued = (key: string, fiscalNumber: string, over: Partial<QueuedSale> = {}): QueuedSale =>
    ({
      key,
      payload: { terminalId: 'main', items: [], subtotal: 100, tax: 18, total: 118, payments: [], offline: { fiscalNumber, issuedAt: '2026-12-11T14:00:00.000Z' } },
      sale: { id: `offline-${key}` },
      ...over,
    }) as unknown as QueuedSale;

  beforeAll(() => {
    useWebCrypto();
    company = companyKey();
  });

  beforeEach(() => {
    localStorage.clear();
    user.set({ id: 'u1', organizationId: 'org-1' });
    kept = new MemoryStore();
    toast = { success: jest.fn(), error: jest.fn(), warning: jest.fn(), info: jest.fn() };
    api = {
      signingState: jest.fn(() => of({ available: false, leaseHours: 72, device: null })),
      requestSigningDevice: jest.fn(),
      signingKit: jest.fn(),
      offlineNumbers: jest.fn(() => of({ numbers: [], contingencyRequired: true })),
      reserveOfflineNumbers: jest.fn(() => of({ numbers: [], contingencyRequired: true })),
      releaseOfflineNumbers: jest.fn(() => of(null)),
      offlineDuplicates: jest.fn(() => of([])),
      processSale: jest.fn(() => of({ id: 'sale' })),
      declareContingency: jest.fn(() => of({ id: 'c1' })),
      sale: jest.fn(),
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: PosApiService, useValue: api },
        { provide: OfflineStore, useValue: kept },
        { provide: AuthService, useValue: { user } },
        { provide: ToastService, useValue: toast },
        { provide: TranslateService, useValue: { instant: (key: string) => `t:${key}` } },
        { provide: VirtexTranslateStore, useValue: { canWord: (_: unknown, key: string) => key in catalogue } },
        { provide: LocaleStore, useValue: { today: (at = new Date()) => at.toISOString().slice(0, 10) } },
      ],
    });
    store = TestBed.inject(OfflineTillStore);
    signer = TestBed.inject(OfflineSignerService);
    connectivity = TestBed.inject(ConnectivityService);
    TestBed.tick();
  });

  afterEach(async () => {
    signer.drop();
    const timer = store['retryTimer'];
    if (timer) clearTimeout(timer);
    await settle();
  });

  /** A till whose company let it sign, holding what its policy says. */
  const authorised = async (numbers = [electronic('E32', 51), electronic('E32', 52), electronic('E31', 11), paper(71)]) => {
    const device = { id: 'd1', status: 'PENDING', verificationCode: 'ABCD', requestedAt: '', authorizedAt: null, revokedAt: null, revokeReason: null };
    api['signingState'].mockImplementation(() => of({ available: true, leaseHours: 72, device: null }));
    api['requestSigningDevice'].mockImplementation(() => of({ available: true, leaseHours: 72, device }));
    await signer.refresh(false);
    await signer.request();
    const { publicKey } = kept.kept.get(`signing.device.${SCOPE}`) as { publicKey: string };
    api['signingState'].mockImplementation(() => of({ available: true, leaseHours: 72, device: { ...device, status: 'AUTHORIZED' } }));
    api['signingKit'].mockImplementation(() => of(sealedKit(company, publicKey)));
    api['reserveOfflineNumbers'].mockImplementation(() => of({ numbers, contingencyRequired: true, contingencyCoveredUntil: null, contingencyTermDays: 15 }));
    await store.prepare(true);
  };

  describe('on a device that signs (R-05)', () => {
    it('rings a sale on an electronic document it signs, kept before the ticket, and sends that very document', async () => {
      await authorised();
      expect(api['reserveOfflineNumbers']).toHaveBeenCalledWith('main', 'd1', expect.any(String));
      connectivity.online.set(false);
      expect(store.outlook()).toEqual({ route: 'ELECTRONIC', count: 2, refusal: null });
      expect(store.signsUntil()).toBeTruthy();

      const { sale, route } = await store.ring(order({ attemptKey: 'perdido' }));
      expect(route).toBe('ELECTRONIC');
      expect(sale).toMatchObject({ fiscalNumber: 'E320000000051', fiscalDocumentType: 'E32', offline: true });
      expect(sale.fiscalStamp).toMatchObject({ status: 'CONTINGENCY', contingencyLegend: 't:invoice.pdf.contingency_legend_do' });
      expect(sale.fiscalStamp).not.toHaveProperty('contingencyLegendKey');
      const [waiting] = inStore<QueuedSale[]>('queue');
      expect(waiting.key).toBe(sale.id);
      expect(waiting.payload.items[0]).toMatchObject({ taxRate: 0.18, isService: false });
      expect(waiting.payload.offline).toMatchObject({ fiscalNumber: 'E320000000051', saleId: sale.id, attemptKey: 'perdido' });
      expect(waiting.payload.offline.document?.leaseId).toBe(signer.authorization()?.leaseId);
      expect(waiting.payload.offline.document?.payload).toContain('<eNCF>E320000000051</eNCF>');
      expect(waiting.contingency).toBeUndefined();
      expect(numbersKept()).not.toContain('E320000000051');

      connectivity.online.set(true);
      await store.sync();
      expect(api['processSale']).toHaveBeenCalledWith(waiting.payload, waiting.key);
      expect(inStore<QueuedSale[]>('queue')).toEqual([]);
    });

    it('keeps the discount and the serials of each line, on its document and in what it hands over', async () => {
      await authorised();
      connectivity.online.set(false);
      const ticket = charged([{ ...line, discount: { kind: 'percent', value: 10 }, serials: ['IMEI-1'] }], { kind: 'amount', value: 5 });
      const { sale } = await store.ring(order({ ...ticket, payments: [{ method: 'card', amount: 100.3 }], changeDue: 0 }));
      expect(sale).toMatchObject({ subtotal: 85, discountTotal: 15, tax: 15.3, total: 100.3, items: [expect.objectContaining({ discountAmount: 15, lineSubtotal: 85 })] });
      const [{ payload }] = inStore<QueuedSale[]>('queue');
      expect(payload.items).toEqual([expect.objectContaining({ price: 100, quantity: 1, discountAmount: 15, lots: [{ code: 'IMEI-1', quantity: 1 }], taxRate: 0.18, isService: false })]);
      expect(payload.offline.document?.payload).toContain('<DescuentoMonto>15.00</DescuentoMonto>');
    });

    it('hands a taxpayer their own document, and none once those run out', async () => {
      await authorised();
      connectivity.online.set(false);
      const buyer = order({ customerName: 'Ferretería Sol SRL', customerTaxId: '101123451' });
      const { sale } = await store.ring(buyer);
      expect(sale).toMatchObject({ fiscalNumber: 'E310000000011', customerTaxId: '101123451' });
      expect(store.buyerOutlook().refusal).toBe('pos.offline_sale.no_taxpayer_numbers');
      await expect(store.ring(buyer)).rejects.toMatchObject({ messageKey: 'pos.offline_sale.no_taxpayer_numbers' });
      expect(store.outlook().route).toBe('ELECTRONIC');
    });

    it('spends no number on a document the authority would refuse', async () => {
      await authorised();
      connectivity.online.set(false);
      const before = numbersKept();
      const large = order({ ...charged([{ ...line, price: 250_000 }]), payments: [{ method: 'card', amount: 295_000 }], changeDue: 0 });
      await expect(store.ring(large)).rejects.toMatchObject({ messageKey: 'einvoicing.do.consumo_above_threshold_requires_buyer' });
      expect(numbersKept()).toEqual(before);
      expect(inStore('queue')).toBeUndefined();
      expect(store.outlook().route).toBe('ELECTRONIC');
    });

    it('goes back to what a till without a key may do when the key does not work', async () => {
      await authorised();
      connectivity.online.set(false);
      jest.spyOn(signer, 'issue').mockRejectedValue(new Error('OperationError'));
      // Paper needs a contingency that nobody declared.
      await expect(store.ring(order())).rejects.toMatchObject({ messageKey: 'pos.offline_sale.contingency_not_declared' });
      expect(signer.problem()?.key).toBe('pos.offline_signing.kit_unusable');
      expect(numbersKept()).toHaveLength(4);
    });

    it('prints on paper first while a declared contingency lasts, as the server does', async () => {
      await authorised();
      api['offlineNumbers'].mockImplementation(() => of({ ...inStore<OfflineHolding>('holding'), contingencyCoveredUntil: '2099-01-01T00:00:00.000Z' }));
      await store.refreshHolding();
      connectivity.online.set(false);
      expect((await store.ring(order())).sale.fiscalNumber).toBe('B0200000071');
    });

    it('never dates a sale before the shift it belongs to', async () => {
      await authorised();
      connectivity.online.set(false);
      const openedAt = new Date(Date.now() + 20_000).toISOString();
      expect((await store.ring(order({ shift: shift({ openedAt }) }))).sale.createdAt).toBe(openedAt);
    });

    it('forgets the key when the shift closes', async () => {
      await authorised();
      store.shiftClosed();
      expect(store.signsUntil()).toBeNull();
      expect(store.outlook().refusal).toBe('pos.offline_sale.contingency_not_declared');
    });
  });

  describe('the numbers it keeps', () => {
    const holds = (held: Partial<OfflineHolding>) => {
      api['offlineNumbers'].mockImplementation(() => of({ numbers: [], contingencyRequired: false, ...held }));
      return store.refreshHolding();
    };

    it('never takes back a number it printed, however old what the server answers with', async () => {
      await holds({ numbers: [paper(51), paper(52)] });
      connectivity.online.set(false);
      await store.ring(order());
      connectivity.online.set(true);
      await store.sync();
      expect(inStore<QueuedSale[]>('queue')).toEqual([]);
      // Asked before the sale arrived, answered after: the number still looks free in it.
      await holds({ numbers: [paper(51), paper(52)] });
      expect(numbersKept()).toEqual(['B0200000052']);
      // Remembered for as long as the server may still list it, and no longer than it needs to be.
      expect(Object.keys(inStore('spent'))).toEqual(['B0200000051']);
      const later = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 8 * 24 * 3_600_000);
      await holds({ numbers: [paper(52)] });
      expect(inStore('spent')).toEqual({});
      later.mockRestore();
    });

    it('gives back what the company no longer wants it to hold, once it is erased here', async () => {
      api['releaseOfflineNumbers'].mockImplementation(() => {
        expect(numbersKept()).toEqual(['B0200000051']);
        return of(null);
      });
      await holds({ numbers: [paper(51), paper(52), paper(53)], targets: [{ documentType: 'B02', count: 1 }] });
      expect(api['releaseOfflineNumbers']).toHaveBeenCalledWith('main', ['B0200000052', 'B0200000053']);
    });

    it('gives back the electronic ones of a device it stopped being, and keeps them while it cannot tell', async () => {
      await authorised();
      const unknown = jest.spyOn(signer, 'status').mockReturnValue('UNKNOWN');
      await holds({ numbers: [paper(71)] });
      expect(numbersKept()).toEqual(['B0200000071', 'E320000000051', 'E320000000052', 'E310000000011']);
      expect(api['releaseOfflineNumbers']).not.toHaveBeenCalled();
      unknown.mockRestore();
      await holds({ numbers: [paper(71)] });
      expect(api['releaseOfflineNumbers']).toHaveBeenCalledWith('main', ['E320000000051', 'E320000000052', 'E310000000011']);
      expect(numbersKept()).toEqual(['B0200000071']);
    });

    it('two sales rung at once take two numbers', async () => {
      await holds({ numbers: [paper(51), paper(52)] });
      connectivity.online.set(false);
      const [one, two] = await Promise.all([store.ring(order()), store.ring(order())]);
      expect([one.sale.fiscalNumber, two.sale.fiscalNumber]).toEqual(['B0200000051', 'B0200000052']);
      expect(inStore<QueuedSale[]>('queue')).toHaveLength(2);
    });

    it('rings nothing on a comprobante past its authorisation', async () => {
      await holds({ numbers: [{ ...paper(51), expiresOn: '2020-12-31' }] });
      connectivity.online.set(false);
      await expect(store.ring(order())).rejects.toMatchObject({ messageKey: 'pos.offline_sale.no_numbers' });
    });
  });

  describe('handing the sales over', () => {
    it('sends them oldest first with the key they were rung with, and keeps what the server refuses', async () => {
      kept.kept.set(`queue.${SCOPE}`, [queued('k1', 'B0200000049'), queued('k2', 'B0200000050')]);
      api['processSale'].mockImplementation((_: ProcessSalePayload, key: string): Observable<unknown> =>
        key === 'k1' ? of({ id: 'sale-49' }) : refuse('einvoicing.paper_document_requires_contingency', { type: 'B02', electronic: 'E32', authority: 'DGII' }),
      );
      const delivered = jest.fn();
      store.delivered.subscribe(delivered);
      await store.sync();
      await store.sync();

      expect(api['processSale'].mock.calls.map(([, key]) => key)).toEqual(['k1', 'k2', 'k2']);
      expect(store.queue()).toHaveLength(1);
      expect(store.queue()[0].errorKey).toBe('einvoicing.paper_document_requires_contingency');
      expect(store.refusalParams(store.queue()[0])).toEqual({ type: 'B02', electronic: 'E32', authority: 'DGII' });
      expect(toast['success']).toHaveBeenCalledWith('pos.offline_sale.synced', { count: 1 });
      expect(delivered).toHaveBeenCalledTimes(1);
      // The same refusal, retried, is said once.
      expect(toast['error']).toHaveBeenCalledTimes(1);
      expect(toast['error']).toHaveBeenCalledWith('pos.offline_sale.sync_refused_count', { count: 1 });
    });

    it('stops at the first one the server does not answer, and knows it is cut off', async () => {
      kept.kept.set(`queue.${SCOPE}`, [queued('k1', 'B0200000049'), queued('k2', 'B0200000050')]);
      api['processSale'].mockImplementation(unreachable);
      await store.sync();
      expect(api['processSale']).toHaveBeenCalledTimes(1);
      expect(store.offline()).toBe(true);
      expect(inStore<QueuedSale[]>('queue')).toHaveLength(2);
      // A refusal is an answer.
      api['offlineNumbers'].mockImplementation(() => refuse('errors.forbidden', {}, 403));
      await store.refreshHolding();
      expect(store.offline()).toBe(false);
    });

    it('never shows the name of a refusal it has no words for', async () => {
      kept.kept.set(`queue.${SCOPE}`, [queued('k1', 'B0200000049')]);
      api['processSale'].mockImplementation(() => refuse('payroll.not_a_reason_of_the_till'));
      await store.sync();
      expect(store.queue()[0].errorKey).toBe('pos.offline_sale.sync_refused');
    });

    it('sends again, as a sale of its own, one an earlier version rang under a key the server had used', async () => {
      kept.kept.set(`queue.${SCOPE}`, [queued('k1', 'B0200000049')]);
      api['processSale'].mockImplementation((_: ProcessSalePayload, key: string): Observable<unknown> => (key === 'k1' ? refuse('common.idempotency_key_reused', {}, 409) : of({ id: 'sale-49' })));
      const pair = { offline: { fiscalNumber: 'B0200000049' }, online: { id: 'sale-1' } };
      api['offlineDuplicates'].mockImplementation(() => of([pair]));
      await store.sync();
      const [, [payload, key]] = api['processSale'].mock.calls;
      expect(key).not.toBe('k1');
      expect(payload.offline).toMatchObject({ fiscalNumber: 'B0200000049', attemptKey: 'k1' });
      expect(store.pending()).toBe(0);
      // And somebody is told that the purchase is there twice.
      expect(store.duplicates()).toEqual([pair]);
    });

    it('registers the contingency and hands over the sales that waited for it', async () => {
      const contingency = { reference: 'OV-2026-000123', attestedAt: '2026-12-11T13:40:00.000Z', attestedBy: 'u1' };
      kept.kept.set(`queue.${SCOPE}`, [queued('k1', 'B0200000049', { contingency }), queued('k2', 'B0200000050', { contingency })]);
      api['processSale'].mockImplementation(() => refuse('einvoicing.paper_document_requires_contingency'));
      await store.sync();
      expect(store.contingencyUndeclared()).toEqual({ sales: 2, since: '2026-12-11T13:40:00.000Z', reference: 'OV-2026-000123' });

      api['processSale'].mockImplementation(() => of({ id: 'sale' }));
      const declaration = { scope: 'TOTAL' as const, reason: 'Sin internet', authorityReference: 'OV-2026-000123', startedAt: '2026-12-11T13:40:00.000Z' };
      store.declareContingency(declaration).subscribe();
      await settle();
      expect(api['declareContingency']).toHaveBeenCalledWith(declaration);
      expect(store.pending()).toBe(0);
      expect(store.contingencyUndeclared()).toBeNull();
    });
  });

  describe('whose it is', () => {
    it('one company’s numbers and unsent sales are never another’s', async () => {
      kept.kept.set(`queue.${SCOPE}`, [queued('k1', 'B0200000049', { errorKey: 'x' })]);
      kept.kept.set(`holding.${SCOPE}`, { numbers: [paper(51)], contingencyRequired: false });
      connectivity.online.set(false);
      await store.restore();
      expect(store.pending()).toBe(1);

      user.set({ id: 'u9', organizationId: 'org-2' });
      connectivity.online.set(true);
      await store.restore();
      expect(store.pending()).toBe(0);
      expect(store.holding()).toBeNull();
      expect(api['processSale']).not.toHaveBeenCalled();
      expect(inStore<QueuedSale[]>('queue')).toHaveLength(1);
    });

    it('takes up what an earlier version kept under the till’s name alone, once and by one company', async () => {
      kept.kept.set('queue.main', [queued('k0', 'B0200000048')]);
      kept.kept.set('holding.main', { numbers: [paper(51)], contingencyRequired: false });
      kept.kept.set(`queue.${SCOPE}`, [queued('k1', 'B0200000049')]);
      connectivity.online.set(false);
      await store.restore();
      expect(store.queue().map((sale) => sale.key)).toEqual(['k0', 'k1']);
      expect(store.holding()?.numbers).toHaveLength(1);
      user.set({ id: 'u9', organizationId: 'org-2' });
      await store.restore();
      expect(store.pending()).toBe(0);
      expect(store.holding()).toBeNull();
    });
  });
});
