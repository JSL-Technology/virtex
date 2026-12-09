import { Injectable, Logger } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { productNameKey, type ProductCode } from '@virtex/shared/types';
import type { Plan } from '../../saas/entities/plan.entity';
import type { PlanChange } from '../../saas/plan-change';
import { OrganizationSubscriptionHistory } from '../../organizations/entities/organization-subscription-history.entity';
import { actAsTenantWithin } from '../../shared/tenancy/tenant-job';
import { ConflictError, InternalServerError } from '../../i18n/localized.exception';
import { ProductEnablement } from '../entities/product-enablement.entity';
import { Subscription } from '../entities/subscription.entity';

/** What a new subscription starts with. */
export interface SubscriptionTerms {
  readonly product: ProductCode;
  readonly plan: Plan | null;
  readonly status: string | null;
  readonly periodStart?: Date | null;
  readonly periodEnd?: Date | null;
  readonly externalCustomerId?: string | null;
  readonly externalSubscriptionId?: string | null;
}

/** The fields of a subscription that the payment provider's word changes. */
type ProviderState = Pick<
  Subscription,
  'status' | 'periodStart' | 'periodEnd' | 'gracePeriodEnd' | 'externalCustomerId' | 'externalSubscriptionId'
>;

/**
 * The subscriptions of the control plane, and the one place they are written (docs/arquitectura/02
 * §6, M4).
 *
 * The ORGANIZATION contracts a product with a plan; each company works under one of its
 * subscriptions per product (`product_enablements`). A group billed through its parent is one
 * subscription with several companies enabled under it, not N copies of one contract kept in step.
 *
 * The database keeps the invariants for every path. A company is enabled only under a subscription
 * of its own organization. A provider's subscription bills one subscription, and a provider's
 * customer pays for one organization. While readers still read the company, its seven columns
 * of `organizations` are derived from here (`SubscriptionsInControlPlane1789920000000`).
 *
 * Everything runs in the CALLER's transaction, so a subscription and what moved it — a signup, a
 * webhook's idempotency record, a company joining a group — commit together. Invalidating cached
 * entitlements is the caller's job, after the commit: the writes that change what a company may do
 * return the companies whose cache is stale.
 */
@Injectable()
export class SubscriptionsService {
  private readonly logger = new Logger(SubscriptionsService.name);

  // ── Reads ──────────────────────────────────────────────────────────────────────────────────

  /** The organization that contracts for a legal entity: its tenant's. */
  async subscriberOf(manager: EntityManager, legalEntityId: string): Promise<string> {
    const [row]: Array<{ id: string }> = await manager.query(
      `SELECT t."subscriber_organization_id" AS "id"
         FROM "organizations" o
         JOIN "control_plane"."tenants" t ON t."id" = o."tenant_id"
        WHERE o."id" = $1`,
      [legalEntityId],
    );
    if (!row) throw new InternalServerError('organizations.organization_with_id_not_found', { id: legalEntityId });
    return row.id;
  }

  /**
   * The subscription a legal entity works under for a product, or `null`.
   *
   * With `lock`, the subscription is locked for the rest of the transaction — the browser's return
   * from checkout and the webhook race for the same one constantly. The enablement is read again
   * once the lock is held: if the company was moved to another subscription in between, the one it
   * works under NOW is the one returned.
   */
  async subscriptionOf(
    manager: EntityManager,
    legalEntityId: string,
    product: ProductCode = 'erp',
    lock = false,
  ): Promise<Subscription | null> {
    for (let attempt = 0; attempt < 3; attempt++) {
      const enablement = await manager.findOne(ProductEnablement, { where: { legalEntityId, productCode: product } });
      if (!enablement) return null;
      const subscription = await manager.findOne(Subscription, {
        where: { id: enablement.subscriptionId },
        ...(lock ? { lock: { mode: 'pessimistic_write' as const } } : {}),
      });
      if (!lock) return subscription;
      const now = await manager.findOne(ProductEnablement, { where: { legalEntityId, productCode: product } });
      if (now?.subscriptionId === subscription?.id) return subscription;
    }
    // Three moves of one company inside one transaction's reads is not a race, it is a fault.
    throw new Error(`The subscription of legal entity ${legalEntityId} kept changing while it was read.`);
  }

  /** The subscription a provider's subscription bills, locked; `null` when it bills none of ours. */
  subscriptionBilledBy(manager: EntityManager, externalSubscriptionId: string): Promise<Subscription | null> {
    return manager.findOne(Subscription, { where: { externalSubscriptionId }, lock: { mode: 'pessimistic_write' } });
  }

  /** The legal entities that work under a subscription, in id order. */
  async companiesUnder(manager: EntityManager, subscriptionId: string): Promise<string[]> {
    const rows = await manager.find(ProductEnablement, { where: { subscriptionId }, order: { legalEntityId: 'ASC' } });
    return [...new Set(rows.map((row) => row.legalEntityId))];
  }

  /** Whether a provider's customer already pays for an organization other than `subscriberOrganizationId`. */
  async customerPaysForAnother(manager: EntityManager, externalCustomerId: string, subscriberOrganizationId: string): Promise<boolean> {
    const [row]: Array<{ taken: boolean }> = await manager.query(
      `SELECT EXISTS (
         SELECT 1 FROM "control_plane"."subscriptions"
          WHERE "external_customer_id" = $1 AND "subscriber_organization_id" <> $2
       ) AS "taken"`,
      [externalCustomerId, subscriberOrganizationId],
    );
    return Boolean(row?.taken);
  }

  // ── A subscription begins ──────────────────────────────────────────────────────────────────

  /**
   * A new subscription of the legal entity's organization, with the legal entity enabled under it:
   * a signup, a tenant provisioned directly. A company already enabled for the product is a fault
   * of the caller, never something to overwrite.
   */
  async subscribe(manager: EntityManager, legalEntityId: string, terms: SubscriptionTerms, change: PlanChange): Promise<Subscription> {
    if (terms.plan && terms.plan.productCode !== terms.product) {
      throw new Error(`Plan ${terms.plan.slug} is a plan of ${terms.plan.productCode}, not of ${terms.product}.`);
    }
    if (await manager.findOne(ProductEnablement, { where: { legalEntityId, productCode: terms.product } })) {
      throw new Error(`Legal entity ${legalEntityId} already works under a ${terms.product} subscription.`);
    }
    const subscription = await this.open(manager, legalEntityId, terms.product, {
      planId: terms.plan?.id ?? null,
      status: terms.status,
      periodStart: terms.periodStart ?? null,
      periodEnd: terms.periodEnd ?? null,
      externalCustomerId: terms.externalCustomerId ?? null,
      externalSubscriptionId: terms.externalSubscriptionId ?? null,
    });
    if (terms.plan) {
      subscription.plan = terms.plan;
      await this.recordPlanChange(manager, [legalEntityId], null, terms.plan, change);
    }
    return subscription;
  }

  /**
   * The subscription a legal entity's billing is recorded on, locked: the one it works under for
   * the product, or a new one of its organization with nothing in it yet — what a first checkout
   * completes, and where the provider's customer is kept until then.
   */
  async subscriptionForBilling(manager: EntityManager, legalEntityId: string, product: ProductCode = 'erp'): Promise<Subscription> {
    return (await this.subscriptionOf(manager, legalEntityId, product, true)) ?? this.open(manager, legalEntityId, product, {});
  }

  /**
   * A company created under another one works under every subscription its parent works under:
   * it is billed through its parent (`OrganizationsService.createSubsidiary`).
   */
  async enableUnder(manager: EntityManager, legalEntityId: string, parentLegalEntityId: string, change: PlanChange): Promise<void> {
    const enablements = await manager.find(ProductEnablement, {
      where: { legalEntityId: parentLegalEntityId },
      order: { productCode: 'ASC' },
    });
    for (const enablement of enablements) {
      await manager.insert(ProductEnablement, {
        legalEntityId,
        productCode: enablement.productCode,
        subscriptionId: enablement.subscriptionId,
      });
      const subscription = await manager.findOne(Subscription, { where: { id: enablement.subscriptionId }, relations: ['plan'] });
      if (subscription?.plan) await this.recordPlanChange(manager, [legalEntityId], null, subscription.plan, change);
    }
  }

  // ── A subscription changes ─────────────────────────────────────────────────────────────────

  /**
   * The one way a subscription's plan changes.
   *
   * The history of every company that works under it is written, each as the company it belongs to
   * (`organization_subscription_history` is isolated per tenant, and a webhook has no tenant).
   *
   * @returns whether the plan changed. Assigning the plan a subscription already has writes nothing,
   *   so the browser's return and the webhook can both apply the same checkout.
   */
  async changePlan(manager: EntityManager, subscription: Subscription, plan: Plan, change: PlanChange): Promise<boolean> {
    const previousPlanId = subscription.planId ?? null;
    subscription.plan = plan;
    if (previousPlanId === plan.id) return false;
    if (plan.productCode !== subscription.productCode) {
      throw new Error(`Plan ${plan.slug} is a plan of ${plan.productCode}, not of ${subscription.productCode}.`);
    }

    subscription.planId = plan.id;
    await manager.update(Subscription, { id: subscription.id }, { planId: plan.id });
    const companies = await this.companiesUnder(manager, subscription.id);
    await this.recordPlanChange(manager, companies, previousPlanId, plan, change);
    this.logger.log(
      {
        event: 'plan_changed',
        subscriptionId: subscription.id,
        previousPlanId,
        newPlanId: plan.id,
        reason: change.reason,
        companies: companies.length,
      },
      `Subscription ${subscription.id} moved to plan ${plan.slug} (${change.reason}).`,
    );
    return true;
  }

  /** The provider's word on a subscription: status, period, dunning window, its references. */
  async recordProviderState(manager: EntityManager, subscription: Subscription, state: Partial<ProviderState>): Promise<void> {
    const changes = Object.fromEntries(Object.entries(state).filter(([, value]) => value !== undefined)) as Partial<ProviderState>;
    if (!Object.keys(changes).length) return;
    Object.assign(subscription, changes);
    await manager.update(Subscription, { id: subscription.id }, changes);
  }

  // ── A company changes organization ─────────────────────────────────────────────────────────

  /**
   * The subscriptions of companies that join another organization's group
   * (`ControlPlaneService.joinGroup`). Called before they move, inside the same transaction; the
   * database checks the result at commit.
   *
   * - A subscription that serves only companies that move goes with them to the organization they
   *   join: they keep their own contract, and their own billing.
   * - One that also serves a company that stays cannot. It is still the old organization's contract,
   *   and it still pays for the companies that stay. Each company that moves works instead under
   *   the subscription its new parent works under for that product, as a company created under it
   *   would. If the new parent does not have that product, the move is refused.
   * - If the move leaves the old organization without companies, its other subscriptions go too:
   *   nothing is left to hold them, and the organization is released.
   *
   * @returns the companies whose entitlement changed, for the caller to invalidate after the commit.
   */
  async carryAcross(
    manager: EntityManager,
    movingIds: readonly string[],
    toOrganizationId: string,
    newParentId: string,
    change: PlanChange,
  ): Promise<string[]> {
    if (!movingIds.length) return [];
    const moving = [...new Set(movingIds)];
    const enablements: Array<{
      legalEntityId: string;
      legalName: string;
      productCode: ProductCode;
      subscriptionId: string;
      subscriberOrganizationId: string;
      planId: string | null;
      exclusive: boolean;
    }> = await manager.query(
      `SELECT e."legal_entity_id" AS "legalEntityId", o."legal_name" AS "legalName", e."product_code" AS "productCode",
              s."id" AS "subscriptionId", s."subscriber_organization_id" AS "subscriberOrganizationId", s."plan_id" AS "planId",
              NOT EXISTS (SELECT 1 FROM "control_plane"."product_enablements" other
                           WHERE other."subscription_id" = s."id" AND other."legal_entity_id" <> ALL($1::uuid[])) AS "exclusive"
         FROM "control_plane"."product_enablements" e
         JOIN "control_plane"."subscriptions" s ON s."id" = e."subscription_id"
         JOIN "organizations" o ON o."id" = e."legal_entity_id"
        WHERE e."legal_entity_id" = ANY($1::uuid[]) AND s."subscriber_organization_id" <> $2
        ORDER BY s."id", e."legal_entity_id"`,
      [moving, toOrganizationId],
    );
    if (!enablements.length) return [];
    // One lock order for everyone, so two moves over the same subscriptions cannot deadlock.
    await manager.query(`SELECT 1 FROM "control_plane"."subscriptions" WHERE "id" = ANY($1::uuid[]) ORDER BY "id" FOR UPDATE`, [
      [...new Set(enablements.map((row) => row.subscriptionId))],
    ]);

    const leaving = [...new Set(enablements.map((row) => row.subscriberOrganizationId))];
    const emptied = new Set<string>();
    for (const organizationId of leaving) {
      const [row]: Array<{ remains: boolean }> = await manager.query(
        `SELECT EXISTS (
           SELECT 1 FROM "organizations" o JOIN "control_plane"."tenants" t ON t."id" = o."tenant_id"
            WHERE t."subscriber_organization_id" = $1 AND o."id" <> ALL($2::uuid[])
         ) AS "remains"`,
        [organizationId, moving],
      );
      if (!row?.remains) emptied.add(organizationId);
    }

    const carried = new Set(enablements.filter((row) => row.exclusive).map((row) => row.subscriptionId));
    for (const organizationId of emptied) {
      const rest: Array<{ id: string }> = await manager.query(
        `SELECT "id" FROM "control_plane"."subscriptions" WHERE "subscriber_organization_id" = $1`,
        [organizationId],
      );
      rest.forEach((row) => carried.add(row.id));
    }

    // A provider's customer pays for one organization: one that pays for a subscription that stays
    // behind cannot also pay for one that leaves.
    if (carried.size) {
      const [shared]: Array<{ id: string }> = await manager.query(
        `SELECT s."id" FROM "control_plane"."subscriptions" s
          WHERE s."id" = ANY($1::uuid[]) AND s."external_customer_id" IS NOT NULL
            AND EXISTS (SELECT 1 FROM "control_plane"."subscriptions" other
                         WHERE other."external_customer_id" = s."external_customer_id"
                           AND other."subscriber_organization_id" = s."subscriber_organization_id"
                           AND other."id" <> ALL($1::uuid[]))
          LIMIT 1`,
        [[...carried]],
      );
      if (shared) {
        const company = enablements.find((row) => row.subscriptionId === shared.id)?.legalName ?? '';
        throw new ConflictError('organizations.subsidiary_billing_account_shared', { company });
      }
      await manager.query(`UPDATE "control_plane"."subscriptions" SET "subscriber_organization_id" = $1, "updated_at" = now() WHERE "id" = ANY($2::uuid[])`, [
        toOrganizationId,
        [...carried],
      ]);
    }

    const stale: string[] = [];
    for (const row of enablements.filter((enablement) => !carried.has(enablement.subscriptionId))) {
      const parent = await this.subscriptionOf(manager, newParentId, row.productCode);
      if (!parent) {
        throw new ConflictError('organizations.subsidiary_product_not_contracted', {
          company: row.legalName,
          product: productNameKey(row.productCode),
        });
      }
      await manager.update(
        ProductEnablement,
        { legalEntityId: row.legalEntityId, productCode: row.productCode },
        { subscriptionId: parent.id },
      );
      stale.push(row.legalEntityId);
      if (parent.planId && parent.planId !== row.planId) {
        const withPlan = await manager.findOne(Subscription, { where: { id: parent.id }, relations: ['plan'] });
        if (withPlan?.plan) await this.recordPlanChange(manager, [row.legalEntityId], row.planId, withPlan.plan, change);
      }
    }
    return [...new Set(stale)];
  }

  // ── Internals ──────────────────────────────────────────────────────────────────────────────

  /** A new subscription of the legal entity's organization, and the legal entity enabled under it. */
  private async open(
    manager: EntityManager,
    legalEntityId: string,
    product: ProductCode,
    fields: Partial<Pick<Subscription, 'planId' | 'status' | 'periodStart' | 'periodEnd' | 'externalCustomerId' | 'externalSubscriptionId'>>,
  ): Promise<Subscription> {
    const subscriberOrganizationId = await this.subscriberOf(manager, legalEntityId);
    const subscription = await manager.save(
      Subscription,
      manager.create(Subscription, {
        subscriberOrganizationId,
        productCode: product,
        planId: null,
        status: null,
        periodStart: null,
        periodEnd: null,
        gracePeriodEnd: null,
        externalCustomerId: null,
        externalSubscriptionId: null,
        ...fields,
      }),
    );
    await manager.insert(ProductEnablement, { legalEntityId, productCode: product, subscriptionId: subscription.id });
    return subscription;
  }

  private async recordPlanChange(
    manager: EntityManager,
    companies: readonly string[],
    previousPlanId: string | null,
    plan: Plan,
    change: PlanChange,
  ): Promise<void> {
    for (const organizationId of companies) {
      await actAsTenantWithin(manager, organizationId, () =>
        manager.insert(OrganizationSubscriptionHistory, {
          organizationId,
          previousPlanId,
          newPlanId: plan.id,
          reason: change.reason,
          changedBy: change.changedBy ?? null,
        }),
      );
    }
  }
}

