import { Inject, Injectable, Logger } from '@nestjs/common';
import Stripe from 'stripe';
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

  // `null` when STRIPE_SECRET_KEY is not set: there is no charge to undo.
  constructor(@Inject(STRIPE_CLIENT) private readonly stripe: Stripe | null) {}

  /**
   * Cancel it and refund what it charged.
   *
   * Cancellation comes first and the refund is best-effort after it: stopping the recurring
   * charge is the part that must not be missed, and a refund can be issued by hand later, while
   * an uncancelled subscription quietly bills a stranger every month.
   *
   * Errors are logged, never thrown. This runs inside a failure path already; making the
   * compensation itself able to fail the request would replace one bad outcome with two.
   */
  async void(subscriptionId: string, reason: string): Promise<void> {
    if (!this.stripe || !subscriptionId) return;

    try {
      await this.stripe.subscriptions.cancel(subscriptionId, {
        prorate: false,
      });
      this.logger.warn(
        { event: 'orphaned_subscription_cancelled', subscriptionId, reason },
        '[BILLING] Cancelled a subscription whose account could not be created.',
      );
    } catch (error) {
      this.logger.error(
        { event: 'orphaned_subscription_cancel_failed', subscriptionId, reason },
        `[BILLING] Could not cancel orphaned subscription: ${(error as Error).message}. Resolve it by hand.`,
      );
      return;
    }

    try {
      const invoices = await this.stripe.invoices.list({ subscription: subscriptionId, limit: 1 });
      const charged = invoices.data.find((invoice) => (invoice.amount_paid ?? 0) > 0);
      const paymentIntent = (charged as unknown as { payment_intent?: string | null })?.payment_intent;
      if (typeof paymentIntent === 'string') {
        await this.stripe.refunds.create({
          payment_intent: paymentIntent,
          reason: 'requested_by_customer',
          metadata: { orphanedSubscriptionId: subscriptionId, failure: reason.slice(0, 200) },
        });
        this.logger.warn(
          { event: 'orphaned_subscription_refunded', subscriptionId },
          '[BILLING] Refunded the charge for an account that could not be created.',
        );
      }
    } catch (error) {
      this.logger.error(
        { event: 'orphaned_subscription_refund_failed', subscriptionId },
        `[BILLING] Subscription cancelled but the refund failed: ${(error as Error).message}. Issue it by hand.`,
      );
    }
  }
}
