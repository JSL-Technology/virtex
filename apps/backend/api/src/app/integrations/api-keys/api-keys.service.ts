import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { DataSource, EntityManager, IsNull, MoreThan } from 'typeorm';
import { hasPermission } from '@virtex/shared/util-auth';
import { ChangeAuditPort } from '../../contracts/audit/access-audit.contract';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../i18n/localized.exception';
import { ApiKeyAuthenticator } from '../../security/ports/api-key-authenticator.port';
import { AuthenticatedUser } from '../../security/principal';
import { PrincipalResolverPort } from '../../shared/tenancy/ports/active-tenant.ports';
import { loadMemberAccess } from '../../roles/contracts/member-access.contract';
import { runAsTenantJob } from '../../shared/tenancy/tenant-job';
import { ApiKey } from './api-key.entity';
import { mintApiKey, readApiKey } from './api-key-token';
import { CreateApiKeyDto } from './api-keys.dto';

/** Enough for one key per integration and its replacement; past that, keys are being shared around. */
export const MAX_ACTIVE_API_KEYS = 25;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
/** `last_used_at` is written when it is older than this. */
const USE_RECORDED_EVERY_MS = 60_000;

/** `OWNER_WITHOUT_ACCESS`: live, but it stands for someone who no longer works in this company. */
export type ApiKeyStatus = 'ACTIVE' | 'EXPIRED' | 'REVOKED' | 'OWNER_WITHOUT_ACCESS';

export interface ApiKeyView {
  id: string;
  name: string;
  hint: string;
  scopes: string[];
  /** Of those, the ones that open nothing today because the person it acts as lost them. */
  lostScopes: string[];
  status: ApiKeyStatus;
  createdAt: Date;
  createdBy: string | null;
  expiresAt: Date;
  lastUsedAt: Date | null;
  lastUsedIp: string | null;
  revokedAt: Date | null;
}

/** A key just issued. `token` is in this answer and nowhere else. */
export interface IssuedApiKey {
  key: ApiKeyView;
  token: string;
}

@Injectable()
export class ApiKeysService extends ApiKeyAuthenticator {
  private readonly logger = new Logger(ApiKeysService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly identity: PrincipalResolverPort,
    private readonly audit: ChangeAuditPort,
  ) {
    super();
  }

  async list(organizationId: string): Promise<ApiKeyView[]> {
    const keys = await this.dataSource.manager.find(ApiKey, { where: { organizationId }, order: { createdAt: 'DESC' } });
    return this.viewsOf(this.dataSource.manager, keys);
  }

  async create(dto: CreateApiKeyDto, actor: AuthenticatedUser, ipAddress?: string): Promise<IssuedApiKey> {
    this.assertMayGrant(actor, dto.scopes);
    return this.dataSource.transaction((manager) =>
      this.issue(manager, actor, ipAddress, {
        name: dto.name,
        scopes: dto.scopes,
        expiresAt: new Date(Date.now() + dto.expiresInDays * DAY_MS),
      }),
    );
  }

  /**
   * A new key for the same integration, while the old one still works for the hours asked.
   *
   * The new key acts as whoever rotates it — it is their proof of identity that issues it — so they
   * must hold what it grants. It lives as long as the one it replaces was meant to.
   */
  async rotate(id: string, overlapHours: number, actor: AuthenticatedUser, ipAddress?: string): Promise<IssuedApiKey> {
    return this.dataSource.transaction(async (manager) => {
      const current = await this.lockActive(manager, id, actor.organizationId);
      this.assertMayGrant(actor, current.scopes);
      const now = Date.now();
      const lifetime = current.expiresAt.getTime() - current.createdAt.getTime();
      const cutOff = new Date(Math.min(current.expiresAt.getTime(), now + overlapHours * HOUR_MS));

      const before = summaryOf(current);
      current.expiresAt = cutOff;
      // The person has just replaced it: telling them it is about to expire would be noise.
      current.expiryNotifiedAt = new Date(now);
      await manager.save(current);
      await this.record(manager, actor, ipAddress, current, 'UPDATE', before);

      return this.issue(manager, actor, ipAddress, {
        name: current.name,
        scopes: current.scopes,
        expiresAt: new Date(now + Math.max(lifetime, DAY_MS)),
        rotatedFromId: current.id,
      });
    });
  }

  async revoke(id: string, actor: AuthenticatedUser, ipAddress?: string): Promise<ApiKeyView> {
    return this.dataSource.transaction(async (manager) => {
      const key = await this.lockActive(manager, id, actor.organizationId);
      const before = summaryOf(key);
      key.revokedAt = new Date();
      key.revokedByUserId = actor.id;
      await manager.save(key);
      await this.record(manager, actor, ipAddress, key, 'UPDATE', before);
      return (await this.viewsOf(manager, [key]))[0];
    });
  }

  /**
   * Who a request with this key acts as.
   *
   * Asked of the live principal every time, through the same resolution a session goes through: a
   * person who is blocked, leaves the company or loses a permission takes it from their keys on the
   * next request, with nothing to remember to revoke.
   */
  async authenticate(token: string, ipAddress: string | null): Promise<AuthenticatedUser | null> {
    const presented = readApiKey(token);
    if (!presented) return null;
    const { organizationId, hash } = presented;
    return runAsTenantJob(this.dataSource, organizationId, async () => {
      const key = await this.dataSource.manager.findOne(ApiKey, { where: { organizationId, keyHash: hash } });
      if (!key || statusOf(key) !== 'ACTIVE') return null;

      const owner = await this.ownerOf(key);
      if (!owner) return null;
      await this.recordUse(key, ipAddress);
      return {
        ...owner,
        permissions: key.scopes.filter((scope) => hasPermission(owner.permissions, [scope])),
        // Work routed or shared by role belongs to the person; a program has only its scopes.
        roles: [],
        apiKey: { id: key.id, name: key.name },
      };
    });
  }

  private async ownerOf(key: ApiKey): Promise<AuthenticatedUser | null> {
    try {
      return await this.identity.resolveForOrganization({ id: key.createdByUserId } as AuthenticatedUser, key.organizationId);
    } catch (error) {
      if (!(error instanceof UnauthorizedException)) throw error;
      this.logger.warn({ event: 'api_key_owner_refused', apiKeyId: key.id, userId: key.createdByUserId }, 'API key refused: its owner no longer has access');
      return null;
    }
  }

  private async recordUse(key: ApiKey, ipAddress: string | null): Promise<void> {
    if (key.lastUsedAt && Date.now() - key.lastUsedAt.getTime() < USE_RECORDED_EVERY_MS) return;
    await this.dataSource.manager.update(ApiKey, { id: key.id, organizationId: key.organizationId }, { lastUsedAt: new Date(), lastUsedIp: ipAddress });
  }

  private async issue(
    manager: EntityManager,
    actor: AuthenticatedUser,
    ipAddress: string | undefined,
    values: Pick<ApiKey, 'name' | 'scopes' | 'expiresAt'> & { rotatedFromId?: string },
  ): Promise<IssuedApiKey> {
    const { organizationId } = actor;
    // The company's row, so that two requests at the limit do not both count themselves under it.
    await manager.query(`SELECT 1 FROM "organizations" WHERE "id" = $1 FOR UPDATE`, [organizationId]);
    const active = await manager.count(ApiKey, { where: { organizationId, revokedAt: IsNull(), expiresAt: MoreThan(new Date()) } });
    if (active >= MAX_ACTIVE_API_KEYS) throw new ConflictError('integrations.too_many_api_keys', { max: MAX_ACTIVE_API_KEYS });

    const minted = mintApiKey(organizationId);
    const saved = await manager.save(
      manager.create(ApiKey, { ...values, organizationId, keyHash: minted.hash, hint: minted.hint, createdByUserId: actor.id }),
    );
    await this.record(manager, actor, ipAddress, saved, 'CREATE', null);
    return { key: (await this.viewsOf(manager, [saved]))[0], token: minted.token };
  }

  /** Nobody hands a program an access they do not have, nor one that would outlive them being someone else. */
  private assertMayGrant(actor: AuthenticatedUser, scopes: readonly string[]): void {
    if (actor.isImpersonating) throw new ForbiddenError('integrations.not_while_impersonating');
    const missing = scopes.find((scope) => !hasPermission(actor.permissions, [scope]));
    if (missing) throw new ForbiddenError('integrations.scope_not_held', { scope: missing });
  }

  private async lockActive(manager: EntityManager, id: string, organizationId: string): Promise<ApiKey> {
    const key = await manager.findOne(ApiKey, { where: { id, organizationId }, lock: { mode: 'pessimistic_write' } });
    if (!key) throw new NotFoundError('integrations.api_key_not_found');
    if (statusOf(key) !== 'ACTIVE') throw new BadRequestError('integrations.api_key_not_active');
    return key;
  }

  private record(manager: EntityManager, actor: AuthenticatedUser, ipAddress: string | undefined, key: ApiKey, action: 'CREATE' | 'UPDATE', before: object | null) {
    return this.audit.recordChangesWithin(manager, [
      { userId: actor.id, organizationId: key.organizationId, entity: 'api_keys', entityId: key.id, action, before, after: summaryOf(key), ipAddress },
    ]);
  }

  private async viewsOf(manager: EntityManager, keys: ApiKey[]): Promise<ApiKeyView[]> {
    if (!keys.length) return [];
    const names = await namesOf(manager, keys.map((key) => key.createdByUserId));
    const live = new Set(keys.filter((key) => statusOf(key) === 'ACTIVE').map((key) => key.createdByUserId));
    const access = new Map<string, Awaited<ReturnType<typeof loadMemberAccess>>>();
    for (const userId of live) access.set(userId, await loadMemberAccess(manager, keys[0].organizationId, userId));
    return keys.map((key) => ({
      id: key.id,
      name: key.name,
      hint: key.hint,
      scopes: key.scopes,
      ...standingOf(key, access.get(key.createdByUserId)),
      createdAt: key.createdAt,
      createdBy: names.get(key.createdByUserId) ?? null,
      expiresAt: key.expiresAt,
      lastUsedAt: key.lastUsedAt ?? null,
      lastUsedIp: key.lastUsedIp ?? null,
      revokedAt: key.revokedAt ?? null,
    }));
  }
}

/** What the key can do today, given what the person it acts as can. */
function standingOf(key: ApiKey, owner?: { active: boolean; permissions: string[] }): Pick<ApiKeyView, 'status' | 'lostScopes'> {
  const status = statusOf(key);
  if (status !== 'ACTIVE' || !owner) return { status, lostScopes: [] };
  if (!owner.active) return { status: 'OWNER_WITHOUT_ACCESS', lostScopes: [] };
  return { status, lostScopes: key.scopes.filter((scope) => !hasPermission(owner.permissions, [scope])) };
}

export function statusOf(key: Pick<ApiKey, 'revokedAt' | 'expiresAt'>, now = Date.now()): Exclude<ApiKeyStatus, 'OWNER_WITHOUT_ACCESS'> {
  if (key.revokedAt) return 'REVOKED';
  return key.expiresAt.getTime() <= now ? 'EXPIRED' : 'ACTIVE';
}

/** What the audit trail keeps of a key: never its hash. */
function summaryOf(key: ApiKey): object {
  return {
    name: key.name,
    hint: key.hint,
    scopes: key.scopes,
    expiresAt: key.expiresAt.toISOString(),
    revokedAt: key.revokedAt?.toISOString() ?? null,
    rotatedFromId: key.rotatedFromId ?? null,
  };
}

async function namesOf(manager: EntityManager, ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const rows: Array<{ id: string; name: string }> = await manager.query(
    `SELECT "id", btrim(concat_ws(' ', "firstName", "lastName")) AS name FROM "users" WHERE "id" = ANY($1::uuid[])`,
    [[...new Set(ids)]],
  );
  return new Map(rows.map((row) => [row.id, row.name]));
}
