import { randomUUID } from 'node:crypto';
import { UnauthorizedException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { AuditTrailService } from '../../audit/audit.service';
import { ChangeAuditAdapter } from '../../audit/access-audit.adapter';
import { AuditLog } from '../../audit/entities/audit-log.entity';
import { createTestOrganization, deleteTestOrganizations, describeWithDb, openTestDataSource } from '../../common/database/testing/integration-db';
import { API_KEY_EXPIRING } from '../../contracts/business-events/integration-health.events';
import { AuthenticatedUser } from '../../security/principal';
import { PrincipalResolverPort } from '../../shared/tenancy/ports/active-tenant.ports';
import { ApiKeyExpiryNotifier } from './api-key-expiry.notifier';
import { ApiKeysService, MAX_ACTIVE_API_KEYS } from './api-keys.service';

const DAY_MS = 86_400_000;

/** API keys against the real schema (audit 2026-12-18, R-16): who a key is, for how long, and what stops it. */
describeWithDb('API keys', () => {
  let dataSource: DataSource;
  let service: ApiKeysService;
  let organizationId: string;
  let otherOrganizationId: string;
  let actor: AuthenticatedUser;
  /** What the person may do now, as the identity service would answer. */
  let live: string[] | null;

  const identity: PrincipalResolverPort = {
    resolveForOrganization: async (current, org) => {
      if (!live) throw new UnauthorizedException('AUTH_INVALID_CREDENTIALS');
      return { id: current.id, organizationId: org, permissions: live, roles: [{ id: 'r', name: 'Administrador' }] } as unknown as AuthenticatedUser;
    },
  };

  const dto = (over: Partial<Parameters<ApiKeysService['create']>[0]> = {}) =>
    ({ name: 'Tienda en línea', scopes: ['invoices:view', 'invoices:create'], expiresInDays: 90, ...over }) as Parameters<ApiKeysService['create']>[0];

  beforeAll(async () => {
    dataSource = await openTestDataSource();
    organizationId = await createTestOrganization(dataSource, 'Claves');
    otherOrganizationId = await createTestOrganization(dataSource, 'Claves ajenas');
    service = new ApiKeysService(dataSource, identity, new ChangeAuditAdapter(new AuditTrailService(dataSource.getRepository(AuditLog))));
  });

  afterAll(async () => {
    await deleteTestOrganizations(dataSource, organizationId, otherOrganizationId);
    await dataSource?.destroy();
  });

  beforeEach(async () => {
    await dataSource.query(`DELETE FROM api_keys WHERE organization_id = ANY($1::uuid[])`, [[organizationId, otherOrganizationId]]);
    live = ['*'];
    actor = { id: randomUUID(), organizationId, permissions: ['*'] } as unknown as AuthenticatedUser;
  });

  it('acts as whoever issued it, cut down to its permissions and with none of their roles', async () => {
    const { key, token } = await service.create(dto(), actor);
    const principal = await service.authenticate(token, '203.0.113.9');
    expect(principal).toMatchObject({
      id: actor.id,
      organizationId,
      permissions: ['invoices:view', 'invoices:create'],
      roles: [],
      apiKey: { id: key.id, name: 'Tienda en línea' },
    });
  });

  it('keeps nothing the key can be read back from', async () => {
    const { key, token } = await service.create(dto(), actor);
    const [row] = await dataSource.query(`SELECT * FROM api_keys WHERE id = $1`, [key.id]);
    const audit = await dataSource.query(`SELECT * FROM audit_logs WHERE entity_id = $1`, [key.id]);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ user_id: actor.id, entity: 'api_keys', actionType: 'CREATE' });
    for (const stored of [row, ...audit]) expect(JSON.stringify(stored)).not.toContain(token.slice(5));
    expect(JSON.stringify(audit)).not.toContain(row.key_hash);
    expect(JSON.stringify(await service.list(organizationId))).not.toContain(row.key_hash);
  });

  it('never does more than that person can do today', async () => {
    const { token } = await service.create(dto(), actor);
    live = ['invoices:view', 'users:edit'];
    expect((await service.authenticate(token, null))?.permissions).toEqual(['invoices:view']);
    live = null; // Left the company, or was blocked.
    await expect(service.authenticate(token, null)).resolves.toBeNull();
  });

  it('cannot be given a permission its issuer does not hold, nor issued by someone impersonating them', async () => {
    const clerk = { ...actor, permissions: ['invoices:view', 'integrations:manage'] };
    await expect(service.create(dto(), clerk)).rejects.toMatchObject({ status: 403 });
    await expect(service.create(dto({ scopes: ['invoices:view'] }), { ...actor, isImpersonating: true })).rejects.toMatchObject({ status: 403 });
    expect(await service.list(organizationId)).toHaveLength(0);
  });

  it('stops when it expires and when it is revoked, and says which', async () => {
    const expiring = await service.create(dto({ name: 'Vieja' }), actor);
    const revoked = await service.create(dto({ name: 'Filtrada' }), actor);
    await dataSource.query(`UPDATE api_keys SET expires_at = now() - interval '1 second' WHERE id = $1`, [expiring.key.id]);
    await service.revoke(revoked.key.id, actor);

    await expect(service.authenticate(expiring.token, null)).resolves.toBeNull();
    await expect(service.authenticate(revoked.token, null)).resolves.toBeNull();
    const status = Object.fromEntries((await service.list(organizationId)).map((key) => [key.name, key.status]));
    expect(status).toEqual({ Vieja: 'EXPIRED', Filtrada: 'REVOKED' });
    await expect(service.revoke(revoked.key.id, actor)).rejects.toMatchObject({ status: 400 });
    await expect(service.rotate(expiring.key.id, 24, actor)).rejects.toMatchObject({ status: 400 });
  });

  it('is replaced without a cut: both work until the old one’s hours run out', async () => {
    const old = await service.create(dto({ expiresInDays: 90 }), actor);
    const next = await service.rotate(old.key.id, 24, actor);

    expect(next.token).not.toBe(old.token);
    expect(next.key).toMatchObject({ name: old.key.name, scopes: old.key.scopes });
    // For as long as the first was issued for, counted from now.
    expect(Math.abs(next.key.expiresAt.getTime() - Date.now() - 90 * DAY_MS)).toBeLessThan(60_000);
    await expect(service.authenticate(old.token, null)).resolves.not.toBeNull();
    await expect(service.authenticate(next.token, null)).resolves.not.toBeNull();

    const cutOff = (await service.list(organizationId)).find((key) => key.id === old.key.id)?.expiresAt.getTime() ?? 0;
    expect(Math.abs(cutOff - Date.now() - DAY_MS)).toBeLessThan(60_000);

    const last = await service.rotate(next.key.id, 0, actor);
    await expect(service.authenticate(next.token, null)).resolves.toBeNull();
    await expect(service.authenticate(last.token, null)).resolves.not.toBeNull();
  });

  it('is not another company’s to see, revoke or rotate, and does not work with its name changed', async () => {
    const { key, token } = await service.create(dto(), actor);
    const stranger = { ...actor, organizationId: otherOrganizationId };
    expect(await service.list(otherOrganizationId)).toHaveLength(0);
    await expect(service.revoke(key.id, stranger)).rejects.toMatchObject({ status: 404 });
    await expect(service.rotate(key.id, 0, stranger)).rejects.toMatchObject({ status: 404 });
    // The company is part of what is hashed: the same secret under another company is another key.
    const foreign = await service.create(dto(), stranger);
    await expect(service.authenticate(token.slice(0, 27) + foreign.token.slice(27), null)).resolves.toBeNull();
  });

  it(`stops at ${MAX_ACTIVE_API_KEYS} live keys, also when two are asked for at once`, async () => {
    for (let n = 1; n < MAX_ACTIVE_API_KEYS; n++) await service.create(dto({ name: `Clave ${n}` }), actor);
    const outcomes = await Promise.allSettled([service.create(dto(), actor), service.create(dto(), actor)]);
    expect(outcomes.map((outcome) => outcome.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await service.list(organizationId)).toHaveLength(MAX_ACTIVE_API_KEYS);
  });

  it('records when and from where it was last used, at most once a minute', async () => {
    const { token } = await service.create(dto(), actor);
    await service.authenticate(token, '203.0.113.9');
    const [first] = await service.list(organizationId);
    expect(first.lastUsedIp).toBe('203.0.113.9');
    await service.authenticate(token, '198.51.100.7');
    expect((await service.list(organizationId))[0]).toMatchObject({ lastUsedIp: '203.0.113.9', lastUsedAt: first.lastUsedAt });
    await dataSource.query(`UPDATE api_keys SET last_used_at = now() - interval '2 minutes' WHERE organization_id = $1`, [organizationId]);
    await service.authenticate(token, '198.51.100.7');
    expect((await service.list(organizationId))[0].lastUsedIp).toBe('198.51.100.7');
  });

  it('is announced once when it is about to expire, unless nobody uses it or it was just replaced', async () => {
    const emit = jest.fn();
    const notifier = new ApiKeyExpiryNotifier(dataSource, { emit } as never);
    const soon = await service.create(dto({ name: 'Por caducar', expiresInDays: 30 }), actor);
    const idle = await service.create(dto({ name: 'Olvidada' }), actor);
    const replaced = await service.create(dto({ name: 'Rotada' }), actor);
    await service.create(dto({ name: 'Con tiempo' }), actor);
    await service.rotate(replaced.key.id, 168, actor);
    await dataSource.query(`UPDATE api_keys SET expires_at = now() + interval '5 days' WHERE id = ANY($1::uuid[])`, [[soon.key.id, idle.key.id]]);
    await dataSource.query(`UPDATE api_keys SET created_at = now() - interval '200 days' WHERE id = $1`, [idle.key.id]);

    await expect(notifier.notify(organizationId)).resolves.toBe(1);
    expect(emit).toHaveBeenCalledWith(API_KEY_EXPIRING.name, expect.objectContaining({ organizationId, apiKeyId: soon.key.id, name: 'Por caducar', hint: soon.key.hint }));
    await expect(notifier.notify(organizationId)).resolves.toBe(0);
  });
});
