import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Repository } from 'typeorm';
import { RefreshToken } from '../entities/refresh-token.entity';
import { UserSecurity } from '../../users/entities/user-security.entity';
import { UserCacheService } from '../modules/user-cache.service';
import { SessionRegistryService } from './session-registry.service';
import { AuthEvents, AuthSessionsRevokedEvent } from '../events/auth.events';
import { SessionInvalidatorPort } from '../ports/session-invalidator.port';
import { InjectTenantRepository } from '../../shared/tenancy/tenant-unit-of-work';

/**
 * Ending sessions: every one a person has, or the families named (ARQ-01).
 *
 * It lived in `SessionService`, which also refreshes tokens and so reads the person through
 * `UsersService`; and `UsersService` ends a person's sessions when it deactivates them or changes
 * their password. Each needed the other, so both sides held a `forwardRef`. Revoking needs no
 * person — the refresh rows, the token version, the denylist and the cache — so it stands on its
 * own, `SessionInvalidatorPort` is bound to it, and the cycle is gone.
 */
@Injectable()
export class SessionRevocationService extends SessionInvalidatorPort {
  constructor(
    @InjectTenantRepository(RefreshToken)
    private readonly refreshTokens: Repository<RefreshToken>,
    @InjectTenantRepository(UserSecurity)
    private readonly userSecurity: Repository<UserSecurity>,
    private readonly sessionRegistry: SessionRegistryService,
    private readonly userCache: UserCacheService,
    private readonly eventEmitter: EventEmitter2,
  ) {
    super();
  }

  /**
   * Global logout: bump tokenVersion (invalidates every access token at once), revoke every
   * refresh row, and denylist each family so nothing survives on a stale cache read.
   */
  async terminateAllSessions(userId: string): Promise<void> {
    const rows = await this.refreshTokens.find({
      where: { userId, isRevoked: false },
      select: ['id', 'sessionId'],
    });
    const families = [...new Set(rows.map((row) => row.sessionId ?? row.id))];

    await this.userSecurity.increment({ userId }, 'tokenVersion', 1);
    await this.refreshTokens.update({ userId, isRevoked: false }, { isRevoked: true, revokedAt: new Date() });
    await this.sessionRegistry.revokeMany(families);
    await this.userCache.clearUserSession(userId);
    this.announce(userId, families);
  }

  /**
   * Tell the rest of the process that these session families are over.
   *
   * The HTTP path does not need telling — `UserIdentityService` consults the denylist on every
   * request — but a WebSocket that is already connected never makes another authenticated request,
   * so nothing would re-check it. Without this, "cerrar sesión" left the socket receiving the
   * tenant's events until the access token expired on its own, up to fifteen minutes later.
   *
   * Fire-and-forget by design: a listener that fails must not roll back a revocation that has
   * already been written to the database and the denylist.
   */
  announce(userId: string, sessionIds: readonly string[]): void {
    if (!sessionIds.length) return;
    this.eventEmitter.emit(AuthEvents.SESSIONS_REVOKED, new AuthSessionsRevokedEvent(userId, sessionIds));
  }
}
