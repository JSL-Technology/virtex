import { EntityManager } from 'typeorm';
import { PosSaleStatus, PosShiftStatus } from '@virtex/shared/types';
import { creditNoteRefundsTax } from '../markets';
import { PosReturnsService, returnLines } from './pos-returns.service';
import { PosPostingService } from './pos-posting.service';
import { PosSale } from './entities/pos-sale.entity';
import { PosSaleReturn } from './entities/pos-sale-return.entity';
import { LedgerPostingRegistry } from '../contracts/ledger-posting/ledger-posting.contract';

/**
 * Returns of till sales and their credit notes (audit 2026-12-10, #18; Reglamento 293-11, arts. 8
 * and 28; *Informe Técnico e-CF* §10).
 */
const ITEMS = [
  { productId: 'p1', productName: 'Café', price: 250, quantity: 3, taxRate: 0.18, lineSubtotal: 750, lineTax: 135 },
  { productId: 'p2', productName: 'Delivery', price: 100, quantity: 1, taxRate: 0.18, lineSubtotal: 100, lineTax: 18, isService: true },
  { productId: 'p3', productName: 'Queso', price: 33.33, quantity: 3, taxRate: 0.18, lineSubtotal: 99.99, lineTax: 18 },
];

describe('returnLines', () => {
  const sale = { items: ITEMS } as PosSale;

  it('prices a part at the sale’s own price and rate', () => {
    expect(returnLines(sale, [], [{ lineIndex: 0, quantity: 1 }], false, 'DOP')).toEqual([
      expect.objectContaining({ lineIndex: 0, quantity: 1, lineSubtotal: 250, lineTax: 45, price: 250, taxRate: 0.18 }),
    ]);
  });

  it('the rest of a line refunds exactly what is left of it, never a cent more than the line took', () => {
    const first = returnLines(sale, [], [{ lineIndex: 2, quantity: 1 }], false, 'DOP');
    const second = returnLines(sale, [{ items: first } as PosSaleReturn], [{ lineIndex: 2, quantity: 1 }], false, 'DOP');
    const last = returnLines(sale, [{ items: [...first, ...second] } as PosSaleReturn], [{ lineIndex: 2, quantity: 1 }], false, 'DOP');
    const refunded = [...first, ...second, ...last];
    expect(refunded.reduce((t, l) => t + l.lineSubtotal, 0)).toBeCloseTo(99.99, 2);
    expect(refunded.reduce((t, l) => t + l.lineTax, 0)).toBeCloseTo(18, 2);
  });

  it('refuses more than is left to return, a line not on the sale, and a line twice', () => {
    const previous = [{ items: returnLines(sale, [], [{ lineIndex: 0, quantity: 2 }], false, 'DOP') } as PosSaleReturn];
    expect(() => returnLines(sale, previous, [{ lineIndex: 0, quantity: 2 }], false, 'DOP')).toThrow(
      expect.objectContaining({ messageKey: 'pos.return_exceeds_sold', params: { product: 'Café', remaining: 1 } }),
    );
    expect(() => returnLines(sale, [], [{ lineIndex: 9, quantity: 1 }], false, 'DOP')).toThrow(
      expect.objectContaining({ messageKey: 'pos.return_line_not_on_sale' }),
    );
    expect(() => returnLines(sale, [], [{ lineIndex: 0, quantity: 1 }, { lineIndex: 0, quantity: 1 }], false, 'DOP')).toThrow(
      expect.objectContaining({ messageKey: 'pos.return_line_repeated' }),
    );
  });

  it('a late return refunds the price only', () => {
    expect(returnLines(sale, [], [{ lineIndex: 0, quantity: 3 }], true, 'DOP')).toEqual([
      expect.objectContaining({ lineSubtotal: 750, lineTax: 0 }),
    ]);
  });

  /** Audit 2026-11-07, INV-04: a discounted line refunds what was paid for it, not its list price. */
  describe('a discounted line', () => {
    // Three at 100.00 with 10.00 off: 290.00 net, 52.20 of ITBIS.
    const discountedSale = {
      items: [{ productId: 'p1', productName: 'Café', price: 100, quantity: 3, taxRate: 0.18, discountAmount: 10, lineSubtotal: 290, lineTax: 52.2 }],
    } as PosSale;

    it('a part takes back its share of the discount, in proportion to the units', () => {
      expect(returnLines(discountedSale, [], [{ lineIndex: 0, quantity: 1 }], false, 'DOP')).toEqual([
        expect.objectContaining({ quantity: 1, price: 100, discountAmount: 3.33, lineSubtotal: 96.67, lineTax: 17.4 }),
      ]);
    });

    it('the shares of every return add up to the discount, and the refunds to what the line took', () => {
      const first = returnLines(discountedSale, [], [{ lineIndex: 0, quantity: 1 }], false, 'DOP');
      const second = returnLines(discountedSale, [{ items: first } as PosSaleReturn], [{ lineIndex: 0, quantity: 1 }], false, 'DOP');
      const last = returnLines(discountedSale, [{ items: [...first, ...second] } as PosSaleReturn], [{ lineIndex: 0, quantity: 1 }], false, 'DOP');
      const refunded = [...first, ...second, ...last];
      expect(refunded.map((l) => l.discountAmount)).toEqual([3.33, 3.33, 3.34]);
      expect(refunded.reduce((t, l) => t + l.lineSubtotal, 0)).toBeCloseTo(290, 2);
      expect(refunded.reduce((t, l) => t + l.lineTax, 0)).toBeCloseTo(52.2, 2);
    });

    it('the whole line in one return refunds it exactly', () => {
      expect(returnLines(discountedSale, [], [{ lineIndex: 0, quantity: 3 }], false, 'DOP')).toEqual([
        expect.objectContaining({ quantity: 3, discountAmount: 10, lineSubtotal: 290, lineTax: 52.2 }),
      ]);
    });

    it('a line given away refunds nothing, and a return of it alone has nothing to refund', () => {
      const free = { items: [{ productId: 'p1', productName: 'Regalo', price: 50, quantity: 1, taxRate: 0.18, discountAmount: 50, lineSubtotal: 0, lineTax: 0 }] } as PosSale;
      expect(returnLines(free, [], [{ lineIndex: 0, quantity: 1 }], false, 'DOP')).toEqual([
        expect.objectContaining({ discountAmount: 50, lineSubtotal: 0, lineTax: 0 }),
      ]);
    });

    it('a line rung before discounts carries none back', () => {
      expect(returnLines(sale, [], [{ lineIndex: 0, quantity: 1 }], false, 'DOP')[0]).not.toHaveProperty('discountAmount');
    });
  });

  it('counts calendar days', () => {
    expect(creditNoteRefundsTax('DO', '2026-12-10', '2027-01-09')).toBe(true);
    expect(creditNoteRefundsTax('DO', '2026-12-10', '2027-01-10')).toBe(false);
    // Across a leap-year February: 28-02 + 30 days is 29-03.
    expect(creditNoteRefundsTax('DO', '2024-02-28', '2024-03-29')).toBe(true);
    expect(creditNoteRefundsTax('DO', '2024-02-28', '2024-03-30')).toBe(false);
    // A market that does not close the window: the tax always goes back.
    expect(creditNoteRefundsTax('MX', '2024-01-01', '2026-01-01')).toBe(true);
    expect(creditNoteRefundsTax(null, '2024-01-01', '2026-01-01')).toBe(true);
  });
});

describe('PosPostingService.postReturn', () => {
  const settings = {
    organizationId: 'org-1',
    baseCurrency: 'DOP',
    defaultCashId: 'cash',
    defaultBankId: 'bank',
    defaultSalesRevenueId: 'revenue',
    defaultServiceRevenueId: 'services',
    defaultSalesTaxId: 'tax',
    defaultCostOfGoodsSoldId: 'cogs',
    defaultInventoryId: 'inventory',
  };
  const build = () => {
    const manager = { findOne: jest.fn(async () => settings) } as unknown as EntityManager;
    const ledger = {
      describeAll: jest.fn(async (_m: unknown, _o: unknown, words: Record<string, unknown>) => Object.fromEntries(Object.keys(words).map((k) => [k, k]))),
      post: jest.fn(async (...args: unknown[]) => ({ id: `je-${(args[2] as { journalCode: string }).journalCode}` })),
    };
    return { service: new PosPostingService(ledger as unknown as LedgerPostingRegistry), ledger, manager };
  };
  const lines = (call: unknown[]) =>
    (call[2] as { lines: Array<{ accountId: string; debit: number; credit: number }> }).lines.map((l) => [l.accountId, l.debit, l.credit]);

  it('reverses revenue and tax against the drawer, and puts the goods back at cost', async () => {
    const { service, ledger, manager } = build();
    const target = { id: 'ret-1', organizationId: 'org-1', terminalId: 'T1', fiscalNumber: 'E340000000001' } as PosSaleReturn;
    await service.postReturn(
      manager,
      target,
      { cash: 413, nonCash: 0, goodsRevenue: 250, servicesRevenue: 100, goodsDiscount: 0, servicesDiscount: 0, tax: 63, cost: 120.5 },
      { id: 'sale-1', fiscalNumber: 'E320000000001' },
      '2026-12-15',
      'sup-1',
    );
    expect(lines(ledger.post.mock.calls[0])).toEqual([
      ['revenue', 250, 0],
      ['services', 100, 0],
      ['tax', 63, 0],
      ['cash', 0, 413],
    ]);
    expect(lines(ledger.post.mock.calls[1])).toEqual([
      ['inventory', 120.5, 0],
      ['cogs', 0, 120.5],
    ]);
    expect(ledger.post.mock.calls[0][3]).toMatchObject({ idempotencyKey: 'pos-return:ret-1:revenue', systemReason: 'pos-sale-return' });
    expect(target).toMatchObject({ journalEntryId: 'je-VENTAS', costJournalEntryId: 'je-GENERAL' });
  });

  it('a late return leaves the output tax owed: nothing is debited to it', async () => {
    const { service, ledger, manager } = build();
    await service.postReturn(
      manager,
      { id: 'ret-2', organizationId: 'org-1', terminalId: 'T1', fiscalNumber: null } as PosSaleReturn,
      { cash: 0, nonCash: 250, goodsRevenue: 250, servicesRevenue: 0, goodsDiscount: 0, servicesDiscount: 0, tax: 0, cost: 0 },
      { id: 'sale-1', fiscalNumber: null },
      '2027-01-20',
      'sup-1',
    );
    expect(ledger.post).toHaveBeenCalledTimes(1);
    expect(lines(ledger.post.mock.calls[0])).toEqual([
      ['revenue', 250, 0],
      ['bank', 0, 250],
    ]);
  });
});

describe('PosReturnsService.returnSale', () => {
  const NOW = new Date();
  const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000);
  const actor = { id: 'sup-1', organizationId: 'org-1' } as never;

  const make = (options: { sale?: Partial<PosSale>; shift?: object | null; previous?: PosSaleReturn[]; electronic?: boolean; declarationRequired?: boolean; covered?: boolean } = {}) => {
    const sale = {
      id: 'sale-1',
      organizationId: 'org-1',
      branchId: 'branch-1',
      items: ITEMS,
      status: PosSaleStatus.PAID,
      customerName: null,
      fiscalNumber: 'E320000000015',
      fiscalDocumentType: 'E32',
      createdAt: daysAgo(3),
      ...options.sale,
    } as PosSale;
    const shift =
      options.shift === undefined
        ? { id: 'shift-9', branchId: 'branch-1', status: PosShiftStatus.OPEN, refundsTotal: 0, refundsCount: 0, cashRefundsTotal: 0 }
        : options.shift;
    const query = (result: unknown) => {
      const q: Record<string, jest.Mock> = {};
      for (const name of ['where', 'andWhere', 'setLock']) q[name] = jest.fn(() => q);
      q.getOne = jest.fn(async () => result);
      return q;
    };
    const saved: unknown[] = [];
    const manager = {
      createQueryBuilder: jest.fn((entity: { name: string }) => query(entity.name === 'PosSale' ? sale : shift)),
      findOne: jest.fn(async (entity: { name: string }) =>
        entity.name === 'Organization'
          ? { id: 'org-1', country: 'DO', taxId: '131190316', timezone: 'America/Santo_Domingo', fiscalProfile: { tipoIngreso: '01' } }
          : entity.name === 'Product'
            ? { id: 'p1', kind: 'GOOD' }
            : entity.name === 'OrganizationSettings'
              ? { organizationId: 'org-1', baseCurrency: 'DOP' }
              : null,
      ),
      find: jest.fn(async () => options.previous ?? []),
      create: jest.fn((_entity: unknown, value: object) => ({ ...value })),
      save: jest.fn(async (_entity: unknown, value: object) => {
        saved.push(value);
        return value;
      }),
    };
    const dataSource = {
      transaction: jest.fn(async (work: (m: unknown) => unknown) => work(manager)),
      createQueryRunner: jest.fn(() => ({ connect: jest.fn(), query: jest.fn(), release: jest.fn() })),
      createEntityManager: jest.fn(() => manager),
      getRepository: jest.fn(() => ({ findOne: jest.fn(async () => sale), find: jest.fn(async () => []) })),
    };
    const inventory = { hold: jest.fn(async () => undefined), increaseStock: jest.fn(async () => ({ unitCost: 120, lots: [] })) };
    const posting = { postReturn: jest.fn(async (...args: unknown[]) => Object.assign(args[1] as PosSaleReturn, { journalEntryId: 'je-1' })) };
    const assignCreditNoteNumber = jest.fn(async () => ({ fiscalNumber: 'E340000000003', documentType: 'E34', expiresAt: null, sequence: 3, series: '' }));
    const numbering = { forCountry: jest.fn(() => ({ assignCreditNoteNumber })) };
    const submissions = {
      handles: jest.fn(() => options.electronic !== false),
      sealsAhead: jest.fn(() => true),
      canTransmit: jest.fn(async () => true),
      registerPendingPosReturn: jest.fn(async () => undefined),
      assertPosReturnIssuable: jest.fn(async () => undefined),
      processPosReturn: jest.fn(async (_id: string, _org: string, onSealed?: () => void) => {
        onSealed?.();
        return null;
      }),
      // A stamp exists only for a document registered with the outbox, as the real query finds it.
      printedStamp: jest.fn(async () => (options.electronic === false ? null : { securityCode: 'Ab3dE9' })),
    };
    const signing = { assertReadyToSign: jest.fn(async () => undefined) };
    const contingencies = {
      paperIssuing: jest.fn(async () => ({ declarationRequired: options.declarationRequired !== false, covered: options.covered === true })),
      assertPaperAllowed: jest.fn(async () => undefined),
    };
    const service = new PosReturnsService(
      dataSource as never,
      inventory as never,
      posting as never,
      numbering as never,
      submissions as never,
      signing as never,
      contingencies as never,
    );
    return { service, sale, shift, manager, inventory, posting, assignCreditNoteNumber, submissions, contingencies, saved };
  };
  const dto = (over: object = {}) => ({ terminalId: 'T1', lines: [{ lineIndex: 0, quantity: 1 }], refundMethod: 'cash' as const, reason: 'Defectuoso', ...over });

  it('issues an E34 that cites the E32, restocks, posts, refunds from the drawer and owes the note to the DGII', async () => {
    const { service, shift, assignCreditNoteNumber, inventory, posting, submissions } = make();
    const result = await service.returnSale('org-1', 'sale-1', dto(), actor);

    expect(assignCreditNoteNumber).toHaveBeenCalledWith(
      expect.objectContaining({ emissionKind: 'ELECTRONIC', originalInvoice: expect.objectContaining({ fiscalNumber: 'E320000000015' }) }),
    );
    expect(result).toMatchObject({
      fiscalNumber: 'E340000000003',
      fiscalDocumentType: 'E34',
      subtotal: 250,
      tax: 45,
      total: 295,
      fullReturn: false,
      late: false,
      shiftId: 'shift-9',
      costOfReturn: 120,
      fiscalStamp: { securityCode: 'Ab3dE9' },
    });
    expect(inventory.increaseStock).toHaveBeenCalledWith('p1', 1, expect.anything(), 'org-1', expect.objectContaining({ sourceType: 'pos_sale_return' }));
    // Its goods before its number: the order every document takes them in (R-15).
    expect(inventory.hold).toHaveBeenCalledWith(expect.anything(), 'org-1', ['p1']);
    expect(inventory.hold.mock.invocationCallOrder[0]).toBeLessThan(assignCreditNoteNumber.mock.invocationCallOrder[0]);
    expect(posting.postReturn).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      { cash: 295, nonCash: 0, goodsRevenue: 250, servicesRevenue: 0, goodsDiscount: 0, servicesDiscount: 0, tax: 45, cost: 120 },
      expect.anything(),
      expect.any(String),
      'sup-1',
    );
    expect(submissions.registerPendingPosReturn).toHaveBeenCalledWith(expect.objectContaining({ fiscalNumber: 'E340000000003' }), 'DO', expect.anything());
    expect(submissions.assertPosReturnIssuable).toHaveBeenCalledWith(expect.objectContaining({ fiscalNumber: 'E340000000003' }), expect.anything());
    expect(submissions.processPosReturn).toHaveBeenCalledWith(expect.any(String), 'org-1', expect.any(Function), { sealOnly: true });
    expect(shift).toMatchObject({ refundsTotal: 295, refundsCount: 1, cashRefundsTotal: 295 });
  });

  it('a service line is not restocked, and is credited to service revenue', async () => {
    const { service, inventory, posting } = make();
    await service.returnSale('org-1', 'sale-1', dto({ lines: [{ lineIndex: 1, quantity: 1 }], refundMethod: 'card' }), actor);
    expect(inventory.increaseStock).not.toHaveBeenCalled();
    expect(posting.postReturn.mock.calls[0][2]).toMatchObject({ cash: 0, nonCash: 118, goodsRevenue: 0, servicesRevenue: 100, tax: 18 });
  });

  it('every line whole, in one return, annuls the sale', async () => {
    const { service } = make();
    const result = await service.returnSale(
      'org-1',
      'sale-1',
      dto({ lines: [0, 1, 2].map((lineIndex) => ({ lineIndex, quantity: ITEMS[lineIndex].quantity })) }),
      actor,
    );
    expect(result).toMatchObject({ fullReturn: true, subtotal: 949.99, tax: 171, total: 1120.99 });
  });

  it('more than thirty days after the sale, the price is refunded without the ITBIS', async () => {
    const { service } = make({ sale: { createdAt: daysAgo(45) } });
    const result = await service.returnSale('org-1', 'sale-1', dto(), actor);
    expect(result).toMatchObject({ late: true, tax: 0, total: 250 });
  });

  it('a pre-printed issuer credits its B02 with a pre-printed note, and owes the DGII nothing to transmit', async () => {
    const { service, assignCreditNoteNumber, submissions } = make({
      sale: { fiscalNumber: 'B0200000101', fiscalDocumentType: 'B02' },
      declarationRequired: false,
      electronic: false,
    });
    assignCreditNoteNumber.mockResolvedValueOnce({ fiscalNumber: 'B0400000007', documentType: 'B04', expiresAt: null, sequence: 7, series: '' });
    const result = await service.returnSale('org-1', 'sale-1', dto(), actor);
    expect(assignCreditNoteNumber).toHaveBeenCalledWith(expect.objectContaining({ emissionKind: null }));
    expect(result).toMatchObject({ fiscalNumber: 'B0400000007', fiscalStamp: null });
    expect(submissions.registerPendingPosReturn).not.toHaveBeenCalled();
  });

  it('under a contingency it declared, credits even an e-CF with a pre-printed note (R-03)', async () => {
    const { service, assignCreditNoteNumber, submissions } = make({ covered: true, electronic: false });
    assignCreditNoteNumber.mockResolvedValueOnce({ fiscalNumber: 'B0400000008', documentType: 'B04', expiresAt: null, sequence: 8, series: '' });
    const result = await service.returnSale('org-1', 'sale-1', dto(), actor);
    expect(assignCreditNoteNumber).toHaveBeenCalledWith(
      expect.objectContaining({ preferTraditional: true, originalInvoice: expect.objectContaining({ fiscalNumber: 'E320000000015' }) }),
    );
    expect(assignCreditNoteNumber).not.toHaveBeenCalledWith(expect.objectContaining({ emissionKind: 'ELECTRONIC' }));
    expect(result).toMatchObject({ fiscalNumber: 'B0400000008' });
    expect(submissions.registerPendingPosReturn).not.toHaveBeenCalled();
  });

  it('a sale without a comprobante is returned without a credit note', async () => {
    const { service, assignCreditNoteNumber } = make({ sale: { fiscalNumber: null, fiscalDocumentType: null } });
    const result = await service.returnSale('org-1', 'sale-1', dto(), actor);
    expect(assignCreditNoteNumber).not.toHaveBeenCalled();
    expect(result).toMatchObject({ fiscalNumber: null, fiscalStamp: null });
  });

  it('refuses a voided sale, and a till with no open shift, before moving anything', async () => {
    const voided = make({ sale: { status: PosSaleStatus.CANCELLED } });
    await expect(voided.service.returnSale('org-1', 'sale-1', dto(), actor)).rejects.toMatchObject({ messageKey: 'pos.return_of_voided_sale' });
    const closed = make({ shift: null });
    await expect(closed.service.returnSale('org-1', 'sale-1', dto(), actor)).rejects.toMatchObject({ messageKey: 'pos.return_needs_open_shift' });
    expect(closed.inventory.increaseStock).not.toHaveBeenCalled();
    expect(closed.posting.postReturn).not.toHaveBeenCalled();
  });

  it('refuses to return what an earlier return already took back', async () => {
    const previous = [{ items: returnLines({ items: ITEMS } as PosSale, [], [{ lineIndex: 0, quantity: 3 }], false, 'DOP') } as PosSaleReturn];
    const { service, posting } = make({ previous });
    await expect(service.returnSale('org-1', 'sale-1', dto(), actor)).rejects.toMatchObject({ messageKey: 'pos.return_exceeds_sold' });
    expect(posting.postReturn).not.toHaveBeenCalled();
  });
});
