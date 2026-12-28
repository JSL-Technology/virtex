import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { PosSaleStatus, PosShiftStatus } from '@virtex/shared/types';
import { PosService } from './pos.service';
import { PosSale } from './entities/pos-sale.entity';

/**
 * The rules that make a till trustworthy.
 *
 *  - A terminal has at most one open shift.
 *  - A sale is atomic with the stock it consumes.
 *  - The SERVER prices the sale: from the catalogue, never from the till. The till's amounts are
 *    only what it showed the customer, and a sale whose customer was shown something else is refused.
 *  - A shift is its cashier's; somebody else needs `pos:manage_shifts`.
 *  - Closing a shift cashes it up against the expected drawer.
 */
/** No price list in force: every line at the catalogue price, as before lists applied. */
const noPriceLists = {
  resolve: async (_org: string, _ctx: unknown, queries: Array<{ productId: string; quantity: number }>) =>
    queries.map((q) => ({ ...q, unitPrice: null, priceListId: null, priceListName: null, minQuantity: null })),
  applicableList: async () => null,
  breaks: async () => new Map(),
} as never;

/** No product photos: every product shows the address it was given, or none. */
const noPictures = {
  urlsFor: async (_org: string, products: Array<{ id: string; imageUrl?: string | null }>) =>
    new Map(products.map((product) => [product.id, product.imageUrl ?? null])),
} as never;

describe('PosService', () => {
  const WIDGET = '11111111-1111-4111-8111-111111111111';
  const SERVICE = '22222222-2222-4222-8222-222222222222';
  const cashier = { id: 'cashier-1', organizationId: 'org-1', permissions: ['pos:operate'] } as never;
  const supervisor = {
    id: 'supervisor-1',
    organizationId: 'org-1',
    permissions: ['pos:operate', 'pos:manage_shifts'],
  } as never;

  const catalogue: Record<string, unknown> = {
    [WIDGET]: {
      id: WIDGET, name: 'Widget', price: 10, status: 'Active',
      kind: 'GOOD', taxTreatment: 'TAXED', taxRate: 0.18,
    },
    [SERVICE]: {
      id: SERVICE, name: 'Instalación', price: 50, status: 'Active',
      kind: 'SERVICE', taxTreatment: 'EXEMPT', taxRate: 0,
    },
  };

  /** The market's numbering as the till sees it: by market code, an engine that may hand out a receipt. */
  type TillNumbering = { forCountry: (code: string | null) => { assignTillReceiptNumber?: (...args: never[]) => Promise<unknown> } };
  type TillOrganization = { id: string; country: string | null; taxId: string | null; taxpayerKind?: string; legalName?: string; fiscalProfile?: Record<string, string> };

  const makeService = (
    overrides: { activeShift?: any; inventory?: any; prices?: any; numbering?: TillNumbering; organization?: TillOrganization; submissions?: any; signing?: any; contingencies?: any; offlineNumbers?: any; received?: any; varianceThreshold?: number | null; discountLimitBps?: number; requireCount?: boolean; saleOwners?: { cashier: string | null; owner: string | null } | null } = {},
  ) => {
    const shift = overrides.activeShift ?? null;
    const shiftsRepo: any = {
      findOne: jest.fn().mockResolvedValue(shift),
      create: jest.fn((v) => ({ ...v })),
      save: jest.fn(async (v) => ({ id: 'shift-1', ...v })),
    };
    const salesRepo: any = { find: jest.fn(), findOne: jest.fn(async () => overrides.received ?? null), create: jest.fn(), save: jest.fn() };
    const inventory: any = overrides.inventory ?? { hold: jest.fn().mockResolvedValue(undefined), decreaseStock: jest.fn().mockResolvedValue({ unitCost: 4, lots: [] }) };
    let openedInTime = true;
    const lockedQuery: any = {
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn((_condition: string, parameters?: { latest?: Date }) => {
        // The shift a terminal was on at a moment: none that opened after it.
        if (parameters?.latest) openedInTime = new Date(shift?.openedAt ?? 0) <= parameters.latest;
        return lockedQuery;
      }),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      setParameter: jest.fn().mockReturnThis(),
      setLock: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      getOne: jest.fn(async () => (openedInTime ? shift : null)),
    };
    const manager: any = {
      create: jest.fn((_e, v) => ({ id: 'sale-1', ...v })),
      save: jest.fn(async (_e, v) => ({ id: 'shift-1', ...v })),
      // The drawer's count, note by note (V5).
      insert: jest.fn(async () => undefined),
      find: jest.fn(async () => []),
      findOne: jest.fn(async (entity: { name?: string }, options: { where: { id?: string; organizationId?: string } }) => {
        // The company's settings: the books' currency, which every sale is stated in, and its till
        // policy, what a cashier may close (INV-03) and discount (INV-04) without a supervisor. Told
        // by the entity's name: the settings entity is the organizations module's own.
        if (entity?.name === 'OrganizationSettings') {
          return {
            organizationId: options.where.organizationId ?? 'org-1',
            baseCurrency: 'DOP',
            posCashVarianceApprovalThreshold: overrides.varianceThreshold ?? null,
            posCashierDiscountLimitBps: overrides.discountLimitBps ?? 0,
            posRequireCashCountByDenomination: overrides.requireCount ?? false,
          };
        }
        const id = options.where.id ?? '';
        return id === 'org-1' ? (overrides.organization ?? null) : (catalogue[id] ?? null);
      }),
      createQueryBuilder: jest.fn(() => lockedQuery),
      // The tenant's standard rate, for a product marked taxed with no rate of its own (QA C-08).
      query: jest.fn(async () => [{ rate: 18 }]),
    };
    const dataSource: any = {
      // Reads outside a sale (the till's context) go through the same manager.
      manager,
      transaction: jest.fn(async (cb) => cb(manager)),
      // Whose a sale is: who rang it and whose shift it was on (V5).
      query: jest.fn(async () => (overrides.saleOwners === null ? [] : [overrides.saleOwners ?? { cashier: 'cashier-1', owner: 'cashier-1' }])),
      // The tenant-scoped connection the e-CF is sent on, after the sale commits.
      createQueryRunner: jest.fn(() => ({ connect: jest.fn(), query: jest.fn(), release: jest.fn() })),
      createEntityManager: jest.fn(() => manager),
    };
    const posting: any = {
      post: jest.fn().mockResolvedValue(undefined),
      reverse: jest.fn().mockResolvedValue(undefined),
      postCashVariance: jest.fn().mockResolvedValue(undefined),
    };
    // The market's numbering. By default a market whose till hands out no authority receipt.
    const numbering: TillNumbering = overrides.numbering ?? { forCountry: jest.fn(() => ({})) };
    // The e-CF outbox: by default a market whose regime does not handle the till's document.
    const submissions = overrides.submissions ?? { handles: jest.fn(() => false) };
    const signing = overrides.signing ?? { assertReadyToSign: jest.fn() };
    // No declared contingency, and none needed: the till hands its usual receipt.
    const contingencies = overrides.contingencies ?? {
      paperIssuing: jest.fn(async () => ({ declarationRequired: false, covered: true })),
      assertPaperAllowed: jest.fn(async () => undefined),
    };
    const service = new PosService(shiftsRepo, salesRepo, inventory, dataSource, posting, numbering as never, overrides.prices ?? noPriceLists, noPictures, submissions, signing, contingencies as never, (overrides.offlineNumbers ?? {}) as never, {} as never);
    return { service, shiftsRepo, salesRepo, inventory, manager, lockedQuery, posting, submissions, signing, contingencies };
  };

  const openShift = (over: Record<string, unknown> = {}) => ({
    id: 's1',
    userId: 'cashier-1',
    status: PosShiftStatus.OPEN,
    openingBalance: 100,
    salesTotal: 0,
    salesCount: 0,
    cashSalesTotal: 0,
    ...over,
  });

  it('refuses a second open shift on the same terminal', async () => {
    const { service } = makeService({ activeShift: openShift() });
    await expect(
      service.openShift('org-1', 'cashier-1', { terminalId: 'main', openingBalance: 0 }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  describe('the till’s Idempotency-Key is kept on the sale (audit 2026-12-14, P-01)', () => {
    const online = { terminalId: 'main', items: [{ productId: WIDGET, price: 10, quantity: 1 }], subtotal: 10, tax: 1.8, total: 11.8 };

    it('stores the key in the sale’s own transaction', async () => {
      const { service } = makeService({ activeShift: openShift() });
      const sale = await service.processSale('org-1', cashier, online, 'key-123');
      expect(sale.idempotencyKey).toBe('key-123');
    });

    it('a retry whose first attempt already produced the sale gets that sale, and nothing moves again', async () => {
      const rung = { id: 'sale-rung', idempotencyKey: 'key-123' };
      const { service, inventory } = makeService({ activeShift: openShift(), received: rung });
      await expect(service.processSale('org-1', cashier, online, 'key-123')).resolves.toBe(rung);
      expect(inventory.decreaseStock).not.toHaveBeenCalled();
    });
  });

  it('refuses a sale when no shift is open', async () => {
    const { service } = makeService({ activeShift: null });
    await expect(
      service.processSale('org-1', cashier, {
        terminalId: 'main',
        items: [{ productId: WIDGET, price: 10, quantity: 1 }],
        subtotal: 10,
        tax: 1.8,
        total: 11.8,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('prices every line from the catalogue, moves stock for goods only, and records it atomically', async () => {
    const shift = openShift();
    const { service, inventory, manager } = makeService({ activeShift: shift });

    const sale = await service.processSale('org-1', cashier, {
      terminalId: 'main',
      items: [
        { productId: WIDGET, price: 10, quantity: 2 },
        { productId: SERVICE, price: 50, quantity: 1 },
      ],
      subtotal: 70,
      tax: 3.6,
      total: 73.6,
    });

    expect(inventory.decreaseStock).toHaveBeenCalledTimes(1);
    // Out of the till's branch warehouse, on the kardex as this sale.
    expect(inventory.decreaseStock).toHaveBeenCalledWith(
      WIDGET,
      2,
      manager,
      'org-1',
      expect.objectContaining({ type: 'SALE_DISPATCH', sourceType: 'pos_sale', sourceId: sale.id }),
    );
    expect(sale).toMatchObject({ subtotal: 70, tax: 3.6, total: 73.6, cashierId: 'cashier-1' });
    expect(sale.items[0]).toMatchObject({ productName: 'Widget', lineSubtotal: 20, lineTax: 3.6, taxRate: 0.18 });
    expect(sale.status).toBe(PosSaleStatus.PAID);
    expect(shift.salesCount).toBe(1);
    expect(shift.salesTotal).toBe(73.6);
    expect(shift.cashSalesTotal).toBe(73.6);
  });

  describe('a sale the till rang offline (Instructivo de Contingencia de FE)', () => {
    const RUNG_AT = new Date(Date.now() - 60 * 60 * 1000);
    const reservedRow = {
      id: 'held-1', organizationId: 'org-1', terminalId: 'main', fiscalNumber: 'B0200000051',
      fiscalDocumentType: 'B02', fiscalSequence: 51, fiscalSeries: 'B02', expiresOn: '2027-12-31',
    };
    const offlineNumbers = () => ({
      claim: jest.fn(async () => reservedRow),
      markSpent: jest.fn(async () => undefined),
    });
    const DOMINICAN = { id: 'org-1', country: 'DO', taxId: '131246753', fiscalProfile: { tipoIngreso: '01' } };
    // The catalogue now says 10.00; the customer paid 9.00, as the till showed it before it lost the server.
    const offlineSale = (over: Record<string, unknown> = {}) => ({
      terminalId: 'main',
      items: [{ productId: WIDGET, price: 9, quantity: 1 }],
      subtotal: 9,
      tax: 1.62,
      total: 10.62,
      offline: { fiscalNumber: 'B0200000051', issuedAt: RUNG_AT },
      ...over,
    });

    it('keeps the price paid, prints the reserved number, and is dated and posted when it was rung', async () => {
      const held = offlineNumbers();
      const { service, posting, contingencies } = makeService({
        activeShift: openShift({ openedAt: new Date(Date.now() - 3 * 60 * 60 * 1000) }),
        organization: DOMINICAN,
        offlineNumbers: held,
      });
      const sale = await service.processSale('org-1', cashier, offlineSale() as never);

      expect(sale).toMatchObject({ subtotal: 9, tax: 1.62, total: 10.62, fiscalNumber: 'B0200000051', fiscalDocumentType: 'B02', fiscalSequence: 51 });
      expect(sale.items[0]).toMatchObject({ price: 9, priceListId: null });
      expect(sale.createdAt).toEqual(RUNG_AT);
      expect(sale.offlineSyncedAt).toBeInstanceOf(Date);
      // The contingency that must cover the pre-printed receipt is the one in force when it was printed.
      expect(contingencies.assertPaperAllowed).toHaveBeenCalledWith('org-1', 'B02', null, RUNG_AT, expect.objectContaining({ query: expect.any(Function) }));
      expect(held.claim).toHaveBeenCalledWith(expect.anything(), 'org-1', 'main', 'B0200000051', expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), null);
      expect(held.markSpent).toHaveBeenCalledWith(expect.anything(), reservedRow, sale.id);
      expect(posting.post.mock.calls[0][3]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('answers a second delivery with the sale already received', async () => {
      const received = { id: 'sale-already', fiscalNumber: 'B0200000051' };
      const held = offlineNumbers();
      const { service } = makeService({ activeShift: openShift(), received, offlineNumbers: held });
      await expect(service.processSale('org-1', cashier, offlineSale() as never)).resolves.toBe(received);
      expect(held.claim).not.toHaveBeenCalled();
    });

    it('refuses a taxpayer document, and a moment before the shift opened or ahead of the server', async () => {
      const opened = new Date(Date.now() - 30 * 60 * 1000);
      const { service } = makeService({ activeShift: openShift({ openedAt: opened }), organization: DOMINICAN, offlineNumbers: offlineNumbers() });
      await expect(service.processSale('org-1', cashier, offlineSale() as never)).rejects.toMatchObject({ messageKey: 'pos.offline_moment_invalid' });
      await expect(
        service.processSale('org-1', cashier, offlineSale({ offline: { fiscalNumber: 'B0200000051', issuedAt: new Date(Date.now() + 60 * 60 * 1000) } }) as never),
      ).rejects.toMatchObject({ messageKey: 'pos.offline_moment_invalid' });
      await expect(
        service.processSale('org-1', cashier, offlineSale({
          customerName: 'Comprador SRL', customerTaxId: '131246753',
          offline: { fiscalNumber: 'B0200000051', issuedAt: new Date(Date.now() - 60 * 1000) },
        }) as never),
      ).rejects.toMatchObject({ messageKey: 'pos.offline_buyer_tax_id' });
    });
  });

  describe('the receipt the market hands a consumer at the till (QA R3-C02)', () => {
    const sell = (service: PosService) =>
      service.processSale('org-1', cashier, {
        terminalId: 'main',
        items: [{ productId: WIDGET, price: 10, quantity: 1 }],
        subtotal: 10,
        tax: 1.8,
        total: 11.8,
      });

    it('draws it from the market numbering, and records the consecutive it was drawn as', async () => {
      const assignTillReceiptNumber = jest.fn().mockResolvedValue({
        fiscalNumber: 'B0200000001', documentType: 'B02', expiresAt: '2027-12-31', sequence: 1, series: '',
      });
      const numbering = { forCountry: jest.fn(() => ({ assignTillReceiptNumber })) };
      const { service, inventory } = makeService({
        activeShift: openShift(),
        numbering,
        organization: { id: 'org-1', country: 'DO', taxId: '130456781', taxpayerKind: 'company', legalName: 'QA-Tienda', fiscalProfile: { tipoIngreso: '01' } },
      });

      const sale = await sell(service);

      // Its goods before its number: the order every document takes them in (R-15).
      expect(inventory.hold).toHaveBeenCalledWith(expect.anything(), 'org-1', [WIDGET]);
      expect(inventory.hold.mock.invocationCallOrder[0]).toBeLessThan(assignTillReceiptNumber.mock.invocationCallOrder[0]);

      // The market is asked, by its code — the till does not know which country hands out receipts.
      expect(numbering.forCountry).toHaveBeenCalledWith('DO');
      expect(assignTillReceiptNumber).toHaveBeenCalledWith(expect.objectContaining({ organizationId: 'org-1' }));
      expect(sale).toMatchObject({ fiscalNumber: 'B0200000001', fiscalDocumentType: 'B02', fiscalSequence: 1, fiscalSeries: '' });
    });

    describe('to a buyer who names a tax identifier (crédito fiscal at the till)', () => {
      const organization = { id: 'org-1', country: 'DO', taxId: '130456781', taxpayerKind: 'company', legalName: 'QA-Tienda', fiscalProfile: { tipoIngreso: '01' } };
      const sellTo = (service: PosService, buyer: { customerName?: string; customerTaxId?: string }) =>
        service.processSale('org-1', cashier, {
          terminalId: 'main',
          items: [{ productId: WIDGET, price: 10, quantity: 1 }],
          subtotal: 10,
          tax: 1.8,
          total: 11.8,
          ...buyer,
        });

      it('hands the normalised identifier to the market and keeps it on the sale', async () => {
        const assignTillReceiptNumber = jest.fn().mockResolvedValue({
          fiscalNumber: 'E310000000001', documentType: 'E31', expiresAt: '2027-12-31', sequence: 1, series: '',
        });
        const { service } = makeService({
          activeShift: openShift(),
          numbering: { forCountry: jest.fn(() => ({ assignTillReceiptNumber })) },
          organization,
        });

        const sale = await sellTo(service, { customerName: 'Comprador SRL', customerTaxId: '1-01-23456-3' });

        expect(assignTillReceiptNumber).toHaveBeenCalledWith(expect.objectContaining({ buyerTaxId: '101234563' }));
        expect(sale).toMatchObject({ customerTaxId: '101234563', fiscalDocumentType: 'E31' });
      });

      it('refuses an identifier with no name — a crédito fiscal names who it is for', async () => {
        const assignTillReceiptNumber = jest.fn();
        const { service } = makeService({
          activeShift: openShift(),
          numbering: { forCountry: jest.fn(() => ({ assignTillReceiptNumber })) },
          organization,
        });

        await expect(sellTo(service, { customerTaxId: '101234563' })).rejects.toMatchObject({ message: 'pos.buyer_name_required' });
        expect(assignTillReceiptNumber).not.toHaveBeenCalled();
      });

      it('refuses the sale rather than hand the buyer a consumer receipt when no taxpayer receipt is drawn', async () => {
        const { service } = makeService({
          activeShift: openShift(),
          numbering: { forCountry: jest.fn(() => ({ assignTillReceiptNumber: jest.fn().mockResolvedValue(null) })) },
          organization,
        });

        await expect(sellTo(service, { customerName: 'Comprador SRL', customerTaxId: '101234563' }))
          .rejects.toMatchObject({ message: 'pos.taxpayer_receipt_unavailable', params: { types: 'E31, B01' } });
      });
    });

    describe('under a declared contingency (Decreto 587-24, art. 40.2)', () => {
      const paperReceipt = () =>
        jest.fn().mockResolvedValue({ fiscalNumber: 'B0200000007', documentType: 'B02', expiresAt: '2027-12-31', sequence: 7, series: '' });
      const organization = { id: 'org-1', country: 'DO', taxId: '130456781', taxpayerKind: 'company', legalName: 'QA-Tienda', fiscalProfile: { tipoIngreso: '01' } };

      it('asks for the pre-printed receipt first while a declared contingency covers the till', async () => {
        const assignTillReceiptNumber = paperReceipt();
        const contingencies = {
          paperIssuing: jest.fn(async () => ({ declarationRequired: true, covered: true })),
          assertPaperAllowed: jest.fn(async () => undefined),
        };
        const { service } = makeService({
          activeShift: openShift(),
          numbering: { forCountry: jest.fn(() => ({ assignTillReceiptNumber })) },
          organization,
          contingencies,
        });
        const sale = await sell(service);
        expect(assignTillReceiptNumber).toHaveBeenCalledWith(expect.objectContaining({ preferTraditional: true }));
        // Inside the sale's transaction, through its manager (load probe, 2026-12-14).
        expect(contingencies.assertPaperAllowed).toHaveBeenCalledWith('org-1', 'B02', null, undefined, expect.objectContaining({ query: expect.any(Function) }));
        expect(sale).toMatchObject({ fiscalNumber: 'B0200000007', fiscalDocumentType: 'B02' });
      });

      it('refuses a pre-printed receipt of an electronic issuer that declared none, and posts nothing', async () => {
        const refusal = new BadRequestException('einvoicing.paper_document_requires_contingency');
        const contingencies = {
          paperIssuing: jest.fn(async () => ({ declarationRequired: true, covered: false })),
          assertPaperAllowed: jest.fn(async () => {
            throw refusal;
          }),
        };
        const { service, posting } = makeService({
          activeShift: openShift(),
          numbering: { forCountry: jest.fn(() => ({ assignTillReceiptNumber: paperReceipt() })) },
          organization,
          contingencies,
        });
        await expect(sell(service)).rejects.toBe(refusal);
        expect(posting.post).not.toHaveBeenCalled();
      });
    });

    /** Audit 2026-12-10, C-06: a Dominican company with an e-NCF range hands out an E32. */
    const electronic = (submissions: any = {}, signing: any = { assertReadyToSign: jest.fn() }) =>
      makeService({
        activeShift: openShift(),
        numbering: {
          forCountry: () => ({
            assignTillReceiptNumber: jest.fn().mockResolvedValue({
              fiscalNumber: 'E320000000001', documentType: 'E32', expiresAt: '2027-12-31', sequence: 1, series: '',
            }),
          }),
        },
        organization: { id: 'org-1', country: 'DO', taxId: '130456781', taxpayerKind: 'company', legalName: 'QA-Tienda', fiscalProfile: { tipoIngreso: '01' } },
        submissions: {
          handles: jest.fn(() => true),
          sealsAhead: jest.fn(() => true),
          canTransmit: jest.fn(async () => true),
          registerPendingPosSale: jest.fn(async () => undefined),
          assertPosSaleIssuable: jest.fn(async () => undefined),
          processPosSale: jest.fn(async () => null),
          ...submissions,
        },
        signing,
      });

    describe('the ticket waits for the e-CF to be sealed, and for nothing after it (Informe Técnico e-CF §18.2.3)', () => {
      it('returns once the e-CF is sealed, while the exchange with the DGII is still under way', async () => {
        const processPosSale = jest.fn((_sale: string, _org: string, _onSealed?: () => void, options?: { sealOnly?: boolean }) =>
          options?.sealOnly ? Promise.resolve(null) : new Promise(() => undefined), // the DGII never answers
        );
        const { service } = electronic({ processPosSale });
        await expect(sell(service)).resolves.toMatchObject({ fiscalNumber: 'E320000000001' });
        // Sealed first, on the request's connection; then the exchange, which nobody waits for (P-04).
        await new Promise((resolve) => setImmediate(resolve));
        expect(processPosSale.mock.calls.map((call) => call[3])).toEqual([{ sealOnly: true }, { sealOnly: false }]);
      });

      it('a regime that cannot restore its seal runs one attempt, in its own job, as before', async () => {
        const processPosSale = jest.fn((_sale: string, _org: string, onSealed?: () => void) => {
          onSealed?.();
          return new Promise(() => undefined);
        });
        const { service } = electronic({ processPosSale, sealsAhead: jest.fn(() => false) });
        await expect(sell(service)).resolves.toMatchObject({ fiscalNumber: 'E320000000001' });
        await new Promise((resolve) => setImmediate(resolve));
        expect(processPosSale).toHaveBeenCalledTimes(1);
      });

      it('the exchange starts only once the seal is stored', async () => {
        let sealed!: () => void;
        const processPosSale = jest.fn((_sale: string, _org: string, _onSealed?: () => void, options?: { sealOnly?: boolean }) =>
          options?.sealOnly ? new Promise<null>((resolve) => (sealed = () => resolve(null))) : Promise.resolve(null),
        );
        const { service } = electronic({ processPosSale });
        const sold = sell(service);
        await new Promise((resolve) => setImmediate(resolve));
        expect(processPosSale).toHaveBeenCalledTimes(1);
        sealed();
        await sold;
        await new Promise((resolve) => setImmediate(resolve));
        expect(processPosSale).toHaveBeenCalledTimes(2);
      });

      it('a signer that never finishes holds the till for five seconds at most', async () => {
        jest.useFakeTimers();
        try {
          const { service } = electronic({ processPosSale: jest.fn(() => new Promise(() => undefined)) });
          let done = false;
          const sold = sell(service).then((sale) => ((done = true), sale));
          await jest.advanceTimersByTimeAsync(4_900);
          expect(done).toBe(false);
          await jest.advanceTimersByTimeAsync(200);
          await expect(sold).resolves.toMatchObject({ fiscalNumber: 'E320000000001' });
        } finally {
          jest.useRealTimers();
        }
      });

      it('a transmission that fails does not hold the till either', async () => {
        const { service } = electronic({ processPosSale: jest.fn(async () => Promise.reject(new Error('boom'))) });
        await expect(sell(service)).resolves.toMatchObject({ fiscalNumber: 'E320000000001' });
      });

      it('the ticket carries the stamp of a sale with a comprobante, and asks for none without one', async () => {
        const stamp = { documentType: 'E32', securityCode: 'Ab3dE9' };
        const printedStamp = jest.fn(async () => stamp);
        const { service } = electronic({ printedStamp });
        await expect(service.withFiscalStamp('org-1', { id: 'sale-1', fiscalNumber: 'E320000000001' } as never)).resolves.toMatchObject({
          fiscalStamp: stamp,
        });
        expect(printedStamp).toHaveBeenCalledWith('org-1', { posSaleId: 'sale-1' });
        printedStamp.mockClear();
        await expect(service.withFiscalStamp('org-1', { id: 'sale-2', fiscalNumber: null } as never)).resolves.toMatchObject({ fiscalStamp: null });
        expect(printedStamp).not.toHaveBeenCalled();
      });
    });

    it('owes an electronic receipt to the DGII: the submission commits with the sale', async () => {
      const { service, submissions, signing } = electronic();
      const sale = await sell(service);
      // With the expiry its number was drawn with: the e-CF declares it (QA-06).
      expect(sale).toMatchObject({ fiscalNumber: 'E320000000001', fiscalDocumentType: 'E32', fiscalNumberExpiresAt: '2027-12-31' });
      expect(signing.assertReadyToSign).toHaveBeenCalledWith('org-1', expect.anything());
      expect(submissions.registerPendingPosSale).toHaveBeenCalledWith(expect.objectContaining({ fiscalNumber: 'E320000000001' }), 'DO', expect.anything());
      // Checked as the outbox will build it, inside the same transaction (QA-05).
      expect(submissions.assertPosSaleIssuable).toHaveBeenCalledWith(expect.objectContaining({ fiscalNumber: 'E320000000001' }), expect.anything());
    });

    it('refuses the sale rather than spend an e-NCF nobody can transmit', async () => {
      const { service, submissions } = electronic({ canTransmit: jest.fn(async () => false) });
      await expect(sell(service)).rejects.toMatchObject({ messageKey: 'invoices.transmission_not_configured' });
      expect(submissions.registerPendingPosSale).not.toHaveBeenCalled();
    });

    describe('where the market requires it, no receipt means no sale (audit 2026-11-07, INV-02)', () => {
      it('refuses a Dominican sale when the company has no identifier to issue a comprobante under', async () => {
        const assignTillReceiptNumber = jest.fn();
        const { service, posting, manager } = makeService({
          activeShift: openShift(),
          numbering: { forCountry: () => ({ assignTillReceiptNumber }) },
          organization: { id: 'org-1', country: 'DO', taxId: null, fiscalProfile: { tipoIngreso: '01' } },
        });

        await expect(sell(service)).rejects.toMatchObject({ messageKey: 'pos.issuer_tax_id_required' });
        expect(assignTillReceiptNumber).not.toHaveBeenCalled();
        // Refused inside the sale's transaction: nothing of it is posted or saved.
        expect(posting.post).not.toHaveBeenCalled();
        expect(manager.save).not.toHaveBeenCalledWith(PosSale, expect.anything());
      });

      it('refuses a Dominican sale, before drawing a number, when the company has not answered what every comprobante declares (F-06)', async () => {
        const assignTillReceiptNumber = jest.fn();
        const { service, posting, manager } = makeService({
          activeShift: openShift(),
          numbering: { forCountry: () => ({ assignTillReceiptNumber }) },
          organization: { id: 'org-1', country: 'DO', taxId: '130456781' },
        });

        await expect(sell(service)).rejects.toMatchObject({
          messageKey: 'pos.fiscal_attributes_missing',
          params: { fields: 'Tipo de ingreso' },
        });
        expect(assignTillReceiptNumber).not.toHaveBeenCalled();
        expect(posting.post).not.toHaveBeenCalled();
        expect(manager.save).not.toHaveBeenCalledWith(PosSale, expect.anything());
      });

      it('refuses a Dominican sale when no range is in force for the e-CF or the pre-printed consumo, naming both', async () => {
        const assignTillReceiptNumber = jest.fn().mockResolvedValue(null);
        const { service, posting, manager } = makeService({
          activeShift: openShift(),
          numbering: { forCountry: () => ({ assignTillReceiptNumber }) },
          organization: { id: 'org-1', country: 'DO', taxId: '130456781', fiscalProfile: { tipoIngreso: '01' } },
        });

        await expect(sell(service)).rejects.toMatchObject({
          messageKey: 'pos.consumer_receipt_unavailable',
          params: { types: 'E32, B02' },
        });
        expect(assignTillReceiptNumber).toHaveBeenCalledTimes(1);
        expect(posting.post).not.toHaveBeenCalled();
        expect(manager.save).not.toHaveBeenCalledWith(PosSale, expect.anything());
      });

      it('still hands a ticket with no comprobante where the market\'s till hands out none', async () => {
        const noReceiptMarket = makeService({ activeShift: openShift(), organization: { id: 'org-1', country: 'CO', taxId: '900123456' } });
        expect(await sell(noReceiptMarket.service)).toMatchObject({ fiscalNumber: null, fiscalDocumentType: null });
      });

      it('refuses a buyer\'s identifier where the till issues no taxpayer document, naming the authority', async () => {
        const { service } = makeService({ activeShift: openShift(), organization: { id: 'org-1', country: 'CO', taxId: '900123456' } });
        await expect(
          service.processSale('org-1', cashier, {
            terminalId: 'main',
            items: [{ productId: WIDGET, price: 10, quantity: 1 }],
            subtotal: 10,
            tax: 1.8,
            total: 11.8,
            customerName: 'Comprador SAS',
            customerTaxId: '900765432',
          }),
        ).rejects.toMatchObject({ messageKey: 'pos.buyer_tax_id_not_supported', params: { authority: 'DIAN' } });
      });
    });

    describe('the till learns before its first sale whether it can hand the receipt (INV-02)', () => {
      const withRanges = (live: string[], organization: TillOrganization) => {
        const liveTypes = jest.fn(async () => new Set(live));
        const built = makeService({ numbering: { forCountry: () => ({ assignTillReceiptNumber: jest.fn(), liveTypes }) } as never, organization });
        return { ...built, liveTypes };
      };

      it('is ready with a range in force for either type', async () => {
        const { service, liveTypes } = withRanges(['E32'], { id: 'org-1', country: 'DO', taxId: '130456781', fiscalProfile: { tipoIngreso: '01' } });
        await expect(service.context('org-1')).resolves.toMatchObject({
          buyerTaxIdAccepted: true,
          fiscalReceipt: { required: true, types: ['E32', 'B02'], blocker: null, missingFields: [] },
        });
        expect(liveTypes).toHaveBeenCalledWith(expect.objectContaining({ organizationId: 'org-1', codes: ['E32', 'B02'] }));
      });

      it('names what blocks it, in the order a sale is refused: the identifier, the declared answers, a range in force', async () => {
        const noTaxId = withRanges(['E32'], { id: 'org-1', country: 'DO', taxId: null });
        await expect(noTaxId.service.context('org-1')).resolves.toMatchObject({ fiscalReceipt: { blocker: 'issuer_tax_id' } });
        expect(noTaxId.liveTypes).not.toHaveBeenCalled();

        // Audit 2026-12-13, F-06: every comprobante declares the income type; a company that has not
        // answered it cannot hand one, and the till says which answer is missing before the first sale.
        const unanswered = withRanges(['E32'], { id: 'org-1', country: 'DO', taxId: '130456781' });
        await expect(unanswered.service.context('org-1')).resolves.toMatchObject({
          fiscalReceipt: { required: true, blocker: 'fiscal_attributes', missingFields: ['Tipo de ingreso'] },
        });
        expect(unanswered.liveTypes).not.toHaveBeenCalled();

        const noRange = withRanges([], { id: 'org-1', country: 'DO', taxId: '130456781', fiscalProfile: { tipoIngreso: '01' } });
        await expect(noRange.service.context('org-1')).resolves.toMatchObject({ fiscalReceipt: { required: true, blocker: 'no_range' } });
      });

      it('requires nothing where the market\'s till hands out no receipt', async () => {
        const { service, liveTypes } = withRanges([], { id: 'org-1', country: 'CO', taxId: '900123456' });
        await expect(service.context('org-1')).resolves.toMatchObject({
          buyerTaxIdAccepted: false,
          fiscalReceipt: { required: false, types: [], blocker: null },
        });
        expect(liveTypes).not.toHaveBeenCalled();
      });
    });
  });

  it('refuses a price the catalogue does not hold — the till cannot choose what things cost', async () => {
    const { service, inventory } = makeService({ activeShift: openShift() });
    await expect(
      service.processSale('org-1', cashier, {
        terminalId: 'main',
        items: [{ productId: WIDGET, price: 0.01, quantity: 1 }],
        subtotal: 0.01,
        tax: 0,
        total: 0.01,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(inventory.decreaseStock).not.toHaveBeenCalled();
  });

  describe('the default price list (FAC-PL-01)', () => {
    // A wholesale default list: the widget at 8 from two units, nothing for the service.
    const wholesale = {
      resolve: async (_org: string, _ctx: unknown, queries: Array<{ productId: string; quantity: number }>) =>
        queries.map((q) =>
          q.productId === WIDGET && q.quantity >= 2
            ? { ...q, unitPrice: 8, priceListId: 'pl-1', priceListName: 'General', minQuantity: 2 }
            : { ...q, unitPrice: null, priceListId: null, priceListName: null, minQuantity: null },
        ),
    };

    it('charges the list price the till showed, and records the list on the line', async () => {
      const { service } = makeService({ activeShift: openShift(), prices: wholesale });
      const sale = await service.processSale('org-1', cashier, {
        terminalId: 'main',
        items: [
          { productId: WIDGET, price: 8, quantity: 2 },
          { productId: SERVICE, price: 50, quantity: 1 },
        ],
        subtotal: 66,
        tax: 2.88,
        total: 68.88,
      });
      expect(sale.items[0]).toMatchObject({ price: 8, lineSubtotal: 16, priceListId: 'pl-1' });
      expect(sale.items[1]).toMatchObject({ price: 50, priceListId: null });
    });

    it('refuses the catalogue price once the list applies: the till is out of date', async () => {
      const { service } = makeService({ activeShift: openShift(), prices: wholesale });
      await expect(
        service.processSale('org-1', cashier, {
          terminalId: 'main',
          items: [{ productId: WIDGET, price: 10, quantity: 2 }],
          subtotal: 20,
          tax: 3.6,
          total: 23.6,
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  it('refuses totals that disagree with the lines', async () => {
    const { service } = makeService({ activeShift: openShift() });
    await expect(
      service.processSale('org-1', cashier, {
        terminalId: 'main',
        items: [{ productId: WIDGET, price: 10, quantity: 1 }],
        subtotal: 10,
        tax: 0,
        total: 1,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('refuses a product that is not in the catalogue or not active', async () => {
    const { service } = makeService({ activeShift: openShift() });
    await expect(
      service.processSale('org-1', cashier, {
        terminalId: 'main',
        items: [{ productId: '33333333-3333-4333-8333-333333333333', price: 5, quantity: 1 }],
        subtotal: 5,
        tax: 0,
        total: 5,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses a product the catalogue holds but no longer sells', async () => {
    const RETIRED = '44444444-4444-4444-8444-444444444444';
    catalogue[RETIRED] = { id: RETIRED, name: 'Retirado', price: 5, status: 'Inactive', kind: 'GOOD' };
    const { service, inventory } = makeService({ activeShift: openShift() });
    await expect(
      service.processSale('org-1', cashier, {
        terminalId: 'main',
        items: [{ productId: RETIRED, price: 5, quantity: 1 }],
        subtotal: 5,
        tax: 0,
        total: 5,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(inventory.decreaseStock).not.toHaveBeenCalled();
  });

  it('a card sale counts towards takings but not towards the drawer', async () => {
    const shift = openShift();
    const { service } = makeService({ activeShift: shift });
    await service.processSale('org-1', cashier, {
      terminalId: 'main',
      items: [{ productId: SERVICE, price: 50, quantity: 1 }],
      subtotal: 50,
      tax: 0,
      total: 50,
      paymentMethod: 'Card',
    });
    expect(shift.salesTotal).toBe(50);
    expect(shift.cashSalesTotal).toBe(0);
  });

  it('refuses to ring on somebody else\'s shift without the supervisor permission', async () => {
    const { service } = makeService({ activeShift: openShift({ userId: 'someone-else' }) });
    const sale = {
      terminalId: 'main',
      items: [{ productId: SERVICE, price: 50, quantity: 1 }],
      subtotal: 50,
      tax: 0,
      total: 50,
    };
    await expect(service.processSale('org-1', cashier, sale)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.processSale('org-1', supervisor, sale)).resolves.toBeDefined();
  });

  it('closing cashes up: expected drawer, counted cash and the variance', async () => {
    const shift = openShift({ cashSalesTotal: 250 });
    const { service } = makeService({ activeShift: shift });

    const closed = await service.closeShift('org-1', 's1', { closingBalance: 340, closingNotes: 'Cambio mal dado' }, cashier);

    expect(closed).toMatchObject({
      status: PosShiftStatus.CLOSED,
      expectedBalance: 350,
      closingBalance: 340,
      closingVariance: -10,
      closingNotes: 'Cambio mal dado',
      closedById: 'cashier-1',
    });
  });

  // QA R3-B09: a drawer 475 over closed without a question.
  it('will not close over or short without an explanation, and needs none when the count matches', async () => {
    const { service } = makeService({ activeShift: openShift({ cashSalesTotal: 250 }) });
    await expect(service.closeShift('org-1', 's1', { closingBalance: 825 }, cashier)).rejects.toMatchObject({
      messageKey: 'pos.variance_needs_explanation',
    });

    const exact = makeService({ activeShift: openShift({ cashSalesTotal: 250 }) });
    await expect(exact.service.closeShift('org-1', 's1', { closingBalance: 350 }, cashier)).resolves.toMatchObject({
      closingVariance: 0,
      closingNotes: null,
    });
  });

  describe('the cash-up difference reaches the books (audit 2026-11-07, INV-03)', () => {
    it('is posted in the close\'s own transaction, before the shift is saved as closed', async () => {
      const shift = openShift({ cashSalesTotal: 250 });
      const { service, posting, manager } = makeService({ activeShift: shift });
      await service.closeShift('org-1', 's1', { closingBalance: 340, closingNotes: 'Cambio mal dado' }, cashier);
      expect(posting.postCashVariance).toHaveBeenCalledWith(manager, shift, -10, expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), 'cashier-1');
      const saved = manager.save.mock.invocationCallOrder[manager.save.mock.calls.findIndex(([entity]: unknown[]) => entity !== undefined)];
      expect(posting.postCashVariance.mock.invocationCallOrder[0]).toBeLessThan(saved);
    });

    it('a close that is refused posts nothing', async () => {
      const { service, posting } = makeService({ activeShift: openShift({ cashSalesTotal: 250 }) });
      await expect(service.closeShift('org-1', 's1', { closingBalance: 825 }, cashier)).rejects.toMatchObject({
        messageKey: 'pos.variance_needs_explanation',
      });
      expect(posting.postCashVariance).not.toHaveBeenCalled();
    });

    it('a posting that fails leaves the shift open: no close without its entry', async () => {
      const shift = openShift({ cashSalesTotal: 250 });
      const { service, posting, manager } = makeService({ activeShift: shift });
      posting.postCashVariance.mockRejectedValueOnce(Object.assign(new BadRequestException(), { messageKey: 'pos.cash_variance_account_missing' }));
      await expect(service.closeShift('org-1', 's1', { closingBalance: 340, closingNotes: 'Cambio mal dado' }, cashier)).rejects.toMatchObject({
        messageKey: 'pos.cash_variance_account_missing',
      });
      expect(manager.save).not.toHaveBeenCalled();
    });

    it('above the company\'s threshold a cashier cannot close; a supervisor can', async () => {
      const refused = makeService({ activeShift: openShift({ cashSalesTotal: 250 }), varianceThreshold: 100 });
      await expect(
        refused.service.closeShift('org-1', 's1', { closingBalance: 100, closingNotes: 'Faltan billetes' }, cashier),
      ).rejects.toMatchObject({ messageKey: 'pos.variance_needs_supervisor', params: { variance: -250, threshold: 100 } });
      await expect(
        refused.service.closeShift('org-1', 's1', { closingBalance: 100, closingNotes: 'Faltan billetes' }, cashier),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(refused.posting.postCashVariance).not.toHaveBeenCalled();

      const accepted = makeService({ activeShift: openShift({ cashSalesTotal: 250 }), varianceThreshold: 100 });
      await expect(
        accepted.service.closeShift('org-1', 's1', { closingBalance: 100, closingNotes: 'Faltan billetes' }, supervisor),
      ).resolves.toMatchObject({ closingVariance: -250, closedById: 'supervisor-1' });
      expect(accepted.posting.postCashVariance).toHaveBeenCalledWith(expect.anything(), expect.anything(), -250, expect.any(String), 'supervisor-1');
    });

    it('at or under the threshold the cashier closes, and with no threshold any explained difference', async () => {
      const atThreshold = makeService({ activeShift: openShift({ cashSalesTotal: 250 }), varianceThreshold: 100 });
      await expect(
        atThreshold.service.closeShift('org-1', 's1', { closingBalance: 450, closingNotes: 'Propina dejada' }, cashier),
      ).resolves.toMatchObject({ closingVariance: 100 });

      const none = makeService({ activeShift: openShift({ cashSalesTotal: 250 }), varianceThreshold: null });
      await expect(
        none.service.closeShift('org-1', 's1', { closingBalance: 1350, closingNotes: 'Depósito sin registrar' }, cashier),
      ).resolves.toMatchObject({ closingVariance: 1000 });
    });

    it('a threshold of zero sends every difference to a supervisor, and none for a drawer that balances', async () => {
      const strict = makeService({ activeShift: openShift({ cashSalesTotal: 250 }), varianceThreshold: 0 });
      await expect(
        strict.service.closeShift('org-1', 's1', { closingBalance: 349.99, closingNotes: 'Un centavo' }, cashier),
      ).rejects.toMatchObject({ messageKey: 'pos.variance_needs_supervisor' });

      const balanced = makeService({ activeShift: openShift({ cashSalesTotal: 250 }), varianceThreshold: 0 });
      await expect(balanced.service.closeShift('org-1', 's1', { closingBalance: 350 }, cashier)).resolves.toMatchObject({
        closingVariance: 0,
      });
    });
  });

  /**
   * Doc 15, V5: the drawer counted note by note and coin by coin, kept with the shift, and a
   * cashier who sees only their own shift.
   */
  describe('the drawer counted by denomination (V5)', () => {
    const count = (...lines: Array<[number, 'NOTE' | 'COIN', number]>) => lines.map(([value, form, quantity]) => ({ value, form, quantity }));

    it('keeps the closing count in the close\'s transaction, lines of zero dropped, largest first', async () => {
      const { service, manager } = makeService({ activeShift: openShift({ cashSalesTotal: 250 }) });
      await service.closeShift('org-1', 's1', { closingBalance: 350, closingCount: count([25, 'COIN', 2], [100, 'NOTE', 3], [50, 'NOTE', 0]) }, cashier);
      expect(manager.insert).toHaveBeenCalledWith(expect.anything(), [
        expect.objectContaining({ organizationId: 'org-1', shiftId: 's1', stage: 'CLOSING', form: 'NOTE', denomination: 100, quantity: 3, countedBy: 'cashier-1' }),
        expect.objectContaining({ stage: 'CLOSING', form: 'COIN', denomination: 25, quantity: 2 }),
      ]);
    });

    it('refuses a count that does not add up to the total, and closes nothing', async () => {
      const { service, manager, posting } = makeService({ activeShift: openShift({ cashSalesTotal: 250 }) });
      await expect(
        service.closeShift('org-1', 's1', { closingBalance: 350, closingCount: count([100, 'NOTE', 3]) }, cashier),
      ).rejects.toMatchObject({ messageKey: 'pos.cash_count.total_mismatch', params: { counted: 300, stated: 350 } });
      expect(posting.postCashVariance).not.toHaveBeenCalled();
      expect(manager.insert).not.toHaveBeenCalled();
    });

    it('refuses a note the currency does not have, or one counted twice', async () => {
      const { service } = makeService({ activeShift: openShift({ cashSalesTotal: 250 }) });
      await expect(
        service.closeShift('org-1', 's1', { closingBalance: 300, closingCount: count([300, 'NOTE', 1]) }, cashier),
      ).rejects.toMatchObject({ messageKey: 'pos.cash_count.unknown_denomination', params: { value: 300 } });
      await expect(
        service.closeShift('org-1', 's1', { closingBalance: 300, closingCount: count([100, 'NOTE', 1], [100, 'NOTE', 2]) }, cashier),
      ).rejects.toMatchObject({ messageKey: 'pos.cash_count.repeated_denomination' });
    });

    it('when the company requires it, a total alone is refused at closing and at opening', async () => {
      const closing = makeService({ activeShift: openShift({ cashSalesTotal: 250 }), requireCount: true });
      await expect(closing.service.closeShift('org-1', 's1', { closingBalance: 350 }, cashier)).rejects.toMatchObject({
        messageKey: 'pos.cash_count.required',
      });
      const opening = makeService({ requireCount: true });
      await expect(opening.service.openShift('org-1', 'cashier-1', { terminalId: 'main', openingBalance: 500 })).rejects.toMatchObject({
        messageKey: 'pos.cash_count.required',
      });
      const counted = makeService({ requireCount: true });
      await expect(
        counted.service.openShift('org-1', 'cashier-1', { terminalId: 'main', openingBalance: 500, openingCount: count([200, 'NOTE', 2], [100, 'NOTE', 1]) }),
      ).resolves.toMatchObject({ openingBalance: 500 });
      expect(counted.manager.insert).toHaveBeenCalledWith(expect.anything(), [
        expect.objectContaining({ stage: 'OPENING', denomination: 200, quantity: 2, countedBy: 'cashier-1' }),
        expect.objectContaining({ stage: 'OPENING', denomination: 100, quantity: 1 }),
      ]);
    });

    it('opens with a float whose count does not add up: refused, and no shift is saved', async () => {
      const { service, manager } = makeService();
      await expect(
        service.openShift('org-1', 'cashier-1', { terminalId: 'main', openingBalance: 500, openingCount: count([200, 'NOTE', 1]) }),
      ).rejects.toMatchObject({ messageKey: 'pos.cash_count.total_mismatch' });
      expect(manager.save).not.toHaveBeenCalled();
    });
  });

  describe('a cashier sees their own shift, not another\'s (V5)', () => {
    it('the terminal\'s open shift shows another cashier only whose it is, none of its money', async () => {
      const { service } = makeService({ activeShift: openShift({ userId: 'someone-else', cashSalesTotal: 250, salesTotal: 400 }) });
      const seen = await service.activeShiftFor('org-1', 'main', cashier);
      expect(seen).toMatchObject({ id: 's1', userId: 'someone-else', status: PosShiftStatus.OPEN });
      expect(seen).not.toHaveProperty('cashSalesTotal');
      expect(seen).not.toHaveProperty('openingBalance');
      expect(await service.activeShiftFor('org-1', 'main', supervisor)).toHaveProperty('cashSalesTotal', 250);
    });

    it('the report of another cashier\'s shift is a supervisor\'s', async () => {
      const { service } = makeService({ activeShift: openShift({ userId: 'someone-else' }) });
      await expect(service.shiftReport('org-1', 's1', cashier)).rejects.toMatchObject({ messageKey: 'pos.shift_belongs_to_another_cashier' });
      const own = makeService({ activeShift: openShift() });
      own.salesRepo.find.mockResolvedValue([]);
      await expect(own.service.shiftReport('org-1', 's1', cashier)).resolves.toMatchObject({ cashCounts: { opening: [], closing: [] } });
    });

    it('a sale is seen by who rang it, by its shift\'s cashier and by a supervisor', async () => {
      const foreign = makeService({ saleOwners: { cashier: 'someone-else', owner: 'someone-else' } });
      await expect(foreign.service.assertMaySeeSale('org-1', { saleId: 'sale-1' }, cashier)).rejects.toMatchObject({
        messageKey: 'pos.sale_belongs_to_another_cashier',
      });
      await expect(foreign.service.assertMaySeeSale('org-1', { saleId: 'sale-1' }, supervisor)).resolves.toBeUndefined();
      const onMyShift = makeService({ saleOwners: { cashier: 'someone-else', owner: 'cashier-1' } });
      await expect(onMyShift.service.assertMaySeeSale('org-1', { returnId: 'ret-1' }, cashier)).resolves.toBeUndefined();
    });
  });

  it('only the shift\'s cashier or a supervisor may close it', async () => {
    const { service } = makeService({ activeShift: openShift({ userId: 'someone-else' }) });
    await expect(
      service.closeShift('org-1', 's1', { closingBalance: 0 }, cashier),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  // QA R3-C02: a till sale used to move stock and post nothing at all.
  it('posts the sale: revenue split by goods and services, tax, the tender, and the cost of the goods', async () => {
    const { service, posting } = makeService({ activeShift: openShift() });

    await service.processSale('org-1', cashier, {
      terminalId: 'main',
      items: [
        { productId: WIDGET, price: 10, quantity: 2 },
        { productId: SERVICE, price: 50, quantity: 1 },
      ],
      subtotal: 70,
      tax: 3.6,
      total: 73.6,
    });

    expect(posting.post).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ costOfSale: 8 }),
      { cash: 73.6, nonCash: 0, goodsRevenue: 20, servicesRevenue: 50, goodsDiscount: 0, servicesDiscount: 0, tax: 3.6, costOfSale: 8 },
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      'cashier-1',
    );
  });

  /**
   * Audit 2026-11-07, INV-04: the till could not grant a discount. A line now carries one, its tax
   * is charged on what is left, a cashier grants up to the company's limit and a supervisor past it.
   */
  describe('discounts at the till (INV-04)', () => {
    // Two widgets at 10.00 with 2.00 off: 18.00 net, 3.24 of ITBIS (18 % of the net, not of 20.00).
    const discounted = (discountAmount: number, over: Record<string, unknown> = {}) => {
      const net = Math.round((20 - discountAmount) * 100) / 100;
      const tax = Math.round(net * 0.18 * 100) / 100;
      return {
        terminalId: 'main',
        items: [{ productId: WIDGET, price: 10, quantity: 2, discountAmount }],
        subtotal: net,
        tax,
        total: Math.round((net + tax) * 100) / 100,
        ...over,
      };
    };

    it('charges the tax on the amount after the discount and records the discount on the line and the sale', async () => {
      const shift = openShift();
      const { service, posting } = makeService({ activeShift: shift, discountLimitBps: 1000 });

      const sale = await service.processSale('org-1', cashier, discounted(2));

      expect(sale.items[0]).toMatchObject({ price: 10, quantity: 2, discountAmount: 2, lineSubtotal: 18, lineTax: 3.24 });
      expect(sale).toMatchObject({ subtotal: 18, discountTotal: 2, tax: 3.24, total: 21.24 });
      expect(shift.salesTotal).toBe(21.24);
      // The books get the net revenue AND the discount, so revenue can be credited gross.
      expect(posting.post.mock.calls[0][2]).toMatchObject({ goodsRevenue: 18, goodsDiscount: 2, servicesRevenue: 0, servicesDiscount: 0, tax: 3.24 });
    });

    it('keeps a line without a discount exactly as before: no discount field, nothing to post', async () => {
      const { service, posting } = makeService({ activeShift: openShift() });
      const sale = await service.processSale('org-1', cashier, {
        terminalId: 'main',
        items: [{ productId: WIDGET, price: 10, quantity: 1, discountAmount: 0 }],
        subtotal: 10,
        tax: 1.8,
        total: 11.8,
      });
      expect(sale.items[0]).not.toHaveProperty('discountAmount');
      expect(sale.discountTotal).toBe(0);
      expect(posting.post.mock.calls[0][2]).toMatchObject({ goodsDiscount: 0, servicesDiscount: 0 });
    });

    it('lets a cashier grant up to the company limit, and no more', async () => {
      // 10 % of 20.00 is 2.00: granted. 2.01 is past it.
      await expect(makeService({ activeShift: openShift(), discountLimitBps: 1000 }).service.processSale('org-1', cashier, discounted(2))).resolves.toBeDefined();

      const { service, posting, inventory } = makeService({ activeShift: openShift(), discountLimitBps: 1000 });
      const refused = service.processSale('org-1', cashier, discounted(2.01));
      await expect(refused).rejects.toBeInstanceOf(ForbiddenException);
      await expect(refused).rejects.toMatchObject({ messageKey: 'pos.discount_needs_supervisor', params: { product: 'Widget', limit: 10 } });
      // Refused before anything moved.
      expect(posting.post).not.toHaveBeenCalled();
      expect(inventory.decreaseStock).not.toHaveBeenCalled();
    });

    it('says so when the company leaves every discount to a supervisor', async () => {
      const { service } = makeService({ activeShift: openShift() });
      await expect(service.processSale('org-1', cashier, discounted(0.5))).rejects.toMatchObject({
        messageKey: 'pos.discount_supervisor_only',
        params: { product: 'Widget' },
      });
    });

    it('lets a supervisor grant a discount past the limit, ringing on the shift of the cashier they relieve', async () => {
      const { service } = makeService({ activeShift: openShift() });
      const sale = await service.processSale('org-1', supervisor, discounted(5));
      expect(sale).toMatchObject({ subtotal: 15, discountTotal: 5, tax: 2.7, total: 17.7 });
    });

    it('refuses a discount larger than the line, whoever grants it', async () => {
      const { service } = makeService({ activeShift: openShift() });
      await expect(service.processSale('org-1', supervisor, discounted(20.01))).rejects.toMatchObject({
        messageKey: 'pos.discount_exceeds_line',
      });
    });

    it('takes a whole-line discount: the line is given away and bears no tax', async () => {
      const { service } = makeService({ activeShift: openShift() });
      const sale = await service.processSale('org-1', supervisor, {
        terminalId: 'main',
        items: [
          { productId: WIDGET, price: 10, quantity: 1, discountAmount: 10 },
          { productId: WIDGET, price: 10, quantity: 1 },
        ],
        subtotal: 10,
        tax: 1.8,
        total: 11.8,
      });
      expect(sale.items[0]).toMatchObject({ discountAmount: 10, lineSubtotal: 0, lineTax: 0 });
      expect(sale).toMatchObject({ subtotal: 10, discountTotal: 10, total: 11.8 });
    });

    it('refuses a sale whose till showed the amount before the discount', async () => {
      const { service } = makeService({ activeShift: openShift(), discountLimitBps: 1000 });
      // The line carries 2.00 off, but the till totalled 20.00 + 3.60.
      await expect(service.processSale('org-1', cashier, discounted(2, { subtotal: 20, tax: 3.6, total: 23.6 }))).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('takes a discount an offline till granted past a limit changed since, and reports it', async () => {
      const reserved = {
        id: 'held-9', organizationId: 'org-1', terminalId: 'main', fiscalNumber: 'B0200000099',
        fiscalDocumentType: 'B02', fiscalSequence: 99, fiscalSeries: 'B02', expiresOn: '2027-12-31',
      };
      const { service } = makeService({
        activeShift: openShift(),
        organization: { id: 'org-1', country: 'DO', taxId: '131246753', fiscalProfile: { tipoIngreso: '01' } },
        offlineNumbers: { claim: jest.fn(async () => reserved), markSpent: jest.fn(async () => undefined) },
      });
      const warn = jest.spyOn((service as unknown as { logger: { warn: (...args: unknown[]) => void } }).logger, 'warn').mockImplementation(() => undefined);

      const sale = await service.processSale(
        'org-1',
        cashier,
        discounted(3, { offline: { fiscalNumber: 'B0200000099', issuedAt: new Date(Date.now() - 60_000) } }),
      );

      expect(sale).toMatchObject({ discountTotal: 3, fiscalNumber: 'B0200000099' });
      expect(warn).toHaveBeenCalledWith(
        expect.objectContaining({ event: 'pos_sale_discount_past_limit', cashierId: 'cashier-1', discountTotal: 3, lines: [1] }),
        expect.any(String),
      );
    });

    it('tells the till the cashier limit, so it can offer what is within it', async () => {
      const { service } = makeService({ organization: { id: 'org-1', country: 'CO', taxId: '900123456' }, discountLimitBps: 1500 });
      await expect(service.context('org-1')).resolves.toMatchObject({ cashierDiscountLimitBps: 1500 });
    });
  });
});

/** QA C-04: la caja registraba la venta sin preguntar cómo se pagó. */
describe('PosService.settleTenders', () => {
  it('sin pagos detallados se comporta como antes', () => {
    expect(PosService.settleTenders({}, 100, 'DOP')).toEqual({
      method: null,
      payments: [],
      amountTendered: null,
      changeDue: 0,
      cashKept: 0,
    });
  });

  it('en efectivo calcula el cambio y la caja se queda solo con el total', () => {
    const result = PosService.settleTenders({ payments: [{ method: 'cash', amount: 2000 }] }, 1770.59, 'DOP');
    expect(result.method).toBe('cash');
    expect(result.amountTendered).toBe(2000);
    expect(result.changeDue).toBe(229.41);
    expect(result.cashKept).toBe(1770.59);
  });

  it('un pago mixto solo cuenta como efectivo la parte en efectivo', () => {
    const result = PosService.settleTenders(
      { payments: [{ method: 'card', amount: 1000 }, { method: 'cash', amount: 800 }] },
      1770.59,
      'DOP',
    );
    expect(result.method).toBe('mixed');
    expect(result.changeDue).toBe(29.41);
    expect(result.cashKept).toBe(770.59);
  });

  it('rechaza un pago que no cubre el total', () => {
    expect(() => PosService.settleTenders({ payments: [{ method: 'card', amount: 10 }] }, 100, 'DOP')).toThrow();
  });

  it('rechaza un cambio que la tarjeta no puede devolver', () => {
    expect(() => PosService.settleTenders({ payments: [{ method: 'card', amount: 150 }] }, 100, 'DOP')).toThrow();
  });
});

describe('PosService — reports and voids', () => {
  const PRODUCT = '33333333-3333-4333-8333-333333333333';
  const supervisor = { id: 'sup-1', organizationId: 'org-1', permissions: ['pos:manage_shifts'] } as never;

  const sale = (over: Record<string, unknown> = {}) => ({
    id: 'sale-1',
    organizationId: 'org-1',
    terminalId: 'main',
    shiftId: 's1',
    branchId: null,
    status: PosSaleStatus.PAID,
    subtotal: 100,
    tax: 18,
    total: 118,
    changeDue: 0,
    paymentMethod: 'cash',
    payments: [{ method: 'cash', amount: 118 }],
    items: [{ productId: PRODUCT, productName: 'Widget', price: 50, quantity: 2, taxRate: 0.18, lineSubtotal: 100, lineTax: 18 }],
    ...over,
  });

  const shift = (over: Record<string, unknown> = {}) => ({
    id: 's1',
    userId: 'cashier-1',
    status: PosShiftStatus.OPEN,
    openingBalance: 50,
    salesTotal: 118,
    salesCount: 1,
    cashSalesTotal: 118,
    voidedTotal: 0,
    voidedCount: 0,
    ...over,
  });

  it('the report breaks takings down by tender, net of change, and keeps voids apart', () => {
    const report = PosService.buildReport(shift() as never, [
      sale({ id: 'a', total: 118, payments: [{ method: 'cash', amount: 200 }], changeDue: 82 }),
      sale({ id: 'b', total: 59, subtotal: 50, tax: 9, payments: [{ method: 'card', amount: 40 }, { method: 'cash', amount: 19 }], items: [] }),
      sale({ id: 'c', total: 10, subtotal: 10, tax: 0, payments: [], paymentMethod: 'transfer', items: [] }),
      sale({ id: 'd', status: PosSaleStatus.CANCELLED, total: 30 }),
    ] as never, 'DOP');

    expect(report.salesCount).toBe(3);
    expect(report.total).toBe(187);
    expect(report.byMethod).toEqual({ cash: 137, card: 40, transfer: 10, other: 0 });
    expect(report.expectedCash).toBe(187); // 50 float + 137 cash kept
    expect(report.voidedCount).toBe(1);
    expect(report.voidedTotal).toBe(30);
    expect(report.itemsSold).toBe(2);
    expect(report.topProducts[0]).toMatchObject({ productId: PRODUCT, quantity: 2, total: 118 });
    expect(report.averageTicket).toBe(62.33);
    expect(report.discountsCount).toBe(0);
    expect(report.discountsTotal).toBe(0);
  });

  it('the average ticket has no cents in a currency without them', () => {
    const sales = [990, 1_490, 2_990].map((total) => sale({ total, subtotal: total, tax: 0, items: [] }));
    expect(PosService.buildReport(shift() as never, sales as never, 'CLP').averageTicket).toBe(1_823);
  });

  it('the report counts the discounted sales and what they gave away, voids apart (INV-04)', () => {
    const report = PosService.buildReport(shift() as never, [
      sale({ id: 'a', discountTotal: 10, subtotal: 90, tax: 16.2, total: 106.2 }),
      sale({ id: 'b', discountTotal: 2.5, subtotal: 47.5, tax: 8.55, total: 56.05, items: [] }),
      sale({ id: 'c', discountTotal: 0 }),
      sale({ id: 'd', status: PosSaleStatus.CANCELLED, discountTotal: 7 }),
    ] as never, 'DOP');

    expect(report.discountsCount).toBe(2);
    expect(report.discountsTotal).toBe(12.5);
  });

  const makeVoid = (found: { sale: any; shift: any }) => {
    const queries = [found.sale, found.shift];
    const manager: any = {
      createQueryBuilder: jest.fn(() => {
        const result = queries.shift();
        const query: any = {
          where: jest.fn().mockReturnThis(),
          andWhere: jest.fn().mockReturnThis(),
          setLock: jest.fn().mockReturnThis(),
          getOne: jest.fn(async () => result),
        };
        return query;
      }),
      findOne: jest.fn(async () => ({ id: PRODUCT, kind: 'GOOD' })),
      // The sale has no returns.
      query: jest.fn(async () => []),
      save: jest.fn(async (_e, v) => v),
    };
    const inventory: any = { hold: jest.fn().mockResolvedValue(undefined), increaseStock: jest.fn().mockResolvedValue(undefined) };
    const dataSource: any = { transaction: jest.fn(async (cb) => cb(manager)) };
    const posting: any = { post: jest.fn(), reverse: jest.fn().mockResolvedValue(undefined) };
    const submissions: any = { handles: jest.fn(() => true) };
    const service = new PosService({} as never, {} as never, inventory, dataSource, posting, {} as never, noPriceLists, noPictures, submissions, {} as never, {} as never, {} as never, {} as never);
    return { service, inventory, manager, posting };
  };

  it('voiding returns the goods, takes the sale out of the takings and records who and why', async () => {
    const theShift = shift();
    const { service, inventory } = makeVoid({ sale: sale(), shift: theShift });

    const voided = await service.voidSale('org-1', 'sale-1', { reason: ' cobro duplicado ' }, supervisor);

    expect(inventory.increaseStock).toHaveBeenCalledWith(
      PRODUCT,
      2,
      expect.anything(),
      'org-1',
      expect.objectContaining({ type: 'SALE_RETURN', sourceType: 'pos_sale_void', sourceId: 'sale-1' }),
    );
    expect(voided).toMatchObject({ status: PosSaleStatus.CANCELLED, voidedById: 'sup-1', voidReason: 'cobro duplicado' });
    expect(theShift).toMatchObject({ salesTotal: 0, salesCount: 0, cashSalesTotal: 0, voidedTotal: 118, voidedCount: 1 });
  });

  it('refuses to void a sale twice', async () => {
    const { service, inventory } = makeVoid({ sale: sale({ status: PosSaleStatus.CANCELLED }), shift: shift() });
    await expect(service.voidSale('org-1', 'sale-1', { reason: 'otra vez' }, supervisor)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(inventory.increaseStock).not.toHaveBeenCalled();
  });

  it('refuses to void on a shift that has been cashed up', async () => {
    const { service, inventory } = makeVoid({ sale: sale(), shift: shift({ status: PosShiftStatus.CLOSED }) });
    await expect(service.voidSale('org-1', 'sale-1', { reason: 'tarde' }, supervisor)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(inventory.increaseStock).not.toHaveBeenCalled();
  });

  it('reverses the sale entries when it is voided', async () => {
    const { service, posting } = makeVoid({ sale: sale(), shift: shift() });
    await service.voidSale('org-1', 'sale-1', { reason: 'cobro duplicado' }, supervisor);
    expect(posting.reverse).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: 'sale-1' }), expect.any(String), 'cobro duplicado', 'sup-1');
  });
});
