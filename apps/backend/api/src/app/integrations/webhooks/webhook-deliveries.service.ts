import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DataSource } from 'typeorm';
import type { WebhookDeliveryStatus } from '@virtex/shared/types';
import { cursorPage } from '../../common/public-api/cursor-page';
import { NotFoundError } from '../../i18n/localized.exception';
import { AuthenticatedUser } from '../../security/principal';
import { ExclusiveJob } from '../../shared/scheduling/exclusive-job';
import { currentTenantStore } from '../../shared/tenancy/tenant-context';
import { forEachTenant } from '../../shared/tenancy/tenant-job';
import { WebhookAttempt, WebhookDelivery } from './webhook-delivery.entity';
import { WebhookEndpoint } from './webhook-endpoint.entity';
import { messageOf } from './webhook-dispatcher.service';
import { mayRead } from './webhook-endpoints.service';
import { ListWebhookDeliveriesQuery } from './webhooks.dto';

/** How long events and their deliveries are kept: they repeat the data of customers and invoices. */
export const WEBHOOK_RETENTION_DAYS = 30;
const BATCH = 5_000;

export interface WebhookDeliveryView {
  id: string;
  eventId: string;
  type: string;
  status: WebhookDeliveryStatus;
  createdAt: Date;
  nextAttemptAt: Date | null;
  lastAttempt: WebhookAttempt | null;
}

export interface WebhookDeliveryDetail extends WebhookDeliveryView {
  attempts: WebhookAttempt[];
  /** What was sent; null for whoever may not see that kind of data. */
  message: object | null;
}

/** The log of what was sent to an endpoint, and sending any of it again. */
@Injectable()
export class WebhookDeliveriesService {
  private readonly logger = new Logger(WebhookDeliveriesService.name);

  constructor(private readonly dataSource: DataSource) {}

  async list(endpointId: string, query: ListWebhookDeliveriesQuery, organizationId: string): Promise<{ data: WebhookDeliveryView[]; nextCursor: string | null }> {
    await this.assertEndpoint(endpointId, organizationId);
    const found = this.dataSource.manager
      .createQueryBuilder(WebhookDelivery, 'delivery')
      .innerJoinAndSelect('delivery.event', 'event')
      .where('delivery.organizationId = :organizationId AND delivery.endpointId = :endpointId', { organizationId, endpointId });
    if (query.status) found.andWhere('delivery.status = :status', { status: query.status });
    const { items, nextCursor } = await cursorPage(found, query);
    return { data: items.map(viewOf), nextCursor };
  }

  async detail(endpointId: string, id: string, user: AuthenticatedUser): Promise<WebhookDeliveryDetail> {
    const delivery = await this.dataSource.manager.findOne(WebhookDelivery, {
      where: { id, endpointId, organizationId: user.organizationId },
      relations: ['event'],
    });
    if (!delivery?.event) throw new NotFoundError('integrations.webhook_delivery_not_found');
    return { ...viewOf(delivery), attempts: delivery.log, message: mayRead(user, delivery.event.type) ? messageOf(delivery.event) : null };
  }

  /** Again, whatever became of it, with the same identifier: a server that has it already can tell. */
  async resend(endpointId: string, id: string, organizationId: string): Promise<void> {
    if (!(await this.requeue(endpointId, organizationId, id))) throw new NotFoundError('integrations.webhook_delivery_not_found');
  }

  /** Everything given up on, once the server is mended. Returns how many. */
  async resendFailed(endpointId: string, organizationId: string): Promise<{ queued: number }> {
    await this.assertEndpoint(endpointId, organizationId);
    return { queued: await this.requeue(endpointId, organizationId, null) };
  }

  @Cron('23 5 * * *', { name: 'webhook-retention' })
  @ExclusiveJob()
  async nightly(only?: readonly string[]): Promise<void> {
    await forEachTenant(
      this.dataSource,
      async (organizationId) => void (await this.purge(organizationId)),
      only,
      (organizationId, error) => this.logger.error({ event: 'webhook_retention_failed', organizationId, error: (error as Error)?.message }, 'could not forget old events'),
    );
  }

  /** Forgets one company's old events, and with each its deliveries. Returns how many. */
  async purge(organizationId: string): Promise<number> {
    const manager = currentTenantStore()?.manager ?? this.dataSource.manager;
    let forgotten = 0;
    for (let last = BATCH; last === BATCH; forgotten += last) {
      const [{ n }]: Array<{ n: number }> = await manager.query(
        `WITH gone AS (
           DELETE FROM "integration_events" WHERE "id" IN (
             SELECT "id" FROM "integration_events"
              WHERE "organization_id" = $1 AND "created_at" < now() - make_interval(days => $2::int)
              ORDER BY "created_at" LIMIT $3)
           RETURNING 1)
         SELECT count(*)::int AS n FROM gone`,
        [organizationId, WEBHOOK_RETENTION_DAYS, BATCH],
      );
      last = n;
    }
    return forgotten;
  }

  /**
   * One delivery, or with `null` every failed one. One still on its way keeps its count, which is
   * also what tells an attempt under way that it is no longer the last.
   */
  private async requeue(endpointId: string, organizationId: string, id: string | null): Promise<number> {
    const [, queued]: [unknown, number] = await this.dataSource.query(
      `UPDATE "webhook_deliveries"
          SET "status" = 'PENDING', "next_attempt_at" = now(), "attempts" = CASE WHEN "status" = 'PENDING' THEN "attempts" ELSE 0 END
        WHERE "endpoint_id" = $1 AND "organization_id" = $2 AND ("id" = $3 OR ($3::uuid IS NULL AND "status" = 'FAILED'))`,
      [endpointId, organizationId, id],
    );
    return queued;
  }

  private async assertEndpoint(id: string, organizationId: string): Promise<void> {
    if (!(await this.dataSource.manager.exists(WebhookEndpoint, { where: { id, organizationId } }))) throw new NotFoundError('integrations.webhook_not_found');
  }
}

function viewOf(delivery: WebhookDelivery): WebhookDeliveryView {
  return {
    id: delivery.id,
    eventId: delivery.eventId,
    type: delivery.event?.type ?? '',
    status: delivery.status,
    createdAt: delivery.createdAt,
    nextAttemptAt: delivery.nextAttemptAt,
    lastAttempt: delivery.log.at(-1) ?? null,
  };
}
