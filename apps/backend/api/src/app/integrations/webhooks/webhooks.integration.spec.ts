import { randomUUID } from 'node:crypto';
import { AuditTrailService } from '../../audit/audit.service';
import { ChangeAuditAdapter } from '../../audit/access-audit.adapter';
import { AuditLog } from '../../audit/entities/audit-log.entity';
import {
  AppRoleHarness,
  createTestOrganization,
  deleteTestOrganizations,
  describeWithDb,
  openAppRoleHarness,
} from '../../common/database/testing/integration-db';
import * as outbound from '../../common/net/outbound-address';
import { OutboundAnswer, OutboundRequestError } from '../../common/net/public-request';
import { WEBHOOK_DISABLED, WEBHOOK_FAILING } from '../../contracts/business-events/integration-health.events';
import { AuthenticatedUser } from '../../security/principal';
import { publishIntegrationEvent } from '../../shared/integration-events/publish-integration-event';
import { WebhookDeliveriesService } from './webhook-deliveries.service';
import { WebhookDispatcher } from './webhook-dispatcher.service';
import { MAX_WEBHOOK_ENDPOINTS, WebhookEndpointsService } from './webhook-endpoints.service';
import { MAX_ATTEMPTS } from './webhook-schedule';
import { signedHeaders } from './webhook-signature';
import { WebhookTransport } from './webhook-transport';

type Sent = { url: string; headers: Record<string, string>; body: string };

/** Webhooks against the real schema (audit 2026-12-18, R-16; ADR-0009): written with the change, sent until taken. */
describeWithDb('Webhooks', () => {
  let db: AppRoleHarness;
  let endpoints: WebhookEndpointsService;
  let deliveries: WebhookDeliveriesService;
  let dispatcher: WebhookDispatcher;
  let organizationId: string;
  let otherOrganizationId: string;
  let actor: AuthenticatedUser;
  let sent: Sent[];
  let answer: (sent: Sent) => Partial<OutboundAnswer> | Promise<Partial<OutboundAnswer>>;
  const told: Array<[string, { name: string }]> = [];

  const dto = (over: object = {}) => ({ name: 'Tienda en línea', url: 'https://tienda.example/avisos', events: ['customer.created' as const, 'invoice.issued' as const], ...over });
  const publish = (data: object = { id: 'c1' }, type: 'customer.created' | 'customer.updated' = 'customer.created', organization = organizationId) =>
    db.uow.within(organization, () => db.uow.transaction((manager) => publishIntegrationEvent(manager, organization, type, () => data)));
  const send = () => dispatcher.run(organizationId);
  /** Time goes by: what waits for its next attempt is due. */
  const later = () => db.admin.query(`UPDATE webhook_deliveries SET next_attempt_at = now() WHERE organization_id = $1 AND status = 'PENDING'`, [organizationId]);
  const only = async (endpointId: string) => (await deliveries.list(endpointId, {}, organizationId)).data;
  const theOne = async (endpointId: string) => {
    const [delivery] = await only(endpointId);
    return deliveries.detail(endpointId, delivery.id, actor);
  };
  const viewed = async (id: string) => (await endpoints.list(organizationId)).find((endpoint) => endpoint.id === id);

  beforeAll(async () => {
    db = await openAppRoleHarness();
    organizationId = await createTestOrganization(db.admin, 'Webhooks');
    otherOrganizationId = await createTestOrganization(db.admin, 'Webhooks ajenos');
    endpoints = new WebhookEndpointsService(db.uow, new ChangeAuditAdapter(new AuditTrailService(db.uow.getRepository(AuditLog))));
    deliveries = new WebhookDeliveriesService(db.uow);
    const transport = {
      post: async (url: string, headers: Record<string, string>, body: string) => {
        const message = { url, headers, body };
        sent.push(message);
        return { status: 200, headers: {}, body: '', ...(await answer(message)) };
      },
    } as WebhookTransport;
    dispatcher = new WebhookDispatcher(db.uow, transport, { emit: (name: string, event: { name: string }) => told.push([name, event]) } as never);
  });

  afterAll(async () => {
    await deleteTestOrganizations(db.admin, organizationId, otherOrganizationId);
    await db?.close();
  });

  beforeEach(async () => {
    jest.spyOn(outbound, 'checkPublicHttpsEndpoint').mockResolvedValue(null);
    for (const table of ['webhook_endpoints', 'integration_events']) {
      await db.admin.query(`DELETE FROM ${table} WHERE organization_id = ANY($1::uuid[])`, [[organizationId, otherOrganizationId]]);
    }
    sent = [];
    told.length = 0;
    answer = () => ({ status: 204 });
    actor = { id: randomUUID(), organizationId, permissions: ['*'] } as unknown as AuthenticatedUser;
  });
  afterEach(() => jest.restoreAllMocks());

  describe('an event', () => {
    it('reaches each endpoint that asked for it, signed, and no other', () =>
      db.asTenant(organizationId, async () => {
        const { endpoint, secret } = await endpoints.create(dto(), actor);
        const deaf = await endpoints.create(dto({ name: 'ERP', url: 'https://erp.example/', events: ['customer_payment.received'] }), actor);
        await publish({ id: 'c1', name: 'Peña' });
        await send();

        expect(sent).toHaveLength(1);
        const [{ url, headers, body }] = sent;
        const message = JSON.parse(body);
        expect(url).toBe('https://tienda.example/avisos');
        expect(message).toEqual({ id: expect.any(String), type: 'customer.created', apiVersion: 'v1', timestamp: expect.stringMatching(/Z$/), organizationId, data: { id: 'c1', name: 'Peña' } });
        const at = new Date(Number(headers['webhook-timestamp']) * 1000);
        expect(headers).toMatchObject({ 'content-type': 'application/json', ...signedHeaders({ id: message.id, body, at }, [secret]) });
        expect(await theOne(endpoint.id)).toMatchObject({ status: 'DELIVERED', nextAttemptAt: null, attempts: [{ httpStatus: 204, failure: null }], message });
        expect(await only(deaf.endpoint.id)).toEqual([]);
        expect(await viewed(endpoint.id)).toMatchObject({ pending: 0, failed: 0, lastSuccessAt: expect.any(Date), failingSince: null });
      }));

    it('is lost with the change it tells of, and kept with it', () =>
      db.asTenant(organizationId, async () => {
        const { endpoint } = await endpoints.create(dto(), actor);
        await expect(
          db.uow.transaction(async (manager) => {
            await publishIntegrationEvent(manager, organizationId, 'customer.created', () => ({ id: 'c1' }));
            throw new Error('deshecho');
          }),
        ).rejects.toThrow('deshecho');
        expect(await only(endpoint.id)).toEqual([]);
        await publish();
        // Nobody has sent it yet, and a process that dies here has lost nothing.
        expect(await only(endpoint.id)).toMatchObject([{ status: 'PENDING' }]);
      }));

    it('costs nothing to a company nobody listens to', () =>
      db.asTenant(organizationId, async () => {
        await endpoints.create(dto({ events: ['invoice.issued'] }), actor);
        const data = jest.fn(() => ({}));
        await db.uow.transaction((manager) => publishIntegrationEvent(manager, organizationId, 'customer.created', data));
        expect(data).not.toHaveBeenCalled();
        await publish({ id: 'x' }, 'customer.created', otherOrganizationId);
        expect(await db.admin.query(`SELECT 1 FROM integration_events WHERE organization_id = ANY($1::uuid[])`, [[organizationId, otherOrganizationId]])).toEqual([]);
      }));
  });

  describe('a server that does not take it', () => {
    it.each([
      ['refuses it', () => ({ status: 500, body: 'no hay disco\u0000' }), { httpStatus: 500, failure: null, response: 'no hay disco' }],
      ['redirects it', () => ({ status: 301 }), { httpStatus: 301, failure: null, response: null }],
      ['does not answer', () => { throw new OutboundRequestError('timeout'); }, { httpStatus: null, failure: 'timeout', response: null }],
    ])('gets it again when it %s, later each time and always the same', (_what, reply, attempt) =>
      db.asTenant(organizationId, async () => {
        const { endpoint } = await endpoints.create(dto(), actor);
        await publish();
        answer = reply;
        await send();
        const failed = await theOne(endpoint.id);
        expect(failed).toMatchObject({ status: 'PENDING', attempts: [attempt] });
        const wait = (failed.nextAttemptAt as Date).getTime() - Date.now();
        expect(wait).toBeGreaterThan(45_000);
        expect(wait).toBeLessThan(70_000);
        expect(await viewed(endpoint.id)).toMatchObject({ status: 'ACTIVE', pending: 1, failingSince: expect.any(Date) });

        // Not before its time.
        await send();
        expect(sent).toHaveLength(1);

        await later();
        answer = () => ({ status: 200 });
        await send();
        expect(sent).toHaveLength(2);
        expect(sent[1].headers['webhook-id']).toBe(sent[0].headers['webhook-id']);
        expect(sent[1].body).toBe(sent[0].body);
        expect((await theOne(endpoint.id)).attempts).toHaveLength(2);
        expect(await viewed(endpoint.id)).toMatchObject({ pending: 0, failingSince: null });
      }));

    it('is given up on after the last attempt, stopped, and the company told', () =>
      db.asTenant(organizationId, async () => {
        const { endpoint } = await endpoints.create(dto(), actor);
        await publish();
        answer = () => ({ status: 503 });
        for (let attempt = 0; attempt < MAX_ATTEMPTS + 2; attempt++) {
          await later();
          await send();
        }
        expect(sent).toHaveLength(MAX_ATTEMPTS);
        expect(await theOne(endpoint.id)).toMatchObject({ status: 'FAILED', nextAttemptAt: null });
        expect(await viewed(endpoint.id)).toMatchObject({ status: 'DISABLED', disabledReason: 'UNREACHABLE', failed: 1 });
        expect(told).toEqual([[WEBHOOK_DISABLED, expect.objectContaining({ organizationId, endpointId: endpoint.id, name: 'Tienda en línea' })]]);

        // It goes on collecting, and everything goes out once somebody mends it.
        await publish({ id: 'c2' });
        await later();
        await send();
        expect(sent).toHaveLength(MAX_ATTEMPTS);
        answer = () => ({ status: 200 });
        await endpoints.resume(endpoint.id, actor);
        expect(await deliveries.resendFailed(endpoint.id, organizationId)).toEqual({ queued: 1 });
        await send();
        expect(sent.slice(MAX_ATTEMPTS).map(({ body }) => JSON.parse(body).data.id).sort()).toEqual(['c1', 'c2']);
        expect(await viewed(endpoint.id)).toMatchObject({ status: 'ACTIVE', disabledReason: null, pending: 0, failed: 0 });
      }));

    it('is not stopped for one message it cannot take while the others get through', () =>
      db.asTenant(organizationId, async () => {
        const { endpoint } = await endpoints.create(dto(), actor);
        await publish({ id: 'malo' });
        answer = ({ body }) => ({ status: body.includes('malo') ? 422 : 200 });
        for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
          if (attempt === 3) await publish({ id: 'bueno' });
          await later();
          await send();
        }
        expect(await viewed(endpoint.id)).toMatchObject({ status: 'ACTIVE', failed: 1, pending: 0 });
        expect(told).toEqual([]);
      }));

    it('is stopped at once when it says it is gone', () =>
      db.asTenant(organizationId, async () => {
        const { endpoint } = await endpoints.create(dto(), actor);
        await publish();
        answer = () => ({ status: 410 });
        await send();
        expect(await viewed(endpoint.id)).toMatchObject({ status: 'DISABLED', disabledReason: 'GONE', failed: 1 });
        expect(told.map(([name]) => name)).toEqual([WEBHOOK_DISABLED]);
      }));

    it('is told of once it has failed for a day, and only once', () =>
      db.asTenant(organizationId, async () => {
        const { endpoint } = await endpoints.create(dto(), actor);
        await publish();
        answer = () => ({ status: 500 });
        await send();
        expect(told).toEqual([]);
        await db.admin.query(`UPDATE webhook_endpoints SET failing_since = now() - interval '25 hours' WHERE id = $1`, [endpoint.id]);
        for (let attempt = 0; attempt < 2; attempt++) {
          await later();
          await send();
        }
        expect(told.map(([name]) => name)).toEqual([WEBHOOK_FAILING]);
      }));

    it('does not hold the rest back: one message at a time until it answers, however many wait', () =>
      db.asTenant(organizationId, async () => {
        const broken = await endpoints.create(dto({ url: 'https://roto.example/' }), actor);
        const well = await endpoints.create(dto({ url: 'https://sano.example/' }), actor);
        await db.admin.query(`UPDATE webhook_endpoints SET failing_since = now() WHERE id = $1`, [broken.endpoint.id]);
        for (let index = 0; index < 12; index++) await publish({ index });
        const [batch] = [await db.admin.query(`SELECT d.endpoint_id FROM virtex_due_webhook_deliveries(1000, 5, '{}') due JOIN webhook_deliveries d ON d.id = due.delivery_id WHERE due.organization_id = $1`, [organizationId])];
        const count = (id: string) => batch.filter((row: { endpoint_id: string }) => row.endpoint_id === id).length;
        expect([count(broken.endpoint.id), count(well.endpoint.id)]).toEqual([1, 5]);
        await send();
        expect(await viewed(well.endpoint.id)).toMatchObject({ pending: 0 });
      }));
  });

  it('sends each message once though several processes look for it at the same time', () =>
    db.asTenant(organizationId, async () => {
      await endpoints.create(dto(), actor);
      for (let index = 0; index < 8; index++) await publish({ index });
      await Promise.all([send(), send(), send()]);
      expect(sent.map(({ headers }) => headers['webhook-id']).sort()).toEqual([...new Set(sent.map(({ headers }) => headers['webhook-id']))].sort());
      expect(sent).toHaveLength(8);
    }));

  it('sends again what a process took and died with, and then ignores that process if it was only slow', () =>
    db.asTenant(organizationId, async () => {
      const { endpoint } = await endpoints.create(dto(), actor);
      await publish();
      let release!: () => void;
      answer = () => new Promise((resolve) => (release = () => resolve({ status: 500 })));
      const slow = send();
      while (!release) await new Promise((resolve) => setTimeout(resolve, 10));
      await later(); // Its lease runs out.
      answer = () => ({ status: 200 });
      await send();
      release();
      await slow;
      expect(sent).toHaveLength(2);
      expect(await theOne(endpoint.id)).toMatchObject({ status: 'DELIVERED', attempts: [{ httpStatus: 200 }] });
      expect(await viewed(endpoint.id)).toMatchObject({ failingSince: null });
    }));

  it('sends nothing of a company the control plane does not let us serve, and holds nobody else back', () =>
    db.asTenant(organizationId, async () => {
      await endpoints.create(dto(), actor);
      await publish();
      const [{ tenant_id: tenant }] = await db.admin.query(`SELECT tenant_id FROM organizations WHERE id = $1`, [organizationId]);
      await db.admin.query(`UPDATE control_plane.tenants SET status = 'SUSPENDED' WHERE id = $1`, [tenant]);
      try {
        await send();
        expect(sent).toEqual([]);
      } finally {
        await db.admin.query(`UPDATE control_plane.tenants SET status = 'ACTIVE' WHERE id = $1`, [tenant]);
      }
      await send();
      expect(sent).toHaveLength(1);
    }));

  describe('an endpoint', () => {
    it('keeps its secret to itself: shown once, encrypted, and in no audit', () =>
      db.asTenant(organizationId, async () => {
        const { endpoint, secret } = await endpoints.create(dto(), actor);
        const [row] = await db.admin.query(`SELECT * FROM webhook_endpoints WHERE id = $1`, [endpoint.id]);
        const audit = await db.admin.query(`SELECT * FROM audit_logs WHERE entity_id = $1`, [endpoint.id]);
        expect(audit).toHaveLength(1);
        expect(audit[0]).toMatchObject({ user_id: actor.id, entity: 'webhook_endpoints', actionType: 'CREATE' });
        expect(endpoint.secretHint).toBe(secret.slice(-4));
        for (const kept of [row, ...audit, ...(await endpoints.list(organizationId))]) expect(JSON.stringify(kept)).not.toContain(secret.slice(6, -4));
        for (const shown of [...audit, ...(await endpoints.list(organizationId))]) expect(JSON.stringify(shown)).not.toContain(row.secret);
      }));

    it('is told only what whoever set it up may read, and never by someone impersonating them', () =>
      db.asTenant(organizationId, async () => {
        const clerk = { ...actor, permissions: ['integrations:manage', 'invoices:view'] };
        await expect(endpoints.create(dto(), clerk)).rejects.toMatchObject({ status: 403 });
        const { endpoint } = await endpoints.create(dto({ events: ['invoice.issued'] }), clerk);
        await expect(endpoints.update(endpoint.id, dto(), clerk)).rejects.toMatchObject({ status: 403 });
        await expect(endpoints.create(dto(), { ...actor, isImpersonating: true })).rejects.toMatchObject({ status: 403 });

        await endpoints.update(endpoint.id, dto(), actor);
        await publish({ id: 'c1', taxId: '131000000' });
        const [delivery] = await only(endpoint.id);
        expect((await deliveries.detail(endpoint.id, delivery.id, clerk)).message).toBeNull();
        expect((await deliveries.detail(endpoint.id, delivery.id, actor)).message).toMatchObject({ data: { taxId: '131000000' } });
      }));

    it('says what is wrong with its address', () =>
      db.asTenant(organizationId, async () => {
        jest.spyOn(outbound, 'checkPublicHttpsEndpoint').mockResolvedValue('private_address');
        await expect(endpoints.create(dto(), actor)).rejects.toMatchObject({ status: 400, messageKey: 'integrations.webhook_url.private_address' });
      }));

    it('changes its secret without a cut', () =>
      db.asTenant(organizationId, async () => {
        const { endpoint, secret: old } = await endpoints.create(dto(), actor);
        const { secret: next, endpoint: rotated } = await endpoints.rotateSecret(endpoint.id, 24, actor);
        expect(rotated).toMatchObject({ secretHint: next.slice(-4), previousSecretExpiresAt: expect.any(Date) });
        await publish();
        await send();
        const signatures = () => {
          const { body, headers } = sent[sent.length - 1];
          const at = new Date(Number(headers['webhook-timestamp']) * 1000);
          const by = (secret: string) => signedHeaders({ id: headers['webhook-id'], body, at }, [secret])['webhook-signature'];
          return headers['webhook-signature'].split(' ').map((signature) => ({ [by(old)]: 'old', [by(next)]: 'next' })[signature]);
        };
        expect(signatures()).toEqual(['next', 'old']);

        await db.admin.query(`UPDATE webhook_endpoints SET previous_secret_expires_at = now() - interval '1 second' WHERE id = $1`, [endpoint.id]);
        await publish();
        await send();
        expect(signatures()).toEqual(['next']);
        // A leaked one is cut off at once.
        await endpoints.rotateSecret(endpoint.id, 0, actor);
        const [row] = await db.admin.query(`SELECT previous_secret, previous_secret_expires_at FROM webhook_endpoints WHERE id = $1`, [endpoint.id]);
        expect(row).toEqual({ previous_secret: null, previous_secret_expires_at: null });
      }));

    it('keeps what happens while it is paused, and sends it when it is resumed', () =>
      db.asTenant(organizationId, async () => {
        const { endpoint } = await endpoints.create(dto(), actor);
        await endpoints.pause(endpoint.id, actor);
        await publish();
        await send();
        expect(sent).toEqual([]);
        await expect(endpoints.pause(endpoint.id, actor)).rejects.toMatchObject({ status: 400 });
        await expect(endpoints.sendTest(endpoint.id, organizationId)).rejects.toMatchObject({ status: 400 });
        await endpoints.resume(endpoint.id, actor);
        await send();
        expect(sent).toHaveLength(1);
      }));

    it('is tried with a message of its own, which no other endpoint gets', () =>
      db.asTenant(organizationId, async () => {
        const { endpoint } = await endpoints.create(dto(), actor);
        await endpoints.create(dto({ url: 'https://otro.example/' }), actor);
        const { deliveryId } = await endpoints.sendTest(endpoint.id, organizationId);
        await send();
        expect(sent.map(({ url, body }) => [url, JSON.parse(body).type])).toEqual([['https://tienda.example/avisos', 'webhook.test']]);
        expect(await deliveries.detail(endpoint.id, deliveryId, { ...actor, permissions: ['integrations:manage'] })).toMatchObject({ status: 'DELIVERED', message: { data: { endpointId: endpoint.id } } });
      }));

    it('is one of ten at most, and goes with its log', () =>
      db.asTenant(organizationId, async () => {
        const created = [];
        for (let index = 0; index < MAX_WEBHOOK_ENDPOINTS; index++) created.push(await endpoints.create(dto(), actor));
        await expect(endpoints.create(dto(), actor)).rejects.toMatchObject({ status: 409 });
        await publish();
        const [{ endpoint }] = created;
        await endpoints.remove(endpoint.id, actor);
        expect(await db.admin.query(`SELECT 1 FROM webhook_deliveries WHERE endpoint_id = $1`, [endpoint.id])).toEqual([]);
        await expect(deliveries.list(endpoint.id, {}, organizationId)).rejects.toMatchObject({ status: 404 });
      }));

    it('belongs to its company alone', () =>
      db.asTenant(organizationId, async () => {
        const { endpoint } = await endpoints.create(dto(), actor);
        await publish();
        const [{ id }] = await only(endpoint.id);
        const stranger = { ...actor, organizationId: otherOrganizationId };
        expect(await endpoints.list(otherOrganizationId)).toEqual([]);
        for (const attempt of [
          () => endpoints.update(endpoint.id, dto(), stranger),
          () => endpoints.rotateSecret(endpoint.id, 0, stranger),
          () => endpoints.pause(endpoint.id, stranger),
          () => endpoints.remove(endpoint.id, stranger),
          () => endpoints.sendTest(endpoint.id, otherOrganizationId),
          () => deliveries.list(endpoint.id, {}, otherOrganizationId),
          () => deliveries.detail(endpoint.id, id, stranger),
          () => deliveries.resend(endpoint.id, id, otherOrganizationId),
          () => deliveries.resendFailed(endpoint.id, otherOrganizationId),
        ]) {
          await expect(attempt()).rejects.toMatchObject({ status: 404 });
        }
      }));
  });

  it('is sent again on request with its same identifier, and pages its log', () =>
    db.asTenant(organizationId, async () => {
      const { endpoint } = await endpoints.create(dto(), actor);
      for (let index = 0; index < 3; index++) await publish({ index });
      await send();
      const page = await deliveries.list(endpoint.id, { limit: 2, status: 'DELIVERED' as never }, organizationId);
      const rest = await deliveries.list(endpoint.id, { limit: 2, cursor: page.nextCursor as string }, organizationId);
      expect([page.data.length, rest.data.length, rest.nextCursor]).toEqual([2, 1, null]);

      const [{ id, eventId }] = rest.data;
      await deliveries.resend(endpoint.id, id, organizationId);
      await send();
      expect(sent).toHaveLength(4);
      expect(sent[3].headers['webhook-id']).toBe(eventId);
      expect((await deliveries.detail(endpoint.id, id, actor)).attempts).toHaveLength(2);
    }));

  it('is forgotten after thirty days, and not before', () =>
    db.asTenant(organizationId, async () => {
      const { endpoint } = await endpoints.create(dto(), actor);
      await publish({ id: 'viejo' });
      await db.admin.query(`UPDATE integration_events SET created_at = now() - interval '31 days' WHERE organization_id = $1`, [organizationId]);
      await publish({ id: 'nuevo' });
      await deliveries.nightly([organizationId]);
      expect(await only(endpoint.id)).toHaveLength(1);
      expect((await theOne(endpoint.id)).message).toMatchObject({ data: { id: 'nuevo' } });
    }));
});
