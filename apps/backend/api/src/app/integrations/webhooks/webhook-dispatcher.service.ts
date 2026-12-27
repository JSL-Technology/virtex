import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { announce, type DomainEvent } from '../../common/events/domain-event';
import { Cron } from '@nestjs/schedule';
import { DataSource, EntityManager } from 'typeorm';
import { WebhookDeliveryStatus, WebhookDisabledReason, WebhookEndpointStatus } from '@virtex/shared/types';
import { OutboundAnswer, OutboundRequestError } from '../../common/net/public-request';
import { WEBHOOK_DISABLED, WEBHOOK_FAILING, WebhookTroubleEvent } from '../../contracts/business-events/integration-health.events';
import { INTEGRATION_EVENTS_VERSION } from '../../contracts/integration-events/integration-events.contract';
import { processIsEnding } from '../../shared/process/ending';
import { ExclusiveJob } from '../../shared/scheduling/exclusive-job';
import { availabilityOf, readPlacements } from '../../shared/tenancy/placement';
import { currentTenantStore } from '../../shared/tenancy/tenant-context';
import { runAsTenantJob } from '../../shared/tenancy/tenant-job';
import { IntegrationEvent } from './integration-event.entity';
import { WebhookAttempt, WebhookDelivery } from './webhook-delivery.entity';
import { WebhookEndpoint } from './webhook-endpoint.entity';
import { nextDelay, retryAfterMs } from './webhook-schedule';
import { signedHeaders } from './webhook-signature';
import { WebhookTransport } from './webhook-transport';

const BATCH = 40;
/** Of one endpoint at a time: one with thousands waiting must not keep the others waiting. */
const PER_ENDPOINT = 5;
const LANES = 10;
/** One run goes on while there is work, up to this; the next one takes over from there. */
const RUN_MS = 50_000;
/** Longer than an attempt can last. Whoever takes a delivery and dies leaves it free after this. */
const LEASE_SECONDS = 60;
/** How long an endpoint fails before the people in charge are told. */
const NOTIFY_AFTER_MS = 24 * 3_600_000;
const MAX_LOG = 30;

interface Due {
  organizationId: string;
  deliveryId: string;
}
interface Taken {
  delivery: WebhookDelivery;
  endpoint: WebhookEndpoint;
  event: IntegrationEvent;
}
interface Outcome {
  attempt: WebhookAttempt;
  retryAfterMs: number;
}

/**
 * Sends what `publishIntegrationEvent` wrote down (ADR-0009): every few seconds, the deliveries
 * that are due, several at once, each until the endpoint takes it or for some 72 hours.
 *
 * At least once, never exactly once: a server that takes a message and dies before answering gets
 * it again, with the same `webhook-id`. Nothing of the database is held while a server answers.
 */
@Injectable()
export class WebhookDispatcher {
  private readonly logger = new Logger(WebhookDispatcher.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly transport: WebhookTransport,
    private readonly events: EventEmitter2,
  ) {}

  @Cron('*/5 * * * * *', { name: 'webhook-dispatch' })
  @ExclusiveJob()
  async handleCron(): Promise<void> {
    await this.run();
  }

  /** Sends what is due, until nothing is or the run's time is over. `only`, for a test: that company's alone. */
  async run(only?: string): Promise<number> {
    const until = Date.now() + RUN_MS;
    // A company the control plane does not let us serve: suspended, or frozen while it moves.
    const held = new Set<string>();
    // Seen and still due: something failed before it could be taken. Not again in this run.
    const tried = new Set<string>();
    while (Date.now() < until && !processIsEnding() && this.dataSource.isInitialized) {
      const due = (await this.due([...held])).filter(({ organizationId }) => !only || organizationId === only);
      const newlyHeld = await this.unservable(due.map(({ organizationId }) => organizationId));
      newlyHeld.forEach((organizationId) => held.add(organizationId));
      const work = due.filter(({ organizationId, deliveryId }) => !held.has(organizationId) && !tried.has(deliveryId));
      if (!work.length && !newlyHeld.length) break;
      await inLanes(work, async ({ organizationId, deliveryId }) => {
        tried.add(deliveryId);
        try {
          await this.deliver(organizationId, deliveryId);
        } catch (error) {
          this.logger.error({ event: 'webhook_delivery_error', organizationId, deliveryId }, (error as Error)?.stack);
        }
      });
    }
    return tried.size;
  }

  private async due(except: string[]): Promise<Due[]> {
    return this.dataSource.query(
      `SELECT "organization_id" AS "organizationId", "delivery_id" AS "deliveryId" FROM "virtex_due_webhook_deliveries"($1, $2, $3::uuid[])`,
      [BATCH, PER_ENDPOINT, except],
    );
  }

  private async unservable(organizationIds: string[]): Promise<string[]> {
    const placements = new Map((await readPlacements(this.dataSource, organizationIds)).map((placement) => [placement.legalEntityId, placement]));
    return [...new Set(organizationIds)].filter((id) => {
      const placement = placements.get(id);
      return !placement || !availabilityOf(placement, placement.cellCode).available;
    });
  }

  private async deliver(organizationId: string, deliveryId: string): Promise<void> {
    const taken = await this.asCompany(organizationId, (manager) => this.take(manager, organizationId, deliveryId));
    if (!taken) return;
    const outcome = await this.send(taken);
    const trouble = await this.asCompany(organizationId, (manager) => manager.transaction((within) => this.record(within, taken, outcome)));
    if (trouble) announce(this.events, trouble.event, trouble.about);
  }

  /** On one connection from beginning to end: as many lanes as the pool has, each waiting for a second, wait for ever. */
  private asCompany<T>(organizationId: string, work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return runAsTenantJob(this.dataSource, organizationId, () => work((currentTenantStore() as { manager: EntityManager }).manager));
  }

  /** Takes the delivery for as long as an attempt lasts, unless someone else did or it is no longer wanted. */
  private async take(manager: EntityManager, organizationId: string, deliveryId: string): Promise<Taken | null> {
    const [rows]: [Array<{ attempts: number }>, number] = await manager.query(
      `UPDATE "webhook_deliveries" d
          SET "attempts" = d."attempts" + 1, "next_attempt_at" = now() + make_interval(secs => $3)
         FROM "webhook_endpoints" e
        WHERE d."id" = $1 AND d."organization_id" = $2 AND d."status" = 'PENDING' AND d."next_attempt_at" <= now()
          AND e."id" = d."endpoint_id" AND e."status" = 'ACTIVE'
        RETURNING d."attempts"`,
      [deliveryId, organizationId, LEASE_SECONDS],
    );
    if (!rows.length) return null;
    const delivery = await manager.findOneOrFail(WebhookDelivery, { where: { id: deliveryId, organizationId } });
    const endpoint = await manager.findOneOrFail(WebhookEndpoint, {
      where: { id: delivery.endpointId, organizationId },
      select: ['id', 'organizationId', 'name', 'url', 'secret', 'previousSecret', 'previousSecretExpiresAt'],
    });
    const event = await manager.findOneOrFail(IntegrationEvent, { where: { id: delivery.eventId, organizationId } });
    return { delivery, endpoint, event };
  }

  private async send({ endpoint, event }: Taken): Promise<Outcome> {
    const at = new Date();
    const body = JSON.stringify(messageOf(event));
    const secrets = [endpoint.secret];
    if (endpoint.previousSecret && endpoint.previousSecretExpiresAt && endpoint.previousSecretExpiresAt > at) secrets.push(endpoint.previousSecret);

    let answer: OutboundAnswer | null = null;
    let failure: WebhookAttempt['failure'] = null;
    try {
      answer = await this.transport.post(
        endpoint.url,
        { 'content-type': 'application/json', 'user-agent': 'Virtex-Webhooks/1', ...signedHeaders({ id: event.id, body, at }, secrets) },
        body,
      );
    } catch (error) {
      if (!(error instanceof OutboundRequestError)) throw error;
      failure = error.failure;
    }
    return {
      attempt: {
        at: at.toISOString(),
        durationMs: Date.now() - at.getTime(),
        httpStatus: answer?.status ?? null,
        failure,
        // PostgreSQL keeps every character in a JSON document but this one.
        response: answer?.body.replaceAll('\u0000', '') || null,
      },
      retryAfterMs: retryAfterMs(answer?.headers['retry-after']),
    };
  }

  /** Writes down how it went and what comes next. Returns what a person has to be told, if anything. */
  private async record(
    manager: EntityManager,
    { delivery, endpoint: { id: endpointId, organizationId } }: Taken,
    { attempt, retryAfterMs: asked }: Outcome,
  ): Promise<{ event: DomainEvent<WebhookTroubleEvent>; about: WebhookTroubleEvent } | null> {
    const endpoint = await manager.findOne(WebhookEndpoint, { where: { id: endpointId, organizationId }, lock: { mode: 'pessimistic_write' } });
    if (!endpoint) return null; // Deleted meanwhile, and its deliveries with it.

    const taken = attempt.httpStatus !== null && attempt.httpStatus >= 200 && attempt.httpStatus < 300;
    const delay = taken || attempt.httpStatus === 410 ? null : nextDelay(delivery.attempts, asked);
    const status = taken ? WebhookDeliveryStatus.DELIVERED : delay === null ? WebhookDeliveryStatus.FAILED : WebhookDeliveryStatus.PENDING;
    const [, recorded]: [unknown, number] = await manager.query(
      `UPDATE "webhook_deliveries"
          SET "status" = $4, "next_attempt_at" = now() + make_interval(secs => $5::float8), "log" = $6::jsonb
        WHERE "id" = $1 AND "organization_id" = $2 AND "attempts" = $3 AND "status" = 'PENDING'`,
      [delivery.id, organizationId, delivery.attempts, status, delay === null ? null : delay / 1000, JSON.stringify([...delivery.log, attempt].slice(-MAX_LOG))],
    );
    // Taken again meanwhile, because this attempt outlived its lease: the other one says how it went.
    if (!recorded) return null;

    const now = new Date();
    if (taken) {
      // Not on every delivery: that row is one for all of them, and the minute is enough.
      if (endpoint.failingSince || !endpoint.lastSuccessAt || now.getTime() - endpoint.lastSuccessAt.getTime() > 60_000) {
        await manager.update(WebhookEndpoint, { id: endpointId, organizationId }, { failingSince: null, failureNotifiedAt: null, lastSuccessAt: now });
      }
      return null;
    }

    const failingSince = endpoint.failingSince ?? now;
    const about: WebhookTroubleEvent = { organizationId, endpointId, name: endpoint.name, since: failingSince.toISOString() };
    const disabledReason = attempt.httpStatus === 410 ? WebhookDisabledReason.GONE
      // One message the server cannot take does not stop the rest, if others got through since.
      : status === WebhookDeliveryStatus.FAILED && !(endpoint.lastSuccessAt && endpoint.lastSuccessAt > delivery.createdAt) ? WebhookDisabledReason.UNREACHABLE
      : null;
    if (disabledReason && endpoint.status !== WebhookEndpointStatus.DISABLED) {
      await manager.update(WebhookEndpoint, { id: endpointId, organizationId }, { failingSince, status: WebhookEndpointStatus.DISABLED, disabledAt: now, disabledReason });
      this.logger.warn({ event: 'webhook_endpoint_disabled', organizationId, endpointId, disabledReason }, 'webhook endpoint disabled');
      return { event: WEBHOOK_DISABLED, about };
    }
    const tell = !endpoint.failureNotifiedAt && now.getTime() - failingSince.getTime() >= NOTIFY_AFTER_MS;
    if (tell || !endpoint.failingSince) {
      await manager.update(WebhookEndpoint, { id: endpointId, organizationId }, { failingSince, ...(tell ? { failureNotifiedAt: now } : {}) });
    }
    return tell ? { event: WEBHOOK_FAILING, about } : null;
  }
}

/** What the endpoint receives. The same on every attempt: only the headers change. */
export function messageOf(event: IntegrationEvent): object {
  return {
    id: event.id,
    type: event.type,
    apiVersion: INTEGRATION_EVENTS_VERSION,
    timestamp: event.createdAt.toISOString(),
    organizationId: event.organizationId,
    data: event.data,
  };
}

async function inLanes<T>(items: readonly T[], work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const lane = async () => {
    while (next < items.length) await work(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(LANES, items.length) }, lane));
}
