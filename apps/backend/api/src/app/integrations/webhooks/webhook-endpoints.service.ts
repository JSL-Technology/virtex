import { Injectable } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { DataSource, EntityManager } from 'typeorm';
import { hasPermission } from '@virtex/shared/util-auth';
import { WebhookDisabledReason, WebhookEndpointStatus, ActivityAction, type Permission } from '@virtex/shared/types';
import { checkPublicHttpsEndpoint } from '../../common/net/outbound-address';
import { ChangeAuditPort } from '../../contracts/audit/access-audit.contract';
import { DescribesIntegrationEvent, INTEGRATION_EVENTS, IntegrationEventType, WEBHOOK_TEST_EVENT } from '../../contracts/integration-events/integration-events.contract';
import { BadRequestError, ConflictError, NotFoundError } from '../../i18n/localized.exception';
import { AuthenticatedUser } from '../../security/principal';
import { assertMayGrant } from '../granting';
import { namesOf } from '../people';
import { IntegrationEvent } from './integration-event.entity';
import { WebhookDelivery } from './webhook-delivery.entity';
import { WebhookEndpoint } from './webhook-endpoint.entity';
import { SaveWebhookEndpointDto } from './webhooks.dto';
import { mintWebhookSecret } from './webhook-signature';

/** Every event is written once per endpoint that listens, so their number is part of what an invoice costs. */
export const MAX_WEBHOOK_ENDPOINTS = 10;
const HOUR_MS = 3_600_000;

@DescribesIntegrationEvent(WEBHOOK_TEST_EVENT, 'Someone pressed «Send a test» in Virtex. Answer it like any other and do nothing with it.')
export class WebhookTestData {
  @ApiProperty({ format: 'uuid', description: 'The endpoint being tried.' })
  endpointId: string;
}

export interface WebhookEndpointView {
  id: string;
  name: string;
  url: string;
  events: IntegrationEventType[];
  status: WebhookEndpointStatus;
  disabledReason: WebhookDisabledReason | null;
  disabledAt: Date | null;
  /** The first message it did not take since the last one it did. */
  failingSince: Date | null;
  lastSuccessAt: Date | null;
  secretHint: string;
  /** Until when messages also carry the signature of the secret it replaced. */
  previousSecretExpiresAt: Date | null;
  createdAt: Date;
  createdBy: string | null;
  /** Messages on their way, and those given up on. */
  pending: number;
  failed: number;
}

/** An endpoint whose secret was just issued. `secret` is in this answer and nowhere else. */
export interface IssuedWebhookSecret {
  endpoint: WebhookEndpointView;
  secret: string;
}

@Injectable()
export class WebhookEndpointsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly audit: ChangeAuditPort,
  ) {}

  async list(organizationId: string): Promise<WebhookEndpointView[]> {
    const manager = this.dataSource.manager;
    return this.viewsOf(manager, await manager.find(WebhookEndpoint, { where: { organizationId }, order: { createdAt: 'DESC' } }));
  }

  async create(dto: SaveWebhookEndpointDto, actor: AuthenticatedUser, ipAddress?: string): Promise<IssuedWebhookSecret> {
    await this.assertMaySend(dto, actor);
    const { organizationId } = actor;
    return this.dataSource.transaction(async (manager) => {
      // The company's row, so that two requests at the limit do not both count themselves under it.
      await manager.query(`SELECT 1 FROM "organizations" WHERE "id" = $1 FOR UPDATE`, [organizationId]);
      if ((await manager.count(WebhookEndpoint, { where: { organizationId } })) >= MAX_WEBHOOK_ENDPOINTS) {
        throw new ConflictError('integrations.too_many_webhooks', { max: MAX_WEBHOOK_ENDPOINTS });
      }
      const secret = mintWebhookSecret();
      const saved = await manager.save(
        manager.create(WebhookEndpoint, { ...pick(dto), organizationId, secret, secretHint: secret.slice(-4), createdByUserId: actor.id }),
      );
      await this.record(manager, actor, ipAddress, saved, 'CREATE', null);
      return { endpoint: await this.viewOf(manager, saved), secret };
    });
  }

  async update(id: string, dto: SaveWebhookEndpointDto, actor: AuthenticatedUser, ipAddress?: string): Promise<WebhookEndpointView> {
    await this.assertMaySend(dto, actor);
    return this.change(id, actor, ipAddress, (endpoint) => void Object.assign(endpoint, pick(dto)));
  }

  /** A new secret. Until the hours asked are over, messages carry the signature of both. */
  async rotateSecret(id: string, overlapHours: number, actor: AuthenticatedUser, ipAddress?: string): Promise<IssuedWebhookSecret> {
    const secret = mintWebhookSecret();
    const endpoint = await this.change(id, actor, ipAddress, async (current, manager) => {
      assertMayGrant(actor, permissionsFor(current.events));
      const { secret: replaced } = await manager.findOneOrFail(WebhookEndpoint, { where: { id }, select: ['id', 'secret'] });
      const visible = { secretHint: secret.slice(-4), previousSecretExpiresAt: overlapHours ? new Date(Date.now() + overlapHours * HOUR_MS) : null };
      // Written by name: saving the entity compares it with what was read, and a secret never is, so
      // one that is taken away looks unchanged and stays.
      await manager.update(WebhookEndpoint, { id, organizationId: actor.organizationId }, { ...visible, secret, previousSecret: overlapHours ? replaced : null });
      Object.assign(current, visible);
    });
    return { endpoint, secret };
  }

  pause(id: string, actor: AuthenticatedUser, ipAddress?: string): Promise<WebhookEndpointView> {
    return this.change(id, actor, ipAddress, (endpoint) => {
      if (endpoint.status !== WebhookEndpointStatus.ACTIVE) throw new BadRequestError('integrations.webhook_not_active');
      endpoint.status = WebhookEndpointStatus.PAUSED;
    });
  }

  /** Back to work, whoever stopped it: what waited goes out now. */
  resume(id: string, actor: AuthenticatedUser, ipAddress?: string): Promise<WebhookEndpointView> {
    return this.change(id, actor, ipAddress, async (endpoint, manager) => {
      if (endpoint.status === WebhookEndpointStatus.ACTIVE) throw new BadRequestError('integrations.webhook_already_active');
      Object.assign(endpoint, { status: WebhookEndpointStatus.ACTIVE, disabledAt: null, disabledReason: null, failingSince: null, failureNotifiedAt: null });
      await manager.query(
        `UPDATE "webhook_deliveries" SET "next_attempt_at" = now()
          WHERE "endpoint_id" = $1 AND "organization_id" = $2 AND "status" = 'PENDING' AND "next_attempt_at" > now()`,
        [id, endpoint.organizationId],
      );
    });
  }

  async remove(id: string, actor: AuthenticatedUser, ipAddress?: string): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const endpoint = await this.lock(manager, id, actor.organizationId);
      await this.record(manager, actor, ipAddress, endpoint, 'DELETE', summaryOf(endpoint));
      await manager.delete(WebhookEndpoint, { id, organizationId: actor.organizationId });
    });
  }

  /** A message that means nothing, to see that it arrives. Its delivery is in the log like any other. */
  async sendTest(id: string, organizationId: string): Promise<{ deliveryId: string }> {
    return this.dataSource.transaction(async (manager) => {
      const endpoint = await this.lock(manager, id, organizationId);
      if (endpoint.status !== WebhookEndpointStatus.ACTIVE) throw new BadRequestError('integrations.webhook_not_active');
      const data: WebhookTestData = { endpointId: id };
      const event = await manager.save(manager.create(IntegrationEvent, { organizationId, type: WEBHOOK_TEST_EVENT, data: { ...data } }));
      const delivery = await manager.save(manager.create(WebhookDelivery, { organizationId, endpointId: id, eventId: event.id }));
      return { deliveryId: delivery.id };
    });
  }

  /** The address is asked for its name server's answer, which may take its time: before any lock. */
  private async assertMaySend(dto: SaveWebhookEndpointDto, actor: AuthenticatedUser): Promise<void> {
    assertMayGrant(actor, permissionsFor(dto.events));
    const reason = await checkPublicHttpsEndpoint(dto.url);
    if (reason) throw new BadRequestError(`integrations.webhook_url.${reason}`);
  }

  private async change(
    id: string,
    actor: AuthenticatedUser,
    ipAddress: string | undefined,
    apply: (endpoint: WebhookEndpoint, manager: EntityManager) => void | Promise<void>,
  ): Promise<WebhookEndpointView> {
    return this.dataSource.transaction(async (manager) => {
      const endpoint = await this.lock(manager, id, actor.organizationId);
      const before = summaryOf(endpoint);
      await apply(endpoint, manager);
      const saved = await manager.save(endpoint);
      await this.record(manager, actor, ipAddress, saved, 'UPDATE', before);
      return this.viewOf(manager, saved);
    });
  }

  private async lock(manager: EntityManager, id: string, organizationId: string): Promise<WebhookEndpoint> {
    const endpoint = await manager.findOne(WebhookEndpoint, { where: { id, organizationId }, lock: { mode: 'pessimistic_write' } });
    if (!endpoint) throw new NotFoundError('integrations.webhook_not_found');
    return endpoint;
  }

  private record(
    manager: EntityManager,
    actor: AuthenticatedUser,
    ipAddress: string | undefined,
    endpoint: WebhookEndpoint,
    action: ActivityAction,
    before: object | null,
  ): Promise<void> {
    return this.audit.recordChangesWithin(manager, [
      { userId: actor.id, organizationId: endpoint.organizationId, entity: 'webhook_endpoints', entityId: endpoint.id, action, before, after: summaryOf(endpoint), ipAddress },
    ]);
  }

  private async viewOf(manager: EntityManager, endpoint: WebhookEndpoint): Promise<WebhookEndpointView> {
    return (await this.viewsOf(manager, [endpoint]))[0];
  }

  private async viewsOf(manager: EntityManager, endpoints: WebhookEndpoint[]): Promise<WebhookEndpointView[]> {
    if (!endpoints.length) return [];
    const names = await namesOf(manager, endpoints.map((endpoint) => endpoint.createdByUserId));
    const counts: Array<{ id: string; pending: number; failed: number }> = await manager.query(
      `SELECT "endpoint_id" AS id, count(*) FILTER (WHERE "status" = 'PENDING')::int AS pending, count(*) FILTER (WHERE "status" = 'FAILED')::int AS failed
         FROM "webhook_deliveries" WHERE "organization_id" = $1 AND "endpoint_id" = ANY($2::uuid[]) AND "status" <> 'DELIVERED'
        GROUP BY "endpoint_id"`,
      [endpoints[0].organizationId, endpoints.map((endpoint) => endpoint.id)],
    );
    const waiting = new Map(counts.map(({ id, ...rest }) => [id, rest]));
    return endpoints.map((endpoint) => ({
      id: endpoint.id,
      name: endpoint.name,
      url: endpoint.url,
      events: endpoint.events,
      status: endpoint.status,
      disabledReason: endpoint.disabledReason ?? null,
      disabledAt: endpoint.disabledAt ?? null,
      failingSince: endpoint.failingSince ?? null,
      lastSuccessAt: endpoint.lastSuccessAt ?? null,
      secretHint: endpoint.secretHint,
      previousSecretExpiresAt: endpoint.previousSecretExpiresAt && endpoint.previousSecretExpiresAt > new Date() ? endpoint.previousSecretExpiresAt : null,
      createdAt: endpoint.createdAt,
      createdBy: names.get(endpoint.createdByUserId) ?? null,
      ...(waiting.get(endpoint.id) ?? { pending: 0, failed: 0 }),
    }));
  }
}

/** Whether this person may see what an event says. A test says nothing. */
export function mayRead(actor: AuthenticatedUser, type: string): boolean {
  return hasPermission(actor.permissions, permissionsFor([type]));
}

function permissionsFor(events: readonly string[]): Permission[] {
  return [...new Set(events.map((type) => INTEGRATION_EVENTS[type as IntegrationEventType]).filter(Boolean))];
}

function pick({ name, url, events }: SaveWebhookEndpointDto): Pick<WebhookEndpoint, 'name' | 'url' | 'events'> {
  return { name, url, events: [...events].sort() };
}

/** What the audit trail keeps of an endpoint: never a secret. */
function summaryOf(endpoint: WebhookEndpoint): object {
  return {
    name: endpoint.name,
    url: endpoint.url,
    events: endpoint.events,
    status: endpoint.status,
    secretHint: endpoint.secretHint,
    previousSecretExpiresAt: endpoint.previousSecretExpiresAt?.toISOString() ?? null,
  };
}
