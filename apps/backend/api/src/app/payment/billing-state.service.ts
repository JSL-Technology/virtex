import { Injectable, Logger } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { actAsTenantWithin } from '../shared/tenancy/tenant-job';
import type { Plan } from '../saas/entities/plan.entity';
import { SAAS_CONFIG } from '../saas/saas.config';
import { applyDunningWindow, type PlanChange, SubscriptionStanding } from '../saas/plan-change';
import type { Subscription } from '../control-plane/entities/subscription.entity';
import { SubscriptionsService } from '../control-plane/subscriptions/subscriptions.service';

/** The payment provider's view of one subscription, read the same way by every adapter. */
export interface SubscriptionSnapshot {
  subscriptionId: string;
  customerId: string | null;
  status: string;
  periodEnd: Date | null;
  /** The plan its price bills; `null` when the price is none of ours, and the plan is left alone. */
  plan: Plan | null;
}

/** The company an organization is billed through, when it does not manage its own billing. */
export interface BillingParent {
  organizationId: string;
  name: string;
}

/**
 * What the payment provider says, recorded on the subscription it is about.
 *
 * Billing state belongs to the SUBSCRIPTION, not to one company. The subscription is the
 * organization's (`control_plane.subscriptions`), and every company enabled under it works under
 * the same one: a group billed through its parent is one subscription, so a cancellation, a plan
 * change or a recovered payment reaches the whole group because there is nothing else to reach.
 * Every webhook handler used to locate «the» company with `findOne` and update one company of the
 * group. Copying the state onto every company that carried the provider's id, as this did next,
 * also updated companies of OTHER customers that carried it.
 *
 * Every adapter records through here, and the plan changes through `SubscriptionsService.changePlan`.
 * The subscription is locked first — the browser's return and the webhook race for the same checkout
 * constantly. What is recorded, and the order: the provider's references, the status and period, the
 * dunning window, then the plan. It returns the companies whose cached entitlement is now stale, for
 * the caller to invalidate once the transaction has committed.
 */
@Injectable()
export class BillingStateService {
  private readonly logger = new Logger(BillingStateService.name);

  constructor(private readonly subscriptions: SubscriptionsService) {}

  /** The subscription a provider's subscription bills, locked; `null` when it bills none of ours. */
  subscriptionOn(manager: EntityManager, providerSubscriptionId: string): Promise<Subscription | null> {
    return this.subscriptions.subscriptionBilledBy(manager, providerSubscriptionId);
  }

  /**
   * The subscription an organization's billing is recorded on, locked: the one it works under, or
   * a new one of its organization when it has none — what its first checkout completes.
   *
   * Read BEFORE the subscription moves to a new provider subscription, so the companies working
   * under it move with it.
   */
  subscriptionFor(manager: EntityManager, organizationId: string): Promise<Subscription> {
    return this.subscriptions.subscriptionForBilling(manager, organizationId);
  }

  /** The companies that work under a subscription, in id order. */
  companiesOn(manager: EntityManager, subscription: Subscription): Promise<string[]> {
    return this.subscriptions.companiesUnder(manager, subscription.id);
  }

  /**
   * The provider's customer an organization's checkout is paid by, kept on the subscription it will
   * complete. Only when it has none: an organization's customer is not replaced by a checkout.
   */
  async recordCustomer(manager: EntityManager, organizationId: string, customerId: string): Promise<void> {
    const subscription = await this.subscriptionFor(manager, organizationId);
    if (subscription.externalCustomerId) return;
    if (await this.subscriptions.customerPaysForAnother(manager, customerId, subscription.subscriberOrganizationId)) {
      this.logger.warn(
        { event: 'provider_customer_pays_for_another_organization', organizationId, subscriptionId: subscription.id },
        '[SECURITY] A provider customer that pays for another organization was not attached to this one.',
      );
      return;
    }
    await this.subscriptions.recordProviderState(manager, subscription, { externalCustomerId: customerId });
  }

  /**
   * Record the provider's view of a subscription.
   *
   * The plan moves only while the subscription is in force. A checkout paid with a method that
   * settles later (a bank slip, a cash voucher) completes with an `incomplete` subscription, and
   * the plan it is buying is not the customer's until that payment lands — at which point the
   * provider reports the subscription active and this runs again with the same price.
   *
   * Two references are refused rather than recorded:
   * - a provider subscription already recorded on ANOTHER subscription of ours (a checkout replayed
   *   onto a company it was not bought for);
   * - a provider customer that pays for another organization.
   * Either would make one provider's word change two customers' rights. Nothing is written, and the
   * refusal is logged for an operator.
   *
   * @returns the companies whose cached entitlement is stale once this commits.
   */
  async record(manager: EntityManager, subscription: Subscription, snapshot: SubscriptionSnapshot, change: PlanChange): Promise<string[]> {
    if (snapshot.subscriptionId !== subscription.externalSubscriptionId) {
      const recorded = await this.subscriptions.subscriptionBilledBy(manager, snapshot.subscriptionId);
      if (recorded && recorded.id !== subscription.id) {
        this.logger.warn(
          { event: 'provider_subscription_already_recorded', subscriptionId: subscription.id, recordedOn: recorded.id },
          '[SECURITY] A provider subscription already recorded on another subscription was not applied to this one.',
        );
        return [];
      }
    }
    if (
      snapshot.customerId &&
      snapshot.customerId !== subscription.externalCustomerId &&
      (await this.subscriptions.customerPaysForAnother(manager, snapshot.customerId, subscription.subscriberOrganizationId))
    ) {
      this.logger.warn(
        { event: 'provider_customer_pays_for_another_organization', subscriptionId: subscription.id },
        '[SECURITY] A provider customer that pays for another organization was not applied to this subscription.',
      );
      return [];
    }

    const window = { gracePeriodEnd: subscription.gracePeriodEnd };
    applyDunningWindow(window, snapshot.status, SAAS_CONFIG.GRACE_PERIOD_DAYS);
    await this.subscriptions.recordProviderState(manager, subscription, {
      externalSubscriptionId: snapshot.subscriptionId,
      externalCustomerId: snapshot.customerId ?? undefined,
      status: snapshot.status,
      periodEnd: snapshot.periodEnd ?? undefined,
      gracePeriodEnd: window.gracePeriodEnd,
    });
    if (snapshot.plan && SubscriptionStanding.IN_FORCE.has(snapshot.status)) {
      await this.subscriptions.changePlan(manager, subscription, snapshot.plan, change);
    }
    return this.subscriptions.companiesUnder(manager, subscription.id);
  }

  /**
   * The company an organization is billed through, or `null` when it manages its own billing.
   *
   * A company created under another one works under its parent's subscription, and with it the
   * card, the invoices and the provider's portal. Its own administrator is not the parent's — so a
   * subsidiary that could open the portal saw and changed the parent's card, and one that could
   * change plan changed the whole group's. Billing is managed where it is paid. A company linked
   * under a parent after the fact keeps its own subscription, and its own billing.
   */
  async billingParentOf(manager: EntityManager, organizationId: string): Promise<BillingParent | null> {
    // The link is read AS the company asked about: `organization_subsidiaries` shows a link only
    // inside the tenant of the company asking (AUDIT-008), and a payment webhook asks with no
    // company at all — it would have found no parent, and told every subsidiary about the
    // parent's card. Inside a transaction (the webhook's), as that company for the read; a
    // request asks about its own company, whose context it already has.
    const read = (): Promise<Array<{ id: string; legal_name: string }>> =>
      manager.query(
      `SELECT p."id", p."legal_name"
         FROM "organization_subsidiaries" s
         JOIN "organizations" p ON p."id" = s."parent_organization_id"
         JOIN "control_plane"."product_enablements" own ON own."legal_entity_id" = s."subsidiary_organization_id" AND own."product_code" = 'erp'
         JOIN "control_plane"."subscriptions" mine ON mine."id" = own."subscription_id"
         JOIN "control_plane"."product_enablements" theirs ON theirs."legal_entity_id" = p."id" AND theirs."product_code" = 'erp'
         JOIN "control_plane"."subscriptions" parents ON parents."id" = theirs."subscription_id"
        WHERE s."subsidiary_organization_id" = $1
          AND (   mine."id" = parents."id"
               OR (mine."external_customer_id" IS NOT NULL AND mine."external_customer_id" = parents."external_customer_id"))
        LIMIT 1`,
      [organizationId],
    );
    const [row] = manager.queryRunner?.isTransactionActive
      ? await actAsTenantWithin(manager, organizationId, read)
      : await read();
    return row ? { organizationId: row.id, name: row.legal_name } : null;
  }
}
