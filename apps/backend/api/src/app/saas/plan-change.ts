/**
 * Why an organization's plan changed: the `reason` on its row in `organization_subscription_history`.
 *
 * A closed list because the history is read by whoever has to reconcile what a customer was charged
 * for against what the product let them use, and a free-text reason cannot be grouped or counted.
 */
import { DAY_MS } from '@virtex/shared/formats';
import { SubscriptionStanding } from '@virtex/shared/types';
export enum PlanChangeReason {
  /** The plan a signup paid for, recorded when its organization is created. */
  REGISTRATION = 'registration',
  /** A new subscription bought from inside the product. */
  CHECKOUT = 'checkout',
  /**
   * The subscription's price changed at the payment provider: an in-app plan change the customer
   * confirmed there, the provider's portal, or an operator in the provider's dashboard.
   */
  PROVIDER_UPDATE = 'provider_update',
  /** Granted without a payment: a tenant provisioned directly, outside the paid signup. */
  PLATFORM_GRANT = 'platform_grant',
  /** A company created under another one, billed through its parent's subscription. */
  BILLED_THROUGH_PARENT = 'billed_through_parent',
}

export interface PlanChange {
  reason: PlanChangeReason;
  /** The person who caused it, when a person did. A provider's own event has none. */
  changedBy?: string | null;
}

/**
 * Whether a company is in service: a subscription in force, or a grace period that has not ended.
 *
 * The one rule both doors apply — `ProductAccessGuard` for a request, and every job that acts
 * on a company's behalf without one (the payment reminders its customers receive): a company whose
 * subscription lapsed must not keep e-mailing its customers from a product it no longer has.
 */
export function inService(
  organization: { subscriptionStatus: string | null; gracePeriodEnd: Date | string | null },
  now: Date = new Date(),
): boolean {
  if (!organization.subscriptionStatus) return false;
  if (SubscriptionStanding.IN_FORCE.has(organization.subscriptionStatus)) return true;
  const graceEnd = organization.gracePeriodEnd ? new Date(organization.gracePeriodEnd) : null;
  return Boolean(graceEnd && graceEnd > now);
}

/**
 * The dunning window, applied to a status the provider reported.
 *
 * It opens on the first sign of a failed charge and does not move after that. It used to be reset
 * to "now + N days" by every failed retry and by every subscription update in arrears, so the
 * bounded grace period lasted as long as the provider kept retrying, plus N days — and a grace an
 * operator had granted could be cut short by the next event. It closes when the customer is back
 * in good standing. Any other status (cancelled, expired) leaves it alone: a window already open
 * runs to its end, and none is opened for a subscription that has ended.
 */
export function applyDunningWindow(
  organization: { gracePeriodEnd: Date | null },
  status: string,
  graceDays: number,
  now: Date = new Date(),
): void {
  if (SubscriptionStanding.GOOD_STANDING.has(status)) {
    organization.gracePeriodEnd = null;
    return;
  }
  if (SubscriptionStanding.IN_ARREARS.has(status) && !organization.gracePeriodEnd) {
    organization.gracePeriodEnd = new Date(now.getTime() + graceDays * DAY_MS);
  }
}
