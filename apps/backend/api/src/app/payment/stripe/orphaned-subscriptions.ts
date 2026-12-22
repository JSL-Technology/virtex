import { Inject, Injectable, Logger } from '@nestjs/common';
import Stripe from 'stripe';
import { DataSource } from 'typeorm';
import { BillingStateService } from '../billing-state.service';
import { idOf } from './stripe-objects';
import { STRIPE_CLIENT } from './stripe.provider';

/**
 * Subscriptions of Stripe whose account was never created.
 *
 * Payment-first signup takes the money before the organization exists, so when
 * `completePendingRegistration` fails the customer is charged for something they cannot use —
 * and, left alone, is charged again next month. Nothing did anything about that: the failure
 * rolled back the transaction and the subscription kept running.
 */
@Injectable()
export class StripeOrphanedSubscriptions {
  private readonly logger = new Logger(StripeOrphanedSubscriptions.name);

  constructor(
    // `null` when STRIPE_SECRET_KEY is not set: there is no charge to undo.
    @Inject(STRIPE_CLIENT) private readonly stripe: Stripe | null,
    private readonly dataSource: DataSource,
    private readonly billingState: BillingStateService,
  ) {}

  /**
   * Cancel it and refund what it charged. Answers whether nothing is left to undo; while something is,
   * asking again is safe and is how it gets done: what an earlier attempt already did counts as done.
   *
   * A subscription that bills one of ours is not an orphan, and is left alone whoever asks. Undoing
   * a charge cannot be taken back, so it is checked here, where it is done, and not only by callers:
   * Stripe delivering a signup's event again, days later, cancelled what the customer was using. What
   * cannot be checked is not cancelled.
   *
   * Cancellation comes first: stopping the recurring charge is the part that must not be missed. A
   * refund can be issued by hand later, while an uncancelled subscription quietly bills a stranger
   * every month.
   *
   * Errors are logged, never thrown. This runs inside a failure path already; making the
   * compensation itself able to fail the request would replace one bad outcome with two.
   */
  async void(subscriptionId: string, reason: string): Promise<boolean> {
    if (!this.stripe || !subscriptionId) return true;

    let step: 'check' | 'cancel' | 'refund' = 'check';
    try {
      if (await this.billsOneOfOurs(subscriptionId)) {
        this.logger.warn(
          { event: 'orphaned_subscription_in_use', subscriptionId, reason },
          '[BILLING] Not cancelled: this subscription bills one of ours.',
        );
        return true;
      }
      step = 'cancel';
      await this.cancel(this.stripe, subscriptionId, reason);
      step = 'refund';
      await this.refund(this.stripe, subscriptionId, reason);
      return true;
    } catch (error) {
      this.logger.error(
        { event: `orphaned_subscription_${step}_failed`, subscriptionId, reason },
        `[BILLING] A charge without an account is not undone yet (${step}): ${(error as Error).message}. ` +
          'It is tried again when its event is delivered again; resolve it by hand if that ends without success.',
      );
      return false;
    }
  }

  private async billsOneOfOurs(subscriptionId: string): Promise<boolean> {
    const billed = await this.dataSource.transaction((manager) => this.billingState.subscriptionOn(manager, subscriptionId));
    return billed !== null;
  }

  private async cancel(stripe: Stripe, subscriptionId: string, reason: string): Promise<void> {
    try {
      await stripe.subscriptions.cancel(subscriptionId, { prorate: false });
    } catch (error) {
      // An earlier attempt may have cancelled it and gone no further. Its status says so for certain.
      const current = await stripe.subscriptions.retrieve(subscriptionId).catch(() => null);
      if (current?.status !== 'canceled') throw error;
      return;
    }
    this.logger.warn(
      { event: 'orphaned_subscription_cancelled', subscriptionId, reason },
      '[BILLING] Cancelled a subscription whose account could not be created.',
    );
  }

  /**
   * Every payment its invoices took: none was for a service anybody received.
   *
   * Read from `invoice.payments`, and with Stripe's own types. An invoice stopped carrying its
   * `payment_intent` in the 2025-03-31 version of the API, and a cast hid it: the refund was skipped
   * without a word while the customer was told it had been requested.
   */
  private async refund(stripe: Stripe, subscriptionId: string, reason: string): Promise<void> {
    const invoices = await stripe.invoices.list({ subscription: subscriptionId, limit: 100, expand: ['data.payments'] });
    const taken = invoices.data.flatMap((invoice) => invoice.payments?.data ?? []).filter(({ status }) => status === 'paid');

    for (const { id, payment } of taken) {
      const intent = idOf(payment.payment_intent);
      const charge = idOf(payment.charge);
      if (!intent && !charge) throw new Error(`payment ${id} was not taken by Stripe`);
      try {
        await stripe.refunds.create({
          ...(intent ? { payment_intent: intent } : { charge: charge as string }),
          reason: 'requested_by_customer',
          metadata: { orphanedSubscriptionId: subscriptionId, failure: reason.slice(0, 200) },
        });
      } catch (error) {
        // Stripe never refunds a charge twice, which is what makes asking again safe.
        if ((error as { code?: string }).code !== 'charge_already_refunded') throw error;
        continue;
      }
      this.logger.warn(
        { event: 'orphaned_subscription_refunded', subscriptionId, payment: id },
        '[BILLING] Refunded the charge for an account that could not be created.',
      );
    }
  }
}
