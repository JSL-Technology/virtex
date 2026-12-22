import { StripeOrphanedSubscriptions } from './orphaned-subscriptions';

describe('compensating a charge whose account could not be created', () => {
  const stripe = { subscriptions: { cancel: jest.fn() }, invoices: { list: jest.fn() }, refunds: { create: jest.fn() } };
  const orphans = new StripeOrphanedSubscriptions(stripe as never);

  beforeEach(() => jest.clearAllMocks());

  it('cancels first and refunds second', async () => {
    const steps: string[] = [];
    stripe.subscriptions.cancel.mockImplementation(async () => void steps.push('cancel'));
    stripe.invoices.list.mockResolvedValue({
      data: [{ amount_paid: 4900, payment_intent: 'pi_1' }],
    });
    stripe.refunds.create.mockImplementation(async () => void steps.push('refund'));

    await orphans.void('sub_1', 'materialisation failed');

    // Stopping the recurring charge is the part that must not be missed; a refund can be issued
    // by hand later, whereas an uncancelled subscription bills a stranger every month.
    expect(steps).toEqual(['cancel', 'refund']);
  });

  it('never throws — it runs inside a failure path already', async () => {
    stripe.subscriptions.cancel.mockRejectedValue(new Error('Stripe is down'));

    await expect(orphans.void('sub_1', 'materialisation failed')).resolves.toBeUndefined();
  });

  it('does not attempt a refund when the cancellation failed', async () => {
    stripe.subscriptions.cancel.mockRejectedValue(new Error('Stripe is down'));

    await orphans.void('sub_1', 'reason');

    expect(stripe.refunds.create).not.toHaveBeenCalled();
  });
});
