import type { EntityManager } from 'typeorm';
import { InvoicesService } from '../invoices.service';
import { InvoicePostingService } from './invoice-posting.service';

/**
 * INV-03 (audit 2026-10-31): an invoice for goods whose company had no cost-of-sales or inventory
 * account was posted without its cost — a log warning, and the inventory account stayed overstated
 * by exactly the goods that had just left the stock register. Issuing now refuses, which rolls the
 * stock movement back with it.
 */
describe('InvoicePostingService — cost of sale', () => {
  function service() {
    const posting = { createEntry: jest.fn() };
    const svc = new InvoicePostingService(
      posting as never, {} as never, {} as never, {} as never, {} as never, {} as never,
    );
    return { svc, posting };
  }
  const invoice = { invoiceNumber: 'INV-QA-1', organizationId: 'org-1', costOfSale: 1500, issueDate: '2026-11-07' };
  const postCost = (svc: InvoicePostingService, settings: Record<string, unknown>) =>
    (svc as unknown as { postCost: (...a: unknown[]) => Promise<string | null> }).postCost(
      invoice, { baseCurrency: 'DOP', ...settings }, {}, {}, false,
    );

  it.each([
    ['cost of sales', { defaultInventoryId: 'acc-inv' }],
    ['inventory', { defaultCostOfGoodsSoldId: 'acc-cogs' }],
  ])('refuses to post goods without the %s account', async (_label, settings) => {
    const { svc, posting } = service();
    await expect(postCost(svc, settings)).rejects.toMatchObject({
      messageKey: 'invoices.cost_accounts_not_configured',
    });
    expect(posting.createEntry).not.toHaveBeenCalled();
  });

  it('posts nothing, and asks for nothing, when the sale moved no stock', async () => {
    const { svc } = service();
    const none = (svc as unknown as { postCost: (...a: unknown[]) => Promise<string | null> }).postCost(
      { ...invoice, costOfSale: 0 }, { baseCurrency: 'DOP' }, {}, {}, false,
    );
    await expect(none).resolves.toBeNull();
  });
});

/**
 * What the goods cost is in the books' currency, whatever the invoice is in. It was rounded to the
 * invoice's: a company that keeps pesos and cents and invoices in Chilean pesos, which have none,
 * posted 37.00 for goods that left the stock ledger at 37.05 (audit 2026-12-27, FU-33).
 */
describe('InvoicesService — what the goods sold cost', () => {
  it('is rounded to the books’ currency, not to the invoice’s', async () => {
    const service = Object.assign(Object.create(InvoicesService.prototype), {
      goods: { decreaseStock: async () => ({ unitCost: 12.35 }) },
    }) as { moveStockForIssue(invoice: unknown, manager: EntityManager): Promise<void> };
    const manager = { findOne: async () => ({ baseCurrency: 'DOP' }) } as unknown as EntityManager;
    const invoice = { organizationId: 'org-1', currencyCode: 'CLP', costOfSale: 0, lineItems: [{ productId: 'p-1', isService: false, quantity: 3 }] };

    await service.moveStockForIssue(invoice, manager);

    expect(invoice.costOfSale).toBe(37.05);
  });
});
