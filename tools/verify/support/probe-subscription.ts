/**
 * A probe company's subscription, recorded the way the product records one granted without a
 * payment (a platform grant): a subscription of the company's organization in the control plane,
 * with the company enabled under it. The company's columns of `organizations` are derived from it
 * and refuse a direct write (M4), so a probe that set `subscriptionStatus` on the company created
 * one with no subscription at all.
 */
import type { INestApplicationContext } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { Plan } from '../../../apps/backend/api/src/app/saas/entities/plan.entity';
import { PlanChangeReason } from '../../../apps/backend/api/src/app/saas/plan-change';
import { SubscriptionsService } from '../../../apps/backend/api/src/app/control-plane/subscriptions/subscriptions.service';

export async function grantProbeSubscription(
  app: INestApplicationContext,
  organizationId: string,
  planId: string | null | undefined,
  periodDays = 30,
): Promise<void> {
  const ds = app.get(DataSource);
  const subscriptions = app.get(SubscriptionsService, { strict: false });
  const plan = planId ? await ds.getRepository(Plan).findOne({ where: { id: planId } }) : null;
  const periodStart = new Date();
  const periodEnd = new Date(periodStart.getTime() + periodDays * 86_400_000);
  await ds.transaction((manager) =>
    subscriptions.subscribe(
      manager,
      organizationId,
      { product: 'erp', plan, status: 'active', periodStart, periodEnd },
      { reason: PlanChangeReason.PLATFORM_GRANT },
    ),
  );
}
