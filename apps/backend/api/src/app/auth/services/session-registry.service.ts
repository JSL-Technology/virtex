import { Inject, Injectable, Logger } from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { Cache } from 'cache-manager';
import { Repository } from 'typeorm';
import { RefreshToken } from '../entities/refresh-token.entity';
import { AuthConfig } from '../auth.config';
import { InjectTenantRepository } from '../../shared/tenancy/tenant-unit-of-work';

/**
 * Authoritative answer to "is this access token's session still alive?".
 *
 * ## Why this exists (C-2)
 *
 * Access tokens are self-contained JWTs. Before this service the only revocation signal the
 * JwtStrategy consulted was `tokenVersion`, which is a *per-user* counter. That produced a gap:
 *
 *   - `logout` and `revokeSession` (the "Sesiones activas" screen) deliberately do NOT bump
 *     `tokenVersion`, because doing so would kill every other session the user has.
 *   - They marked the refresh token row `isRevoked = true`, but nothing ever checked that row
 *     when validating an access token.
 *
 * So logging out — or revoking a device from the UI — left the corresponding access token fully
 * valid until natural expiry (up to 15 minutes). The UI promised a control that did not exist.
 *
 * Every JWT now carries the id of the refresh-token row that anchors its session (`sessionId`),
 * and this registry is consulted on every authenticated request.
 *
 * ## Availability model
 *
 * Redis is the fast path and holds only the *denylist* — a small set of recently revoked session
 * ids, each expiring after the access-token lifetime (after which the JWT is expired anyway, so
 * the entry is worthless). A cache miss therefore means "not revoked" and costs one Redis GET.
 *
 * A Redis *error* is not a miss. Treating an unreachable cache as "not revoked" would silently
 * disable revocation during an outage, so errors fall back to the `refresh_tokens` table, which
 * is the source of truth. Slower, but correct. We never fail open on a revocation check.
 *
 * ## When a miss is NOT meaningful
 *
 * "A miss means not revoked" holds only if the denylist has been complete for the last
 * access-token lifetime. Three ordinary events break that without any error being raised: Redis
 * restarts without persistence, someone flushes it, or eviction drops keys under memory pressure.
 * Each silently forgets every revocation made before it, and the tokens those revocations killed
 * work again until they expire.
 *
 * So the denylist carries an epoch: a key holding the moment it started being complete. A
 * missing epoch means the cache lost its state, so it is re-armed from now, and until one full
 * access-token lifetime has passed since the epoch, a miss is checked against the database. The
 * same happens on this instance after one of its own denylist writes fails, because that
 * revocation exists only in the database.
 */
@Injectable()
export class SessionRegistryService {
  private readonly logger = new Logger(SessionRegistryService.name);

  constructor(
    @Inject(CACHE_MANAGER) private readonly cacheManager: Cache,
    @InjectTenantRepository(RefreshToken)
    private readonly refreshTokenRepository: Repository<RefreshToken>,
  ) {}

  /** Holds the moment the denylist became complete; see "When a miss is NOT meaningful". */
  static readonly EPOCH_KEY = 'sess_revoked:epoch';

  /** The epoch key's own lifetime. It is re-armed well before it lapses, keeping its value. */
  private static readonly EPOCH_TTL_MS = 24 * 60 * 60 * 1000;

  /** Until when this instance must not trust a miss, after one of its denylist writes failed. */
  private untrustedUntil = 0;

  private key(sessionId: string): string {
    return `sess_revoked:${sessionId}`;
  }

  /**
   * Mark a session as revoked.
   *
   * The entry only needs to outlive the access tokens that reference it; past that point the JWT
   * fails signature/expiry validation on its own. A minute of slack absorbs clock skew.
   */
  async revoke(sessionId: string | null | undefined): Promise<void> {
    if (!sessionId) return;
    try {
      await this.cacheManager.set(this.key(sessionId), 1, AuthConfig.SESSION_DENYLIST_TTL);
    } catch (error) {
      // The refresh_tokens row is already flagged by the caller, so the database knows. The
      // denylist does not, so this instance stops trusting a miss until the tokens that
      // revocation covers have expired.
      this.untrustedUntil = Date.now() + AuthConfig.SESSION_DENYLIST_TTL;
      this.logger.error(
        { event: 'session_denylist_write_failed', sessionId: sessionId.slice(0, 8) },
        `Failed to add session to denylist: ${(error as Error).message}`,
      );
    }
  }

  /** Mark many sessions as revoked (bulk logout / "close all other sessions"). */
  async revokeMany(sessionIds: Array<string | null | undefined>): Promise<void> {
    await Promise.all(sessionIds.filter(Boolean).map((id) => this.revoke(id)));
  }

  /**
   * @returns true when the session has been revoked and the request must be rejected.
   *
   * Tokens minted before `sessionId` was added to the payload have no session anchor. Rather
   * than fail them closed (which would log out every active user at deploy time) we let them
   * through; they expire within the access-token lifetime and every token issued afterwards
   * carries the claim.
   */
  async isRevoked(sessionId: string | null | undefined): Promise<boolean> {
    if (!sessionId) return false;

    let hit: unknown;
    let epoch: number | null | undefined;
    try {
      [hit, epoch] = await Promise.all([
        this.cacheManager.get(this.key(sessionId)),
        this.cacheManager.get<number>(SessionRegistryService.EPOCH_KEY),
      ]);
    } catch (error) {
      this.logger.warn(
        { event: 'session_denylist_unavailable', sessionId: sessionId.slice(0, 8) },
        `Denylist unavailable, falling back to database: ${(error as Error).message}`,
      );
      return this.isRevokedInDatabase(sessionId);
    }

    if (hit != null) return true;
    if (await this.missIsAuthoritative(epoch)) return false;
    return this.isRevokedInDatabase(sessionId);
  }

  /**
   * Whether the denylist has been complete for a whole access-token lifetime, so that a miss can
   * be trusted. Re-arms a missing epoch and keeps a present one from lapsing.
   */
  private async missIsAuthoritative(epoch: number | null | undefined): Promise<boolean> {
    const now = Date.now();
    if (now < this.untrustedUntil) return false;

    try {
      if (epoch == null || !Number.isFinite(Number(epoch))) {
        this.logger.warn(
          { event: 'session_denylist_epoch_missing' },
          'The session denylist lost its state (restart, flush or eviction). Revocation is ' +
            'checked against the database until the access tokens issued before it expire.',
        );
        await this.cacheManager.set(SessionRegistryService.EPOCH_KEY, now, SessionRegistryService.EPOCH_TTL_MS);
        return false;
      }

      const since = Number(epoch);
      if (now - since > SessionRegistryService.EPOCH_TTL_MS / 2) {
        // Keep the epoch alive with its original value: re-arming is not a loss of state.
        await this.cacheManager.set(SessionRegistryService.EPOCH_KEY, since, SessionRegistryService.EPOCH_TTL_MS);
      }
      return now - since >= AuthConfig.SESSION_DENYLIST_TTL;
    } catch {
      return false;
    }
  }

  /**
   * Source-of-truth check used when the cache cannot be reached.
   *
   * ## Why this queries the family and not the id
   *
   * `sessionId` is the id of the FAMILY, which by construction equals the id of the family's FIRST
   * row (see `TokenService.generateAuthResponse`). Every rotation writes a new row carrying the
   * same `sessionId` and marks the previous one revoked.
   *
   * So `where: { id: sessionId }` — which is what this used to do — found the original row, and
   * that row is revoked the moment the session rotates for the first time, i.e. after fifteen
   * minutes. During a Redis outage the "source of truth" therefore answered "revoked" for every
   * live session in the system. It failed in the safe direction, which is why nobody saw it, but
   * it never answered the question it was asked.
   *
   * A family is revoked when every row in it is revoked or expired. One live row means one live
   * session.
   */
  private async isRevokedInDatabase(sessionId: string): Promise<boolean> {
    try {
      const rows = await this.refreshTokenRepository.find({
        where: { sessionId },
        select: ['id', 'isRevoked', 'expiresAt'],
      });

      // No rows at all means the family was purged or never existed — treat as revoked. This is
      // the fail-closed direction and cannot lock out a legitimate live session, whose rows exist
      // by construction.
      if (!rows.length) return true;

      return rows.every((row) => row.isRevoked || row.expiresAt.getTime() < Date.now());
    } catch (error) {
      // Both cache and database are unreachable. The request cannot be authorised safely.
      this.logger.error(
        { event: 'session_check_failed', sessionId: sessionId.slice(0, 8) },
        `Session revocation check failed on both cache and database: ${(error as Error).message}`,
      );
      return true;
    }
  }
}
