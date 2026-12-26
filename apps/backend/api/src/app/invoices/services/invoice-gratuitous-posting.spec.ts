import { InvoicePostingService } from './invoice-posting.service';
import { InvoiceType } from '../entities/invoice.entity';
import { AccountRole } from '../../contracts/accounting/account-role.contract';

/**
 * A delivery free of charge (audit 2026-12-13, F-07) posts no receivable and no revenue: the company
 * bears the consumption tax the law charges on the goods' stated value, and the goods themselves are
 * charged to the giveaway expense instead of the cost of sales. Its cancellation is the exact mirror.
 */
describe('InvoicePostingService — delivery free of charge', () => {
  const settings = { baseCurrency: 'DOP' };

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

  /** The accounts the determination resolves for a sale (ARQ-02): the settings column, else the chart role. */
  const resolved: Partial<Record<AccountRole, string | null>> = {
    [AccountRole.ACCOUNTS_RECEIVABLE]: 'acc-ar',
    [AccountRole.SALES_REVENUE]: 'acc-rev',
    [AccountRole.TAX_PAYABLE]: 'acc-itbis',
    [AccountRole.COST_OF_GOODS_SOLD]: 'acc-cogs',
    [AccountRole.INVENTORY]: 'acc-inv',
    [AccountRole.GIVEAWAY_EXPENSE]: 'acc-giveaway',
    [AccountRole.EXCISE_TAX_PAYABLE]: 'acc-isc',
  };

  function service(overrides: { accounts?: Partial<Record<AccountRole, string | null>> } = {}) {
    const post = jest.fn(async (_manager: unknown, _organizationId: string, request: { lines: unknown[] }, context: { idempotencyKey: string }) => ({
      id: context.idempotencyKey,
      request,
    }));
    const ledgerPosting = {
      post,
      hasJournal: jest.fn(async () => true),
      defaultLedger: jest.fn(async () => ({ id: 'ledger-1', name: 'Principal' })),
      describe: jest.fn(async () => ({ description: 'texto' })),
      describeAll: jest.fn(async () => ({ cost: { description: 'costo' }, giveaway: { description: 'obsequio' }, stock: { description: 'inventario' } })),
    };
    const accounts = { ...resolved, ...overrides.accounts };
    const accountDetermination = {
      accountsFor: jest.fn(async (_manager: unknown, _organizationId: string, roles: readonly AccountRole[]) =>
        Object.fromEntries(roles.map((role) => [role, accounts[role] ?? null])),
      ),
    };
    const orgSettings = { getForOrg: jest.fn(async () => settings) };
    const svc = new InvoicePostingService(ledgerPosting as never, accountDetermination as never, orgSettings as never);
    return { svc, post, manager: {} };
  }

  const linesOf = (call: unknown[]) =>
    (call[2] as { lines: Array<{ accountId: string; debit: number; credit: number }> }).lines.map(
      ({ accountId, debit, credit }) => ({ accountId, debit, credit }),
    );

  it('charges the tax to the giveaway expense, with no receivable and no revenue', async () => {
    const { svc, post, manager } = service();
    await svc.post({ ...gift } as never, manager as never);

    const [revenue, cost] = post.mock.calls;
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
    const { svc, post, manager } = service();
    await svc.post({ ...gift, excise: 50, costOfSale: 0 } as never, manager as never);

    expect(post).toHaveBeenCalledTimes(1);
    expect(linesOf(post.mock.calls[0])).toEqual([
      { accountId: 'acc-giveaway', debit: 230, credit: 0 },
      { accountId: 'acc-itbis', debit: 0, credit: 180 },
      { accountId: 'acc-isc', debit: 0, credit: 50 },
    ]);
  });

  it('posts the exact mirror when the gift is cancelled, under keys of its own', async () => {
    const { svc, post, manager } = service();
    await svc.postCancellation({ ...gift } as never, '2026-12-20', manager as never);

    const [revenue, cost] = post.mock.calls;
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
    const { svc, post, manager } = service();
    await svc.post({ ...gift, type: InvoiceType.CREDIT_NOTE } as never, manager as never);
    expect(linesOf(post.mock.calls[0])).toEqual([
      { accountId: 'acc-giveaway', debit: 0, credit: 180 },
      { accountId: 'acc-itbis', debit: 180, credit: 0 },
    ]);
  });

  // Which account is the giveaway's — the column a person chose, else the chart's role — is the
  // determination's rule, proven against PostgreSQL in account-determination.integration.spec.
  it('charges the giveaway to the account the determination resolves for its role', async () => {
    const { svc, post, manager } = service({ accounts: { [AccountRole.GIVEAWAY_EXPENSE]: 'acc-role-giveaway' } });
    await svc.post({ ...gift, costOfSale: 0 } as never, manager as never);
    expect(linesOf(post.mock.calls[0])[0]).toEqual({ accountId: 'acc-role-giveaway', debit: 180, credit: 0 });
  });

  it('refuses by name when the company has no giveaway account at all', async () => {
    const { svc, post, manager } = service({ accounts: { [AccountRole.GIVEAWAY_EXPENSE]: null } });
    await expect(svc.post({ ...gift } as never, manager as never)).rejects.toMatchObject({
      messageKey: 'invoices.gratuitous.no_giveaway_account',
    });
    expect(post).not.toHaveBeenCalled();
  });

  it('keeps a sale on the cost of sales', async () => {
    const { svc, post, manager } = service();
    await svc.post({ ...gift, consideration: 'ONEROUS', netReceivable: 1180 } as never, manager as never);
    const [revenue, cost] = post.mock.calls;
    expect(linesOf(revenue).map((l) => l.accountId)).toEqual(['acc-ar', 'acc-rev', 'acc-itbis']);
    expect(linesOf(cost)[0]).toEqual({ accountId: 'acc-cogs', debit: 600, credit: 0 });
  });
});
