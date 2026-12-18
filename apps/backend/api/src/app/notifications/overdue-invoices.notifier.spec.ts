import { DataSource } from 'typeorm';
import { TenantUnitOfWork } from '../shared/tenancy/tenant-unit-of-work';
import { OverdueInvoicesNotifier } from './overdue-invoices.notifier';
import { NotificationsService } from './notifications.service';
import { SchedulerLockService } from '../shared/scheduler/scheduler-lock.service';

describe('OverdueInvoicesNotifier (QA R3-M09)', () => {
  let query: jest.Mock;
  let create: jest.Mock;
  let notifier: OverdueInvoicesNotifier;

  /** An open invoice as the notifier reads it. */
  const open = (overrides: Record<string, unknown>) => ({
    dueDate: '2026-10-25',
    issueDate: '2026-09-25',
    paymentSchedule: null,
    balance: '1475',
    baseBalance: '1475',
    currency: 'DOP',
    ...overrides,
  });

  beforeEach(() => {
    query = jest.fn();
    create = jest.fn().mockResolvedValue({});
    notifier = new OverdueInvoicesNotifier(
      new TenantUnitOfWork({ query, manager: { query, findOne: jest.fn(async () => ({ country: 'DO', baseCurrency: 'DOP' })) } } as unknown as DataSource),
      { createLocalizedNotification: create } as unknown as NotificationsService,
      {} as SchedulerLockService,
    );
  });

  it('looks a week back the first time, and tells who follows receivables', async () => {
    query
      .mockResolvedValueOnce([{ since: null }])
      .mockResolvedValueOnce([open({})])
      .mockResolvedValueOnce([
        { id: 'acc-1', language: 'es', permissions: 'accounts_receivable:view' },
        { id: 'pos-1', language: 'es', permissions: 'pos:sell' },
      ]);
    await expect(notifier.notify('org-1', '2026-10-30')).resolves.toBe(1);
    expect(query.mock.calls[1][1]).toEqual(['org-1', '2026-10-30']);
    expect(create).toHaveBeenCalledWith('acc-1', 'es', expect.objectContaining({
      titleKey: 'notifications.overdue_invoices.title',
      link: '/collections',
      params: expect.objectContaining({ count: 1, totalCount: 1 }),
    }));
  });

  it('sends nothing on a day with nothing newly overdue', async () => {
    query
      .mockResolvedValueOnce([{ since: '2026-10-29' }])
      .mockResolvedValueOnce([
        open({ dueDate: '2026-10-01' }),
        open({ dueDate: '2026-10-10' }),
        open({ dueDate: '2026-11-15' }), // not due yet
      ]);
    await expect(notifier.notify('org-1', '2026-10-30')).resolves.toBe(0);
    expect(create).not.toHaveBeenCalled();
  });

  /**
   * ARQ-11: the digest compared the invoice's LAST due date, so a 50/50 invoice whose first half
   * fell due yesterday was not in it until the second half did, a month later. It is overdue from
   * the earliest installment still owed — and one whose first half was paid is not.
   */
  it('counts an invoice overdue from its earliest unpaid installment', async () => {
    const halves = [
      { dueDate: '2026-10-29', percentage: 50, amount: 1000 },
      { dueDate: '2026-11-28', percentage: 50, amount: 1000 },
    ];
    query
      .mockResolvedValueOnce([{ since: '2026-10-29' }])
      .mockResolvedValueOnce([
        open({ dueDate: '2026-11-28', paymentSchedule: halves, balance: '2000', baseBalance: '2000' }),
        // First half paid: what is owed falls due on 2026-11-28.
        open({ dueDate: '2026-11-28', paymentSchedule: halves, balance: '1000', baseBalance: '1000' }),
      ])
      .mockResolvedValueOnce([{ id: 'acc-1', language: 'en', permissions: 'accounts_receivable:view' }]);
    await expect(notifier.notify('org-1', '2026-10-30')).resolves.toBe(1);
    expect(create).toHaveBeenCalledWith('acc-1', 'en', expect.objectContaining({
      params: expect.objectContaining({ count: 1, totalCount: 1 }),
    }));
  });
});
