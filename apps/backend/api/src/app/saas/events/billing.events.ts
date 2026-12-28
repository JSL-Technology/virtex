import { domainEvent } from '../../common/events/domain-event';
import type { SaasResource } from '../enums/saas-resource.enum';

/** A charge of the subscription failed. The provider will try again, or the grace period runs out. */
export interface SubscriptionPaymentFailedEvent {
  organizationId: string;
  /** In the currency's minor units, as the provider states it. */
  amountDue: number;
  currency: string;
  nextAttempt: Date | null;
  gracePeriodEnd: Date | null;
}
export const SUBSCRIPTION_PAYMENT_FAILED = domainEvent<SubscriptionPaymentFailedEvent>('billing.payment_failed');

export interface SubscriptionPaymentSucceededEvent {
  organizationId: string;
  /** In the currency's minor units, as the provider states it. */
  amountPaid: number;
  currency: string;
}
export const SUBSCRIPTION_PAYMENT_SUCCEEDED = domainEvent<SubscriptionPaymentSucceededEvent>('billing.payment_succeeded');

/** How much of what its plan allows the company uses. */
export interface PlanLimitEvent {
  organizationId: string;
  resource: SaasResource;
  currentUsage: number;
  limit: number;
}
/** It is about to run out: told once a day at most. */
export const PLAN_LIMIT_NEAR = domainEvent<PlanLimitEvent>('saas.limit_warning');
export const PLAN_LIMIT_REACHED = domainEvent<PlanLimitEvent>('saas.limit_reached');
