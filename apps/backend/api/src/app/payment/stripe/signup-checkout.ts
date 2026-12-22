import type Stripe from 'stripe';
import { RegistrationPaymentCompletedEvent } from '../events/registration-payment-completed.event';
import { idOf, periodEndOf } from './stripe-objects';

/**
 * The payment-first signup a completed checkout pays for, as the auth side hears of it; `null` for
 * every other event. Its metadata names the pending registration, because no organization exists yet.
 */
export function signupPaidBy(event: Stripe.Event, subscription: Stripe.Subscription | null): RegistrationPaymentCompletedEvent | null {
  if (event.type !== 'checkout.session.completed' || !subscription) return null;
  const session = event.data.object as Stripe.Checkout.Session;
  const pendingRegistrationId = session.metadata?.['pendingRegistrationId'];
  const customerId = idOf(session.customer);
  if (!pendingRegistrationId || !customerId) return null;
  return new RegistrationPaymentCompletedEvent(pendingRegistrationId, {
    customerId,
    subscriptionId: subscription.id,
    status: subscription.status,
    currentPeriodEnd: periodEndOf(subscription),
  });
}
