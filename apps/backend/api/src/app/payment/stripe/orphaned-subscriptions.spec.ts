import type Stripe from 'stripe';
import { StripeOrphanedSubscriptions } from './orphaned-subscriptions';

/**
 * The invoices are built with Stripe's own types, never cast. The double these tests used to have gave
 * the invoice a `payment_intent` it stopped carrying in 2025, so they passed while no refund was ever
 * asked for.
 */
type Payment = Pick<Stripe.InvoicePayment, 'id' | 'status' | 'payment'>;
const invoiceWith = (...payments: Payment[]): Pick<Stripe.Invoice, 'id'> & { payments: { data: Payment[] } } => ({ id: 'in_1', payments: { data: payments } });
const byIntent = (id: string, status = 'paid'): Payment => ({ id: `inpay_${id}`, status, payment: { type: 'payment_intent', payment_intent: id } });

describe('undoing the charge of an account that could not be created', () => {
  const stripe = {
    subscriptions: { cancel: jest.fn(), retrieve: jest.fn() },
    invoices: { list: jest.fn() },
    refunds: { create: jest.fn() },
  };
  const dataSource = { transaction: jest.fn(async (work: (manager: unknown) => unknown) => work({})) };
  const billing = { subscriptionOn: jest.fn() };
  const orphans = new StripeOrphanedSubscriptions(stripe as never, dataSource as never, billing as never);

  beforeEach(() => {
    jest.clearAllMocks();
    billing.subscriptionOn.mockResolvedValue(null);
    stripe.subscriptions.cancel.mockResolvedValue({ status: 'canceled' });
    stripe.invoices.list.mockResolvedValue({ data: [invoiceWith(byIntent('pi_1'))] });
    stripe.refunds.create.mockResolvedValue({ id: 're_1' });
  });

  it('cancels first and refunds second', async () => {
    const steps: string[] = [];
    stripe.subscriptions.cancel.mockImplementation(async () => void steps.push('cancel'));
    stripe.refunds.create.mockImplementation(async () => void steps.push('refund'));

    await expect(orphans.void('sub_1', 'materialisation failed')).resolves.toBe(true);

    // Stopping the recurring charge is the part that must not be missed; a refund can be issued
    // by hand later, whereas an uncancelled subscription bills a stranger every month.
    expect(steps).toEqual(['cancel', 'refund']);
    expect(stripe.subscriptions.cancel).toHaveBeenCalledWith('sub_1', { prorate: false });
  });

  it('refunds every payment its invoices took, asking for them the way the API gives them', async () => {
    const byCharge: Payment = { id: 'inpay_ch', status: 'paid', payment: { type: 'charge', charge: 'ch_1' } };
    stripe.invoices.list.mockResolvedValue({ data: [invoiceWith(byIntent('pi_1'), byIntent('pi_open', 'open')), invoiceWith(byCharge), invoiceWith()] });

    await expect(orphans.void('sub_1', 'materialisation failed')).resolves.toBe(true);

    expect(stripe.invoices.list).toHaveBeenCalledWith(expect.objectContaining({ subscription: 'sub_1', expand: ['data.payments'] }));
    expect(stripe.refunds.create.mock.calls.map(([{ payment_intent, charge }]) => payment_intent ?? charge)).toEqual(['pi_1', 'ch_1']);
  });

  it('has nothing to refund when nothing was charged yet, as in a trial', async () => {
    stripe.invoices.list.mockResolvedValue({ data: [invoiceWith()] });

    await expect(orphans.void('sub_1', 'reason')).resolves.toBe(true);

    expect(stripe.refunds.create).not.toHaveBeenCalled();
  });

  it('can be asked again: what an earlier attempt already did counts as done', async () => {
    stripe.subscriptions.cancel.mockRejectedValue(new Error('No such subscription'));
    stripe.subscriptions.retrieve.mockResolvedValue({ status: 'canceled' });
    stripe.invoices.list.mockResolvedValue({ data: [invoiceWith(byIntent('pi_1'), byIntent('pi_2'))] });
    stripe.refunds.create.mockRejectedValueOnce(Object.assign(new Error('already refunded'), { code: 'charge_already_refunded' }));

    await expect(orphans.void('sub_1', 'reason')).resolves.toBe(true);

    // The second payment had not been refunded, and now it is.
    expect(stripe.refunds.create).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['cancelling', () => stripe.subscriptions.cancel.mockRejectedValue(new Error('Stripe is down'))],
    ['listing what it charged', () => stripe.invoices.list.mockRejectedValue(new Error('Stripe is down'))],
    ['refunding', () => stripe.refunds.create.mockRejectedValue(new Error('Stripe is down'))],
  ])('never throws, because it runs inside a failure path already, and says it is not done: %s', async (_step, breaks) => {
    stripe.subscriptions.retrieve.mockResolvedValue({ status: 'active' });
    breaks();

    await expect(orphans.void('sub_1', 'materialisation failed')).resolves.toBe(false);
  });

  it('does not attempt a refund when the cancellation failed', async () => {
    stripe.subscriptions.cancel.mockRejectedValue(new Error('Stripe is down'));
    stripe.subscriptions.retrieve.mockRejectedValue(new Error('Stripe is down'));

    await expect(orphans.void('sub_1', 'reason')).resolves.toBe(false);

    expect(stripe.refunds.create).not.toHaveBeenCalled();
  });

  it('leaves alone a subscription that bills one of ours, whoever asks, and there is nothing left to undo', async () => {
    billing.subscriptionOn.mockResolvedValue({ id: 'subscription-1' });

    await expect(orphans.void('sub_1', 'asked by mistake')).resolves.toBe(true);

    expect(billing.subscriptionOn).toHaveBeenCalledWith(expect.anything(), 'sub_1');
    expect(stripe.subscriptions.cancel).not.toHaveBeenCalled();
    expect(stripe.refunds.create).not.toHaveBeenCalled();
  });

  it('leaves alone one it cannot tell apart from that, and it is not done', async () => {
    billing.subscriptionOn.mockRejectedValue(new Error('Connection terminated unexpectedly'));

    await expect(orphans.void('sub_1', 'reason')).resolves.toBe(false);

    expect(stripe.subscriptions.cancel).not.toHaveBeenCalled();
  });

  it('has nothing to undo without a provider: nothing was charged', async () => {
    await expect(new StripeOrphanedSubscriptions(null, dataSource as never, billing as never).void('sub_1', 'reason')).resolves.toBe(true);
  });
});
