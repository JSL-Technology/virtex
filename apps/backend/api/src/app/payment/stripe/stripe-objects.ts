import type Stripe from 'stripe';

/** The id of a Stripe reference, whether it arrived expanded or as a bare id. */
export const idOf = (reference: string | { id: string } | null | undefined): string | null =>
  typeof reference === 'string' ? reference : reference?.id ?? null;

/**
 * Current period end of a subscription, in either shape Stripe has used.
 *
 * `current_period_end` lived on the subscription root through the 2025-01 API and moved onto
 * each subscription item afterwards. Reading only the root returns `undefined` against a newer
 * API version, and `new Date(undefined * 1000)` is an Invalid Date that TypeORM happily writes
 * — so the renewal date silently became null and every downstream period calculation drifted.
 */
export function periodEndOf(subscription: Stripe.Subscription): Date | null {
  const root = (subscription as unknown as { current_period_end?: number }).current_period_end;
  if (typeof root === 'number') return new Date(root * 1000);

  const itemEnd = subscription.items?.data
    ?.map((item) => (item as unknown as { current_period_end?: number }).current_period_end)
    .filter((value): value is number => typeof value === 'number')
    .sort((a, b) => b - a)[0];

  return typeof itemEnd === 'number' ? new Date(itemEnd * 1000) : null;
}

/** Stripe moved `subscription` off the invoice root in newer API versions; read both shapes. */
export function subscriptionIdOf(invoice: Stripe.Invoice): string | null {
  const direct = (invoice as unknown as { subscription?: string | { id: string } }).subscription;
  if (typeof direct === 'string') return direct;
  if (direct?.id) return direct.id;

  const parentSubscription = (
    invoice as unknown as {
      parent?: { subscription_details?: { subscription?: string | { id: string } } };
    }
  ).parent?.subscription_details?.subscription;
  if (typeof parentSubscription === 'string') return parentSubscription;
  return parentSubscription?.id ?? null;
}
