import { EntityManager } from 'typeorm';
import { PosPostingService } from './pos-posting.service';
import { PosSale } from './entities/pos-sale.entity';
import { LedgerPostingRegistry } from '../contracts/ledger-posting/ledger-posting.contract';

/** A till sale's entries, through the ledger-posting contract (QA R3-C02). */
describe('PosPostingService', () => {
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
    defaultCashOverShortAccountId: 'over-short',
  };
  const sale = { id: 'sale-1', organizationId: 'org-1', terminalId: 'main', fiscalNumber: 'B0200000001' } as PosSale;

  function build(found: object | null = settings) {
    const manager = { findOne: jest.fn(async () => found) } as unknown as EntityManager;
    const ledger = {
      describeAll: jest.fn(async (_m: unknown, _o: unknown, words: Record<string, unknown>) =>
        Object.fromEntries(Object.keys(words).map((k) => [k, k])),
      ),
      post: jest.fn(async (...args: unknown[]) => ({ id: `je-${(args[2] as { journalCode: string }).journalCode}` })),
      reverse: jest.fn<Promise<undefined>, unknown[]>(async () => undefined),
    };
    return { service: new PosPostingService(ledger as unknown as LedgerPostingRegistry), ledger, manager };
  }

  it('posts revenue to VENTAS and cost to GENERAL, balanced, once per sale', async () => {
    const { service, ledger, manager } = build();
    const target = { ...sale } as PosSale;
    await service.post(
      manager,
      target,
      { cash: 1000, nonCash: 475, goodsRevenue: 1000, servicesRevenue: 250, goodsDiscount: 0, servicesDiscount: 0, tax: 225, costOfSale: 695.24 },
      '2026-11-01',
      'cashier-1',
    );

    const [revenue, cost] = ledger.post.mock.calls.map((call) => call[2] as { journalCode: string; lines: Array<{ accountId: string; debit: number; credit: number }> });
    expect(revenue.journalCode).toBe('VENTAS');
    expect(revenue.lines.map((l) => [l.accountId, l.debit, l.credit])).toEqual([
      ['cash', 1000, 0],
      ['bank', 475, 0],
      ['revenue', 0, 1000],
      ['services', 0, 250],
      ['tax', 0, 225],
    ]);
    expect(cost.journalCode).toBe('GENERAL');
    expect(cost.lines.map((l) => [l.accountId, l.debit, l.credit])).toEqual([
      ['cogs', 695.24, 0],
      ['inventory', 0, 695.24],
    ]);
    expect(ledger.post.mock.calls[0][3]).toMatchObject({ idempotencyKey: 'pos-sale:sale-1:revenue', module: 'accounts-receivable' });
    expect(target).toMatchObject({ journalEntryId: 'je-VENTAS', costJournalEntryId: 'je-GENERAL' });
  });

  it('refuses a sale it cannot post rather than selling off the books', async () => {
    const { service, ledger, manager } = build({ ...settings, defaultSalesTaxId: null });
    await expect(
      service.post(
        manager,
        { ...sale } as PosSale,
        { cash: 118, nonCash: 0, goodsRevenue: 100, servicesRevenue: 0, goodsDiscount: 0, servicesDiscount: 0, tax: 18, costOfSale: 0 },
        '2026-11-01',
        'c',
      ),
    ).rejects.toMatchObject({ messageKey: 'pos.accounting_setup_incomplete' });
    expect(ledger.post).not.toHaveBeenCalled();
  });

  describe('a discounted sale and its return (audit 2026-11-07, INV-04)', () => {
    const withDiscounts = { ...settings, defaultSalesDiscountsId: 'discounts' };
    const linesOf = (ledger: ReturnType<typeof build>['ledger']) =>
      (ledger.post.mock.calls[0][2] as { lines: Array<{ accountId: string; debit: number; credit: number }> }).lines.map((l) => [
        l.accountId,
        l.debit,
        l.credit,
      ]);

    it('credits revenue gross and debits the discount to its contra account, balanced', async () => {
      const { service, ledger, manager } = build(withDiscounts);
      // Goods 900 net after 100 off, services 240 net after 10 off, 162 of ITBIS on the goods' net.
      await service.post(
        manager,
        { ...sale } as PosSale,
        { cash: 1302, nonCash: 0, goodsRevenue: 900, servicesRevenue: 240, goodsDiscount: 100, servicesDiscount: 10, tax: 162, costOfSale: 0 },
        '2026-11-01',
        'cashier-1',
      );
      expect(linesOf(ledger)).toEqual([
        ['cash', 1302, 0],
        ['discounts', 110, 0],
        ['revenue', 0, 1000],
        ['services', 0, 250],
        ['tax', 0, 162],
      ]);
      expect(ledger.describeAll.mock.calls[0][2]).toMatchObject({ discount: { key: 'ledger.pos.discount', params: { ticket: 'SALE-1' } } });
    });

    it('without a discounts account debits the discount to revenue, which nets to the same', async () => {
      const { service, ledger, manager } = build(settings);
      await service.post(
        manager,
        { ...sale } as PosSale,
        { cash: 106.2, nonCash: 0, goodsRevenue: 90, servicesRevenue: 0, goodsDiscount: 10, servicesDiscount: 0, tax: 16.2, costOfSale: 0 },
        '2026-11-01',
        'cashier-1',
      );
      expect(linesOf(ledger)).toEqual([
        ['cash', 106.2, 0],
        ['revenue', 10, 0],
        ['revenue', 0, 100],
        ['tax', 0, 16.2],
      ]);
    });

    it('a return takes back revenue gross and the discount that came with it', async () => {
      const { service, ledger, manager } = build(withDiscounts);
      const saleReturn = { id: 'ret-1', organizationId: 'org-1', terminalId: 'main', fiscalNumber: 'E340000000001' };
      await service.postReturn(
        manager,
        saleReturn as never,
        { cash: 53.1, nonCash: 0, goodsRevenue: 45, servicesRevenue: 0, goodsDiscount: 5, servicesDiscount: 0, tax: 8.1, cost: 0 },
        sale,
        '2026-11-05',
        'supervisor-1',
      );
      expect(linesOf(ledger)).toEqual([
        ['revenue', 50, 0],
        ['tax', 8.1, 0],
        ['discounts', 0, 5],
        ['cash', 0, 53.1],
      ]);
      expect(ledger.describeAll.mock.calls[0][2]).toMatchObject({ discount: { key: 'ledger.pos.discount_returned' } });
    });
  });

  describe('the cash-up difference (audit 2026-11-07, INV-03)', () => {
    const shift = () => ({ id: 'a1b2c3d4-0000-4000-8000-000000000001', organizationId: 'org-1', terminalId: 'main', varianceJournalEntryId: null as string | null });
    const entryOf = (ledger: ReturnType<typeof build>['ledger']) =>
      ledger.post.mock.calls[0][2] as { journalCode: string; date: string; lines: Array<{ accountId: string; debit: number; credit: number }> };

    it('a shortage leaves the drawer: Dr cash over and short, Cr cash, once per shift', async () => {
      const { service, ledger, manager } = build();
      const target = shift();
      await service.postCashVariance(manager, target, -250.5, '2026-11-03', 'cashier-1');
      const entry = entryOf(ledger);
      expect(entry).toMatchObject({ journalCode: 'GENERAL', date: '2026-11-03' });
      expect(entry.lines.map((l) => [l.accountId, l.debit, l.credit])).toEqual([
        ['over-short', 250.5, 0],
        ['cash', 0, 250.5],
      ]);
      expect(ledger.post.mock.calls[0][3]).toMatchObject({
        idempotencyKey: 'pos-shift:a1b2c3d4-0000-4000-8000-000000000001:variance',
        systemReason: 'pos-cash-variance',
        actorUserId: 'cashier-1',
      });
      expect(ledger.describeAll.mock.calls[0][2]).toMatchObject({
        header: { key: 'ledger.pos.cash_variance', params: { shift: 'A1B2C3D4', terminal: 'main' } },
        cash: { key: 'ledger.pos.cash_short' },
      });
      expect(target.varianceJournalEntryId).toBe('je-GENERAL');
    });

    it('an overage enters it: Dr cash, Cr cash over and short', async () => {
      const { service, ledger, manager } = build();
      await service.postCashVariance(manager, shift(), 40, '2026-11-03', 'cashier-1');
      expect(entryOf(ledger).lines.map((l) => [l.accountId, l.debit, l.credit])).toEqual([
        ['cash', 40, 0],
        ['over-short', 0, 40],
      ]);
      expect(ledger.describeAll.mock.calls[0][2]).toMatchObject({ cash: { key: 'ledger.pos.cash_over' } });
    });

    it('a drawer that balances posts nothing, not even a rounding residue', async () => {
      const { service, ledger, manager } = build();
      const target = shift();
      await service.postCashVariance(manager, target, 0.001, '2026-11-03', 'cashier-1');
      await service.postCashVariance(manager, target, 0, '2026-11-03', 'cashier-1');
      expect(ledger.post).not.toHaveBeenCalled();
      expect(target.varianceJournalEntryId).toBeNull();
    });

    it('is undone and booked again when a late sale explains part of it, on the day of the close', async () => {
      const { service, ledger, manager } = build();
      const target = { ...shift(), varianceJournalEntryId: 'je-close' };
      const late = { saleId: 'b7c2f0aa-0000-4000-8000-000000000009', closedOn: '2026-11-03' };
      await service.restateCashVariance(manager, target, 12.5, late, 'cashier-1');
      expect(ledger.reverse.mock.calls[0].slice(1)).toEqual([
        'org-1',
        'je-close',
        { date: '2026-11-03', reason: { key: 'ledger.pos.cash_variance_restated', params: { sale: 'B7C2F0AA' } } },
        expect.objectContaining({ idempotencyKey: `pos-shift:${target.id}:variance:${late.saleId}:undone` }),
      ]);
      expect(entryOf(ledger).lines.map((l) => [l.accountId, l.debit, l.credit])).toEqual([
        ['cash', 12.5, 0],
        ['over-short', 0, 12.5],
      ]);
      expect(ledger.post.mock.calls[0][3]).toMatchObject({ idempotencyKey: `pos-shift:${target.id}:variance:${late.saleId}` });
      expect(target.varianceJournalEntryId).toBe('je-GENERAL');
    });

    it('leaves the shift with no entry when the late sale explains it whole', async () => {
      const { service, ledger, manager } = build();
      const target = { ...shift(), varianceJournalEntryId: 'je-close' };
      await service.restateCashVariance(manager, target, 0, { saleId: 'sale-9', closedOn: '2026-11-03' }, 'cashier-1');
      expect(ledger.reverse).toHaveBeenCalledTimes(1);
      expect(ledger.post).not.toHaveBeenCalled();
      expect(target.varianceJournalEntryId).toBeNull();
    });

    it('refuses to close off the books when there is nowhere to post the difference', async () => {
      for (const found of [{ ...settings, defaultCashOverShortAccountId: null }, { ...settings, defaultCashId: null }, null]) {
        const { service, ledger, manager } = build(found);
        await expect(service.postCashVariance(manager, shift(), -10, '2026-11-03', 'c')).rejects.toMatchObject({
          messageKey: 'pos.cash_variance_account_missing',
        });
        expect(ledger.post).not.toHaveBeenCalled();
      }
    });
  });

  it('a void reverses both entries on the void date', async () => {
    const { service, ledger, manager } = build();
    await service.reverse(manager, { ...sale, journalEntryId: 'je-1', costJournalEntryId: 'je-2' } as PosSale, '2026-11-02', 'Error de cobro', 'sup-1');
    expect(ledger.reverse.mock.calls.map((call) => [call[2], call[3]])).toEqual([
      ['je-1', { date: '2026-11-02', reason: 'Error de cobro' }],
      ['je-2', { date: '2026-11-02', reason: 'Error de cobro' }],
    ]);
  });
});

describe('LedgerPostingRegistry', () => {
  it('will not let a sale through unposted when accounting is not loaded', async () => {
    const registry = new LedgerPostingRegistry();
    expect(registry.available()).toBe(false);
    expect(() => registry.post({} as EntityManager, 'org-1', { journalCode: 'VENTAS', date: '2026-11-01', description: '', lines: [] }, { systemReason: 'x', source: { type: 'POS_SALE', id: 'sale-1' } })).toThrow(
      /No ledger posting gateway/,
    );
  });
});
