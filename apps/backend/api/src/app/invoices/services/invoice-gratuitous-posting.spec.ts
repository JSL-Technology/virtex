import { InvoicePostingService } from './invoice-posting.service';
import { InvoiceType } from '../entities/invoice.entity';
import { AccountRole } from '../../contracts/accounting/account-role.contract';

/**
 * A delivery free of charge (audit 2026-12-13, F-07) posts no receivable and no revenue: the company
 * bears the consumption tax the law charges on the goods' stated value, and the goods themselves are
 * charged to the giveaway expense instead of the cost of sales. Its cancellation is the exact mirror.
 */
describe('InvoicePostingService — delivery free of charge', () => {
  const settings = {
    baseCurrency: 'DOP',
    defaultAccountsReceivableId: 'acc-ar',
    defaultSalesRevenueId: 'acc-rev',
    defaultSalesTaxId: 'acc-itbis',
    defaultCostOfGoodsSoldId: 'acc-cogs',
    defaultInventoryId: 'acc-inv',
    defaultGiveawayExpenseAccountId: 'acc-giveaway',
    defaultExciseTaxPayableId: 'acc-isc',
  };

  const gift = {
    id: 'inv-1',
    organizationId: 'org-1',
    invoiceNumber: 'INV-QA-G1',
    fiscalNumber: 'E320000000001',
    customerName: 'Cliente QA',
    type: InvoiceType.INVOICE,
    consideration: 'GRATUITOUS',
    currencyCode: 'DOP',
    exchangeRate: 1,
    issueDate: '2026-12-13',
    netReceivable: 0,
    subtotal: 1000,
    goodsTotal: 1000,
    servicesTotal: 0,
    discountTotal: 0,
    tax: 180,
    excise: 0,
    serviceCharge: 0,
    taxWithheld: 0,
    incomeTaxWithheld: 0,
    costOfSale: 600,
  };

  function service(overrides: { settings?: Record<string, unknown>; roleAccounts?: Partial<Record<AccountRole, string>> } = {}) {
    const createWithManager = jest.fn(async (_m: unknown, dto: { lines: unknown[] }, _org: string, meta: { idempotencyKey: string }) => ({
      id: meta.idempotencyKey,
      dto,
    }));
    const narrative = {
      describe: jest.fn(async () => ({ description: 'texto' })),
      describeAll: jest.fn(async () => ({ cost: { description: 'costo' }, giveaway: { description: 'obsequio' }, stock: { description: 'inventario' } })),
    };
    const orgSettings = { getForOrg: jest.fn(async () => ({ ...settings, ...overrides.settings })) };
    const ledgerLookup = { findDefault: jest.fn(async () => ({ id: 'ledger-1' })) };
    const journalLookup = { findByCode: jest.fn(async (_o: string, code: string) => ({ id: `journal-${code}` })) };
    const manager = {
      findOne: jest.fn(async (_entity: unknown, options: { where: { systemRole: AccountRole } }) => {
        const id = overrides.roleAccounts?.[options.where.systemRole];
        return id ? { id } : null;
      }),
    };
    const svc = new InvoicePostingService(
      { createWithManager } as never,
      narrative as never,
      orgSettings as never,
      ledgerLookup as never,
      journalLookup as never,
      {} as never,
    );
    return { svc, createWithManager, manager };
  }

  const linesOf = (call: unknown[]) =>
    (call[1] as { lines: Array<{ accountId: string; debit: number; credit: number }> }).lines.map(
      ({ accountId, debit, credit }) => ({ accountId, debit, credit }),
    );

  it('charges the tax to the giveaway expense, with no receivable and no revenue', async () => {
    const { svc, createWithManager, manager } = service();
    await svc.post({ ...gift } as never, manager as never);

    const [revenue, cost] = createWithManager.mock.calls;
    expect(linesOf(revenue)).toEqual([
      { accountId: 'acc-giveaway', debit: 180, credit: 0 },
      { accountId: 'acc-itbis', debit: 0, credit: 180 },
    ]);
    expect(revenue[3]).toMatchObject({ idempotencyKey: 'invoice:inv-1:revenue' });
    const accounts = linesOf(revenue).map((l) => l.accountId);
    expect(accounts).not.toContain('acc-ar');
    expect(accounts).not.toContain('acc-rev');

    expect(linesOf(cost)).toEqual([
      { accountId: 'acc-giveaway', debit: 600, credit: 0 },
      { accountId: 'acc-inv', debit: 0, credit: 600 },
    ]);
  });

  it('credits the excise to its own payable and bears it with the tax', async () => {
    const { svc, createWithManager, manager } = service();
    await svc.post({ ...gift, excise: 50, costOfSale: 0 } as never, manager as never);

    expect(createWithManager).toHaveBeenCalledTimes(1);
    expect(linesOf(createWithManager.mock.calls[0])).toEqual([
      { accountId: 'acc-giveaway', debit: 230, credit: 0 },
      { accountId: 'acc-itbis', debit: 0, credit: 180 },
      { accountId: 'acc-isc', debit: 0, credit: 50 },
    ]);
  });

  it('posts the exact mirror when the gift is cancelled, under keys of its own', async () => {
    const { svc, createWithManager, manager } = service();
    await svc.postCancellation({ ...gift } as never, '2026-12-20', manager as never);

    const [revenue, cost] = createWithManager.mock.calls;
    expect(linesOf(revenue)).toEqual([
      { accountId: 'acc-giveaway', debit: 0, credit: 180 },
      { accountId: 'acc-itbis', debit: 180, credit: 0 },
    ]);
    expect(linesOf(cost)).toEqual([
      { accountId: 'acc-giveaway', debit: 0, credit: 600 },
      { accountId: 'acc-inv', debit: 600, credit: 0 },
    ]);
    expect(revenue[3]).toMatchObject({ idempotencyKey: 'invoice:inv-1:cancellation-revenue' });
    expect(cost[3]).toMatchObject({ idempotencyKey: 'invoice:inv-1:cancellation-cost' });
  });

  it('reverses a credit note of the gift', async () => {
    const { svc, createWithManager, manager } = service();
    await svc.post({ ...gift, type: InvoiceType.CREDIT_NOTE } as never, manager as never);
    expect(linesOf(createWithManager.mock.calls[0])).toEqual([
      { accountId: 'acc-giveaway', debit: 0, credit: 180 },
      { accountId: 'acc-itbis', debit: 180, credit: 0 },
    ]);
  });

  it('falls back to the chart account of the giveaway role when the settings name none', async () => {
    const { svc, createWithManager, manager } = service({
      settings: { defaultGiveawayExpenseAccountId: null },
      roleAccounts: { [AccountRole.GIVEAWAY_EXPENSE]: 'acc-role-giveaway' },
    });
    await svc.post({ ...gift, costOfSale: 0 } as never, manager as never);
    expect(linesOf(createWithManager.mock.calls[0])[0]).toEqual({ accountId: 'acc-role-giveaway', debit: 180, credit: 0 });
  });

  it('prefers the account the settings point at over the chart account of the role', async () => {
    const { svc, createWithManager, manager } = service({
      roleAccounts: { [AccountRole.GIVEAWAY_EXPENSE]: 'acc-role-giveaway' },
    });
    await svc.post({ ...gift, costOfSale: 0 } as never, manager as never);
    expect(linesOf(createWithManager.mock.calls[0])[0].accountId).toBe('acc-giveaway');
  });

  it('refuses by name when the company has no giveaway account at all', async () => {
    const { svc, createWithManager, manager } = service({ settings: { defaultGiveawayExpenseAccountId: null } });
    await expect(svc.post({ ...gift } as never, manager as never)).rejects.toMatchObject({
      messageKey: 'invoices.gratuitous.no_giveaway_account',
    });
    expect(createWithManager).not.toHaveBeenCalled();
  });

  it('keeps a sale on the cost of sales', async () => {
    const { svc, createWithManager, manager } = service();
    await svc.post({ ...gift, consideration: 'ONEROUS', netReceivable: 1180 } as never, manager as never);
    const [revenue, cost] = createWithManager.mock.calls;
    expect(linesOf(revenue).map((l) => l.accountId)).toEqual(['acc-ar', 'acc-rev', 'acc-itbis']);
    expect(linesOf(cost)[0]).toEqual({ accountId: 'acc-cogs', debit: 600, credit: 0 });
  });
});
