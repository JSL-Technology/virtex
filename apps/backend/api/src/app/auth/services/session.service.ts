import { Injectable, UnauthorizedException, Logger, Inject, forwardRef } from '@nestjs/common';
import { SessionInvalidatorPort } from '../ports/session-invalidator.port';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import { Repository, LessThan, MoreThan, In } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { announce } from '../../common/events/domain-event';
import ms from 'ms';
import * as ipaddr from 'ipaddr.js';
import * as crypto from 'crypto';
import { ActionType, type ForcedSignOutCause, UserStatus } from '@virtex/shared/types';
import { RefreshToken } from '../entities/refresh-token.entity';
import { User } from '../../users/entities/user.entity/user.entity';
import { JwtPayload } from '../interfaces/jwt-payload.interface';
// AuditTrailService removed from here, used via event
import { UserCacheService } from '../modules/user-cache.service';
import { UsersService } from '../../users/users.service';
import { SecurityAnalysisService } from './security-analysis.service';
import { TokenService } from './token.service';
import { UserSecurity } from '../../users/entities/user-security.entity';
import { AUTH_ACTION_TO_AUDIT, SESSIONS_REVOKED, AuthAuditActionEvent, AuthSessionsRevokedEvent } from '../events/auth.events';
import { AuthError } from '../enums/auth-error.enum';
import { GeoService } from '../../geo/geo.service';
import { CryptoUtil } from '../../shared/utils/crypto.util';
import { AuthConfig } from '../auth.config';
import { SessionRegistryService } from './session-registry.service';
import { KeyManagementService } from './key-management.service';
import { NotFoundError } from '../../i18n/localized.exception';

@Injectable()
export class SessionService extends SessionInvalidatorPort {
  private readonly logger = new Logger(SessionService.name);

  constructor(
    @Inject(forwardRef(() => UsersService))
    private readonly usersService: UsersService,
    @InjectRepository(RefreshToken)
    private readonly refreshTokenRepository: Repository<RefreshToken>,
    @InjectRepository(UserSecurity)
    private readonly userSecurityRepository: Repository<UserSecurity>,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly userCacheService: UserCacheService,
    private readonly securityAnalysisService: SecurityAnalysisService,
    private readonly tokenService: TokenService,
    private readonly eventEmitter: EventEmitter2,
    private readonly geoService: GeoService,
    private readonly cryptoUtil: CryptoUtil,
    private readonly sessionRegistry: SessionRegistryService,
    private readonly keyManagementService: KeyManagementService
  ) { super(); }

  private sanitizeUserAgent(userAgent?: string): string | null {
      if (!userAgent) return null;
      // Truncate to avoid DB errors
      const truncated = userAgent.substring(0, 500);
      // Basic sanitization to remove potentially malicious control characters (e.g. log injection)
      // We allow standard alphanumeric and punctuation commonly found in UAs.
      // Ideally, we treat this as opaque string but remove newlines.
      return truncated.replace(/[\r\n]/g, '');
  }


  async refreshAccessToken(token: string, ipAddress?: string, userAgent?: string) {
    try {
      const payload = this.jwtService.verify<JwtPayload & { jti?: string }>(token, {
        secret: this.configService.getOrThrow<string>('JWT_REFRESH_SECRET'),
        issuer: 'virtex-api',
        audience: 'virtex-web',
      });

      const user = await this.usersService.findUserByIdForAuth(payload.id);

      if (!user) {
        throw new UnauthorizedException(AuthError.USER_NOT_FOUND);
      }
      if (user.status !== UserStatus.ACTIVE) {
        throw new UnauthorizedException(AuthError.USER_INACTIVE);
      }

      // The refresh path must honour global invalidation exactly like the access path does.
      // Without this check a refresh token issued before a password change or a "log out
      // everywhere" kept minting fresh access tokens, because only the access-token validator
      // ever compared tokenVersion.
      const currentTokenVersion = user.security?.tokenVersion ?? 0;
      if (currentTokenVersion !== (payload.tokenVersion ?? 0)) {
        this.logger.warn(
          { event: 'refresh_stale_token_version', userId: user.id },
          '[SECURITY] Refresh token predates a global session invalidation',
        );
        throw new UnauthorizedException(AuthError.REFRESH_TOKEN_REVOKED);
      }

      // A refresh token without a jti cannot be tied to a session and therefore cannot be
      // rotated or revoked. Reject rather than silently issuing an unanchored session.
      if (!payload.jti) {
        throw new UnauthorizedException(AuthError.REFRESH_TOKEN_INVALID);
      }

      // tenant-scope-guard-allow: la fila de un refresh token, localizada por el `jti` FIRMADO. La
      // pertenencia se comprueba dos líneas más abajo contra `userId`; `refresh_tokens` no lleva
      // empresa porque una sesión pertenece a una persona, no a un inquilino.
      const refreshTokenEntity = await this.refreshTokenRepository.findOne({
        where: { id: payload.jti },
        select: [
          'id', 'sessionId', 'isRevoked', 'revokedAt', 'replacedByToken', 'impersonatorId',
          'userAgent', 'ipAddress', 'userId', 'expiresAt', 'createdAt', 'rememberMe',
        ],
      });

      if (!refreshTokenEntity) {
        // Unknown id: never issued by us (forged) or already purged. Fail closed WITHOUT
        // invalidating the family — we cannot attribute it to a live session.
        this.logger.warn(
          { event: 'refresh_unknown_jti', jtiPrefix: payload.jti.substring(0, 8) },
          '[SECURITY] Refresh token with unknown id',
        );
        throw new UnauthorizedException(AuthError.REFRESH_TOKEN_INVALID);
      }

      // Defence in depth: the jti is signed, but binding it to the subject means a row/token
      // mix-up can never authenticate the wrong account.
      if (refreshTokenEntity.userId !== user.id) {
        this.logger.warn(
          { event: 'refresh_subject_mismatch', userId: user.id },
          '[SECURITY] Refresh token does not belong to the token subject',
        );
        throw new UnauthorizedException(AuthError.REFRESH_TOKEN_INVALID);
      }

      if (refreshTokenEntity.expiresAt.getTime() < Date.now()) {
        throw new UnauthorizedException(AuthError.REFRESH_TOKEN_INVALID);
      }

      // Verify the presented token against the stored hash. The hash column was previously
      // written on every issue and never read, so it protected nothing. Comparing it means the
      // database row is bound to the exact token string handed to the client.
      await this.assertTokenHashMatches(payload.jti, token);

      const sessionId = refreshTokenEntity.sessionId ?? refreshTokenEntity.id;

      // A session has to end on its own eventually, even when it is being used.
      //
      // Rotation recomputes `expiresAt` as `now + refreshExpiration`, so the stored expiry only
      // ever measures time since the LAST refresh. A browser refreshing every fifteen minutes
      // therefore carried one session family for as long as it kept running — a credential minted
      // once and good forever, which is precisely what an absolute bound exists to prevent
      // (OWASP ASVS 3.3.2, NIST SP 800-63B §7.2). Both bounds below are measured against facts
      // the family cannot rewrite: when it was first opened, and when it was last used.
      await this.assertSessionWithinLifetimeBounds(user, sessionId, refreshTokenEntity);

      // An impersonated session is only as alive as the operator behind it. Blocking or removing
      // the operator must end every session they opened as somebody else, at the next rotation
      // at the latest — the access token in flight is already bounded by its own short life.
      if (refreshTokenEntity.impersonatorId) {
        const operator = await this.usersService.findUserByIdForAuth(refreshTokenEntity.impersonatorId);
        if (!operator || operator.status !== UserStatus.ACTIVE) {
          this.logger.warn(
            { event: 'impersonation_operator_inactive', sessionPrefix: sessionId.substring(0, 8) },
            '[SECURITY] Impersonated session ended: its operator is no longer active',
          );
          await this.invalidateSessionFamily(user, sessionId);
          throw new UnauthorizedException(AuthError.SESSION_EXPIRED);
        }
      }

      // A session revoked out-of-band (logout, "revoke device", admin action) must not be
      // resurrectable by a refresh token that is still cryptographically valid.
      if (await this.sessionRegistry.isRevoked(sessionId)) {
        this.logger.warn(
          { event: 'refresh_revoked_session', sessionPrefix: sessionId.substring(0, 8) },
          '[SECURITY] Refresh attempted on a revoked session',
        );
        throw new UnauthorizedException(AuthError.REFRESH_TOKEN_REVOKED);
      }

      // L-14: atomically claim the token (flip is_revoked false→true in one UPDATE). Only one
      // concurrent request can win, eliminating the read-then-write race that caused
      // false-positive reuse detection when an SPA fires several refreshes at once.
      const claim = await this.refreshTokenRepository.update(
        { id: payload.jti, isRevoked: false },
        { isRevoked: true, revokedAt: new Date() },
      );

      if (claim.affected === 0) {
        // Already revoked. Distinguish a benign concurrent refresh from genuine reuse.
        //
        // C-3 FIX: the discriminator is `replacedByToken`, NOT elapsed time. Time alone was
        // wrong because logout and "revoke session" also stamp revokedAt: presenting a refresh
        // token within the 2-second grace window of a logout landed in the "benign" branch and
        // minted a brand-new session, resurrecting the session the user had just ended.
        //
        // A token that was superseded by rotation has replacedByToken set; a token revoked by
        // logout never does. Time is still required as a second condition so a genuinely
        // replayed old token (stolen after a legitimate rotation) is still caught.
        // tenant-scope-guard-allow: relectura de la MISMA fila reclamada arriba, por su `jti`.
        const fresh = await this.refreshTokenRepository.findOne({
          where: { id: payload.jti },
          select: ['id', 'revokedAt', 'replacedByToken'],
        });

        const wasRotated = Boolean(fresh?.replacedByToken);
        const revokedAt = fresh?.revokedAt ?? refreshTokenEntity.revokedAt ?? null;
        const withinGrace =
          !!revokedAt && Date.now() - revokedAt.getTime() <= AuthConfig.REFRESH_GRACE_PERIOD;

        if (!wasRotated || !withinGrace) {
          const reason = !wasRotated ? 'revoked_not_rotated' : 'outside_grace_window';
          this.logger.warn(
            { event: 'refresh_reuse', reason, sessionPrefix: sessionId.substring(0, 8) },
            '[SECURITY] Refresh token reuse detected — invalidating the whole family',
          );
          await this.invalidateSessionFamily(user, sessionId);
          throw new UnauthorizedException(AuthError.REFRESH_TOKEN_REVOKED);
        }

        // Genuine concurrent rotation (RFC 9700 §4.14.2 concurrency tolerance).
        this.logger.log(
          { event: 'refresh_grace', sessionPrefix: sessionId.substring(0, 8) },
          '[SECURITY] Concurrent refresh tolerated within grace period',
        );
      } else {
        // We claimed the token. Run device heuristics on the rotation.
        const sanitized = this.sanitizeUserAgent(userAgent);

        if (refreshTokenEntity.userAgent && sanitized && refreshTokenEntity.userAgent !== sanitized) {
          const storedUA = this.securityAnalysisService.parseUserAgent(refreshTokenEntity.userAgent);
          const currentUA = this.securityAnalysisService.parseUserAgent(sanitized);

          if (storedUA.browser !== currentUA.browser || storedUA.os !== currentUA.os) {
            // H14: log the browser/OS summary only, never the full UA string.
            this.logger.warn(
              { event: 'ua_mismatch', stored: storedUA.browser, current: currentUA.browser },
              '[SECURITY] User agent mismatch on refresh',
            );
            // The token was already consumed by the claim above; revoke the family so a stolen
            // token replayed from another device cannot continue the session.
            await this.invalidateSessionFamily(user, sessionId);
            throw new UnauthorizedException(AuthError.DEVICE_MISMATCH);
          }
          this.logger.log(
            { event: 'ua_minor_change', browser: storedUA.browser },
            '[SECURITY] Minor user agent change (likely a browser update)',
          );
        }

        if (refreshTokenEntity.ipAddress && ipAddress && refreshTokenEntity.ipAddress !== this.maskIp(ipAddress)) {
          this.logger.log(
            { event: 'ip_change', from: refreshTokenEntity.ipAddress, to: this.maskIp(ipAddress) },
            '[SECURITY] IP change on refresh',
          );
        }
      }

      const sanitizedUserAgent = this.sanitizeUserAgent(userAgent);
      const parsedUA = this.securityAnalysisService.parseUserAgent(sanitizedUserAgent || '');

      // Whether this is a remembered session is a fact of the family, recorded at sign-in
      // (`remember_me`); `TokenService` carries it across the rotation from the family's first row.
      const rememberMe = Boolean(refreshTokenEntity.rememberMe);

      // An impersonated session keeps its short, fixed window and its pinned tenant across the
      // rotation: `TokenService` reads both from the family's own rows, not from this token.

      // Continue the SAME session family so the access token's sessionId claim — and therefore
      // the entry the user sees under "Sesiones activas" — stays stable across rotations.
      // Carry the session's own facts across the rotation.
      //
      // Both of these were dropped. `{}` meant `generateAuthResponse` fell back to
      // `user.organizationId` — the home tenant — so a user who had switched organizations was
      // silently moved back to their original one on the next refresh, i.e. every fifteen minutes,
      // while continuing to look switched in the UI. And `rememberMe: false` re-issued a
      // thirty-day session as a seven-day one on its first rotation, in the cookie AND in the
      // database row, so "recordarme" quietly expired early.
      //
      // The organization comes from the refresh token's own claim rather than from the user
      // record, and `resolveOrganizationContext` re-checks membership against the database on
      // every request, so a membership revoked since the token was minted is still refused.
      const authResponse = await this.tokenService.generateAuthResponse(
        user,
        payload.organizationId ? { organizationId: payload.organizationId } : {},
        ipAddress,
        sanitizedUserAgent ?? undefined,
        rememberMe,
        { sessionId },
      );

      // `QueryDeepPartialEntity` rather than `Partial`: `Repository.update` accepts column values,
      // not loaded relations, and `Partial<RefreshToken>` admits a hydrated `user` graph that the
      // update builder cannot serialise. Only scalar columns are ever assigned below.
      const updateData: QueryDeepPartialEntity<RefreshToken> = {
        lastActiveAt: new Date(),
        browser: parsedUA.browser,
        os: parsedUA.os,
        deviceType: parsedUA.deviceType,
      };

      if (ipAddress) {
        // H9: masked IP for display, encrypted IP for forensics.
        updateData.ipAddress = this.maskIp(ipAddress);
        updateData.encryptedIp = this.encryptIp(ipAddress);

        const location = this.geoService.getLocation(ipAddress);
        if (location) {
          updateData.country = location.country ?? undefined;
          updateData.city = location.city ?? undefined;
          updateData.region = location.region ?? undefined;
          updateData.latitude = location.ll ? location.ll[0] : undefined;
          updateData.longitude = location.ll ? location.ll[1] : undefined;
        }
      }

      // Awaited: this was previously fire-and-forget, so a failure left the new session row
      // without device/geo metadata and the "Sesiones activas" list showed a blank device.
      await this.refreshTokenRepository.update(authResponse.refreshTokenId, updateData);

      await this.refreshTokenRepository.update(payload.jti, {
        replacedByToken: authResponse.refreshTokenId,
      });

      // H9 FIX: Emit audit event with hashed email and masked IP — no PII in plaintext logs.
      announce(this.eventEmitter, AUTH_ACTION_TO_AUDIT, new AuthAuditActionEvent(
              user.id,
              'User',
              user.id,
              ActionType.REFRESH,
              {
                  emailHash: crypto.createHash('sha256').update((user.email || '').toLowerCase().trim()).digest('hex').slice(0, 12),
                  ipAddress: ipAddress ? this.maskIp(ipAddress) : undefined,
                  ua: userAgent ? userAgent.slice(0, 80) : undefined,
              }
          )
      );

      return {
        user: authResponse.user,
        accessToken: authResponse.accessToken,
        refreshToken: authResponse.refreshToken,
        // Carried out to the controller so the cookie's Max-Age matches the token's real
        // lifetime. It was re-derived here and then dropped: the rotated token was minted for
        // thirty days while the cookie carrying it was written for seven, so a "recordarme"
        // session died at seven days anyway — the fix one layer down, undone one layer up.
        rememberMe: authResponse.rememberMe,
      };
    } catch (error) {
      this.logger.error('Error al verificar el refresh token:', (error as Error).message);
      if (error instanceof UnauthorizedException) {
        throw error;
      }
      throw new UnauthorizedException(AuthError.REFRESH_TOKEN_INVALID);
    }
  }

  /**
   * End a session that has outlived either bound: absolute age, or time since last use.
   *
   * Both are computed from the family rather than from the presented row, because the presented
   * row is the newest one and says nothing about when the session began. `MIN(created_at)` over
   * the family is the moment the user actually signed in, and no rotation can move it.
   *
   * Exceeding a bound revokes the whole family, not just this token: the point is that the
   * session is over, and leaving its siblings alive would let the next rotation continue it.
   */
  private async assertSessionWithinLifetimeBounds(
    user: User,
    sessionId: string,
    current: Pick<RefreshToken, 'createdAt' | 'lastActiveAt' | 'impersonatorId' | 'rememberMe'>,
  ): Promise<void> {
    const bounds = await this.refreshTokenRepository
      // tenant-scope-guard-allow: cotas de vida de una familia de sesiones, acotadas por `session_id`.
      .createQueryBuilder('rt')
      .select('MIN(rt.created_at)', 'openedAt')
      .addSelect('MAX(rt.last_active_at)', 'lastActiveAt')
      .where('rt.session_id = :sessionId', { sessionId })
      .getRawOne<{ openedAt: Date | string | null; lastActiveAt: Date | string | null }>();

    const toDate = (value: Date | string | null | undefined): Date | null =>
      value ? (value instanceof Date ? value : new Date(value)) : null;

    const openedAt = toDate(bounds?.openedAt) ?? current.createdAt;
    const lastActiveAt =
      toDate(bounds?.lastActiveAt) ?? current.lastActiveAt ?? current.createdAt;

    const now = Date.now();

    // Which rules apply depends on what the session IS (see AuthConfig.SESSION_*_STANDARD):
    //  - an impersonation lives for its own short, fixed window;
    //  - a remembered session, on a device its owner trusts, for up to a month and two idle weeks;
    //  - any other session for a working day, and not past half an hour without a refresh — which
    //    is what ends the session of a tab that was closed or a laptop that went to sleep.
    const absoluteMax = current.impersonatorId
      ? ms(AuthConfig.IMPERSONATION_SESSION_DURATION as ms.StringValue)
      : current.rememberMe
        ? AuthConfig.SESSION_ABSOLUTE_MAX
        : AuthConfig.SESSION_ABSOLUTE_MAX_STANDARD;
    const idleMax = current.rememberMe
      ? AuthConfig.SESSION_IDLE_TIMEOUT
      : AuthConfig.SESSION_IDLE_TIMEOUT_STANDARD;

    if (now - openedAt.getTime() > absoluteMax) {
      this.logger.log(
        { event: 'session_absolute_expiry', sessionPrefix: sessionId.slice(0, 8) },
        'Session reached its absolute maximum lifetime and was ended',
      );
      await this.invalidateSessionFamily(user, sessionId);
      throw new UnauthorizedException(AuthError.SESSION_EXPIRED);
    }

    if (now - lastActiveAt.getTime() > idleMax) {
      this.logger.log(
        { event: 'session_idle_expiry', sessionPrefix: sessionId.slice(0, 8) },
        'Session was idle past the configured window and was ended',
      );
      await this.invalidateSessionFamily(user, sessionId);
      throw new UnauthorizedException(AuthError.SESSION_EXPIRED);
    }
  }

  /**
   * Confirm the presented refresh token matches the hash recorded when it was issued.
   * `tokenHash` is `select: false`, so it is fetched explicitly.
   */
  private async assertTokenHashMatches(tokenId: string, presentedToken: string): Promise<void> {
    const row = await this.refreshTokenRepository
      // tenant-scope-guard-allow: sesiones de un usuario, acotadas por `userId`.
      .createQueryBuilder('rt')
      .select('rt.tokenHash', 'tokenHash')
      .addSelect('rt.createdAt', 'createdAt')
      .where('rt.id = :id', { id: tokenId })
      .getRawOne<{ tokenHash: string | null; createdAt: Date | string }>();

    if (!row?.tokenHash) {
      // Rows issued before hashing existed have no hash; accepting them is what kept the rollout
      // from signing every user out. That exemption now has an end date. A row created AFTER the
      // cut-off with no hash is not a legacy row — it is a write path that failed to populate the
      // column, and treating it as legacy would silently disable the check for everything that
      // path writes.
      const createdAt = row?.createdAt
        ? row.createdAt instanceof Date
          ? row.createdAt
          : new Date(row.createdAt)
        : null;

      if (createdAt && createdAt > AuthConfig.TOKEN_HASH_REQUIRED_AFTER) {
        this.logger.error(
          { event: 'refresh_hash_missing', jtiPrefix: tokenId.substring(0, 8) },
          '[SECURITY] Refresh token row created after the cut-off carries no hash',
        );
        throw new UnauthorizedException(AuthError.REFRESH_TOKEN_INVALID);
      }
      return;
    }

    const presentedHash = crypto.createHash('sha256').update(presentedToken).digest('hex');
    const a = Buffer.from(presentedHash, 'hex');
    const b = Buffer.from(row.tokenHash, 'hex');

    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      this.logger.warn(
        { event: 'refresh_hash_mismatch', jtiPrefix: tokenId.substring(0, 8) },
        '[SECURITY] Refresh token does not match its stored hash',
      );
      throw new UnauthorizedException(AuthError.REFRESH_TOKEN_INVALID);
    }
  }

  /**
   * Kill an entire refresh-token family: every row that shares the session id, plus the
   * denylist entry that stops already-issued access tokens.
   */
  private async invalidateSessionFamily(user: User, sessionId: string): Promise<void> {
    await this.refreshTokenRepository.update(
      { sessionId, isRevoked: false },
      { isRevoked: true, revokedAt: new Date() },
    );
    await this.sessionRegistry.revoke(sessionId);
    await this.userCacheService.clearUserSession(user.id);
    this.announceRevocation(user.id, [sessionId]);
  }

  /**
   * List a user's live sessions, one entry per device rather than one per rotation.
   *
   * Rows are grouped by `sessionId` (the family), because a long-lived session produces a new
   * refresh-token row on every rotation. Grouping keeps the list stable and makes `isCurrent`
   * meaningful — it is matched against the caller's session claim, which no longer changes when
   * the token rotates.
   */
  async getUserSessions(userId: string, currentSessionId?: string) {
    const rows = await this.refreshTokenRepository.find({
      where: { userId, isRevoked: false, expiresAt: MoreThan(new Date()) },
      order: { lastActiveAt: 'DESC', createdAt: 'DESC' },
    });

    const latestPerFamily = new Map<string, RefreshToken>();
    for (const row of rows) {
      const family = row.sessionId ?? row.id;
      const seen = latestPerFamily.get(family);
      const rowActivity = (row.lastActiveAt ?? row.createdAt).getTime();
      if (!seen || rowActivity > (seen.lastActiveAt ?? seen.createdAt).getTime()) {
        latestPerFamily.set(family, row);
      }
    }

    // H9: the stored ipAddress is already masked at write time; never expose a full IP.
    return [...latestPerFamily.entries()]
      .map(([family, session]) => ({
        id: family,
        ipAddress: session.ipAddress ?? null,
        browser: session.browser,
        os: session.os,
        deviceType: session.deviceType,
        lastActiveAt: session.lastActiveAt || session.createdAt,
        createdAt: session.createdAt,
        expiresAt: session.expiresAt,
        isCurrent: currentSessionId ? family === currentSessionId : false,
        country: session.country,
        city: session.city,
        region: session.region,
        // Coordinates feed the map on "Sesiones activas". Null for a session opened from an
        // address the geolocation database cannot place (every localhost/private IP), which the
        // client renders as "ubicación desconocida" rather than a fabricated point.
        latitude: session.latitude ?? null,
        longitude: session.longitude ?? null,
      }))
      .sort((a, b) => b.lastActiveAt.getTime() - a.lastActiveAt.getTime());
  }

  /**
   * The real IP a session was opened from — the reader `refresh_tokens.encrypted_ip` never had.
   *
   * The column was written on every issue and every refresh and read by nothing, so the stated
   * purpose ("the encrypted copy exists only for incident forensics") could not be served: during
   * an actual incident there was no way to get the value out. Personal data collected for a
   * purpose it cannot fulfil is a liability, not a capability.
   *
   * Scoping: the session must belong to somebody who is a member of the calling tenant. Membership
   * is read from `user_organizations` via `findUserByIdForAuth`, which is the same source
   * `resolveOrganizationContext` uses, so "who belongs here" has one answer. A session that does
   * not exist and one that belongs to another tenant produce the SAME error, so this cannot be
   * used to probe for session ids.
   *
   * The caller needs `users:sessions_forensics` AND a single-use step-up token; the route records
   * an audit entry whether it succeeds or fails, because reading somebody's address is itself an
   * act that has to be attributable.
   */
  async revealSessionOrigin(
    sessionId: string,
    organizationId: string,
  ): Promise<{ sessionId: string; userId: string; ipAddress: string; recordedAt: Date }> {
    const row = await this.refreshTokenRepository
      .createQueryBuilder('rt')
      .select(['rt.id', 'rt.sessionId', 'rt.userId', 'rt.createdAt', 'rt.lastActiveAt'])
      // `encryptedIp` is `select: false`, so it is named explicitly and never travels by accident.
      .addSelect('rt.encryptedIp', 'rt_encryptedIp')
      .where('rt.sessionId = :sessionId', { sessionId })
      .orderBy('rt.createdAt', 'DESC')
      .getOne();

    if (!row?.encryptedIp) {
      throw new NotFoundError('auth.session_not_found_does_not_belong');
    }

    // The session belongs to the IDENTITY, and an identity may work for several tenants — a
    // session opened to work for tenant A is none of tenant B's business just because the same
    // person is also B's member. Only the organization that owns the account (its home) may read
    // where its sessions came from.
    const owner = await this.usersService.findUserByIdForAuth(row.userId);
    if (!owner || owner.organizationId !== organizationId) {
      this.logger.warn(
        { event: 'session_origin_denied', sessionPrefix: sessionId.slice(0, 8), organizationId },
        '[SECURITY] Session origin requested for a session outside the caller tenant',
      );
      throw new NotFoundError('auth.session_not_found_does_not_belong');
    }

    let ipAddress: string;
    try {
      ipAddress = this.cryptoUtil.decrypt(row.encryptedIp);
    } catch (error) {
      // A row written before the formats were unified, or with a key no longer in the ring. Say so
      // plainly rather than returning a masked value that reads like the real one.
      this.logger.error(
        { event: 'session_origin_undecryptable', sessionPrefix: sessionId.slice(0, 8) },
        `Stored session origin could not be decrypted: ${(error as Error).message}`,
      );
      throw new NotFoundError('auth.session_origin_unavailable');
    }

    return {
      sessionId,
      userId: row.userId,
      ipAddress,
      recordedAt: row.lastActiveAt ?? row.createdAt,
    };
  }

  /**
   * Revoke one session (the "cerrar sesión en este dispositivo" action).
   *
   * C-2: revoking must reach the access token too. Flagging the refresh row alone left the
   * corresponding access token valid for up to its full lifetime, so the button appeared to work
   * while the device kept making authenticated calls. Adding the family to the denylist makes
   * the next request from that device fail.
   */
  async revokeSession(userId: string, sessionId: string) {
    const result = await this.refreshTokenRepository.update(
      { sessionId, userId, isRevoked: false },
      { isRevoked: true, revokedAt: new Date() },
    );

    if (!result.affected) {
      // Either it does not exist, belongs to someone else, or is already revoked. The message is
      // deliberately identical in all three cases so it cannot be used to probe other users' ids.
      throw new NotFoundError('auth.session_not_found_does_not_belong');
    }

    await this.sessionRegistry.revoke(sessionId);
    await this.userCacheService.clearUserSession(userId);
    this.announceRevocation(userId, [sessionId]);

    return { messageKey: 'auth.session_revoked' };
  }

  /** Revoke every session except the caller's own — "cerrar las demás sesiones". */
  async terminateOtherSessions(userId: string, currentSessionId: string): Promise<void> {
    const families = await this.refreshTokenRepository.find({
      where: { userId, isRevoked: false },
      select: ['id', 'sessionId'],
    });

    const toRevoke = [
      ...new Set(
        families
          .map((row) => row.sessionId ?? row.id)
          .filter((family) => family !== currentSessionId),
      ),
    ];

    if (!toRevoke.length) return;

    await this.refreshTokenRepository.update(
      { sessionId: In(toRevoke), isRevoked: false },
      { isRevoked: true, revokedAt: new Date() },
    );
    await this.sessionRegistry.revokeMany(toRevoke);
    await this.userCacheService.clearUserSession(userId);
    this.announceRevocation(userId, toRevoke);
  }

  /**
   * End the caller's own session (logout).
   *
   * C-2: the denylist entry is what actually stops the access token. Without it, logout only
   * cleared cookies — a token already captured by an attacker stayed valid until expiry.
   */
  /**
   * End the session this browser holds, identified by its refresh token alone.
   *
   * ## Why signing out cannot depend on the access token
   *
   * `POST /auth/logout` identified the session from the access token. The client's inactivity
   * sign-out fires after fifteen minutes without activity — which is also the access token's
   * lifetime — so the request that was meant to end the session regularly arrived with an expired
   * token, was refused with 401, and ended nothing. The interface showed the sign-in page; the
   * refresh cookie was still valid; the next page load renewed it and put the person back in.
   *
   * The refresh token is the credential that keeps a session alive, so it is the one that ends it.
   * Its signature is verified (an expired one is fine: there may still be live siblings in the
   * family), its row must match the stored hash, and then the whole family is revoked. Anything
   * that does not verify ends nothing and says nothing: the caller clears the cookies either way.
   */
  async endSessionByRefreshToken(token: string | undefined | null): Promise<void> {
    if (!token) return;

    let payload: JwtPayload & { jti?: string };
    try {
      payload = this.jwtService.verify<JwtPayload & { jti?: string }>(token, {
        secret: this.configService.getOrThrow<string>('JWT_REFRESH_SECRET'),
        issuer: 'virtex-api',
        audience: 'virtex-web',
        ignoreExpiration: true,
      });
    } catch {
      return;
    }
    if (!payload.jti || !payload.id) return;

    // tenant-scope-guard-allow: la fila de un refresh token, localizada por el `jti` FIRMADO y
    // atada a su sujeto justo debajo.
    const row = await this.refreshTokenRepository.findOne({
      where: { id: payload.jti, userId: payload.id },
      select: ['id', 'sessionId', 'userId'],
    });
    if (!row) return;

    try {
      await this.assertTokenHashMatches(row.id, token);
    } catch {
      return;
    }

    const sessionId = row.sessionId ?? row.id;
    await this.terminateCurrentSession(row.userId, sessionId);
  }

  /** Whether a session family was opened with "remember me". False for an unknown family. */
  async isRememberedSession(sessionId: string | undefined | null): Promise<boolean> {
    if (!sessionId) return false;
    // tenant-scope-guard-allow: los hechos de UNA familia de sesiones, por su `session_id`.
    const first = await this.refreshTokenRepository.findOne({
      where: { sessionId },
      order: { createdAt: 'ASC' },
      select: ['id', 'rememberMe'],
    });
    return Boolean(first?.rememberMe);
  }

  async terminateCurrentSession(userId: string, sessionId?: string): Promise<void> {
    if (!sessionId) {
      // No session anchor (token predates the claim): fall back to a full logout rather than
      // silently ending nothing.
      await this.terminateAllSessions(userId);
      return;
    }

    await this.refreshTokenRepository.update(
      { sessionId, userId },
      { isRevoked: true, revokedAt: new Date() },
    );
    await this.sessionRegistry.revoke(sessionId);
    await this.userCacheService.clearUserSession(userId);
    this.announceRevocation(userId, [sessionId]);
  }

  /**
   * Global logout: bump tokenVersion (invalidates every access token at once), revoke every
   * refresh row, and denylist each family so nothing survives on a stale cache read.
   */
  async terminateAllSessions(userId: string, cause?: ForcedSignOutCause): Promise<void> {
    const rows = await this.refreshTokenRepository.find({
      where: { userId, isRevoked: false },
      select: ['id', 'sessionId'],
    });
    const families = [...new Set(rows.map((row) => row.sessionId ?? row.id))];

    await this.userSecurityRepository.increment({ userId }, 'tokenVersion', 1);
    await this.refreshTokenRepository.update(
      { userId, isRevoked: false },
      { isRevoked: true, revokedAt: new Date() },
    );
    await this.sessionRegistry.revokeMany(families);
    await this.userCacheService.clearUserSession(userId);
    this.announceRevocation(userId, families, cause);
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
  private announceRevocation(userId: string, sessionIds: readonly string[], cause?: ForcedSignOutCause): void {
    if (!sessionIds.length) return;
    announce(this.eventEmitter, SESSIONS_REVOKED, new AuthSessionsRevokedEvent(userId, sessionIds, cause),
    );
  }

  /**
   * Validate an access token outside the HTTP pipeline (WebSocket handshake).
   *
   * This previously verified with `JWT_SECRET` using the default HS256, but access tokens have
   * been RS256-signed with a rotating `kid` since the key-management change — so it rejected
   * every token it was given and always returned null. It now goes through the same key ring and
   * the same session/status checks as the HTTP path.
   */
  async verifyUserFromToken(token: string): Promise<User | null> {
    try {
      const header = JSON.parse(
        Buffer.from(token.split('.')[0], 'base64url').toString('utf8'),
      ) as { kid?: string };

      const publicKey = this.keyManagementService.getPublicKey(header?.kid);
      if (!publicKey) return null;

      const payload = this.jwtService.verify<JwtPayload>(token, {
        publicKey,
        algorithms: ['RS256'],
        issuer: 'virtex-api',
        audience: 'virtex-web',
      });

      if (await this.sessionRegistry.isRevoked(payload.sessionId)) {
        return null;
      }

      const user = await this.usersService.findUserByIdForAuth(payload.id);

      if (
        !user ||
        user.status !== UserStatus.ACTIVE ||
        (user.security?.tokenVersion || 0) !== (payload.tokenVersion ?? 0)
      ) {
        return null;
      }

      return user;
    } catch {
      return null;
    }
  }

  // cron-exclusive-allow: takes its own session advisory lock (LOCK_KEY) inside the handler.
  @Cron(CronExpression.EVERY_DAY_AT_MIDNIGHT)
  async handleTokenCleanup() {
    // Every instance runs its own scheduler, so without coordination each replica would execute
    // the same batched DELETE sweep simultaneously — multiplying database load and contending on
    // the same rows. A PostgreSQL advisory lock is held for the duration of the job; whichever
    // instance acquires it does the work and the rest return immediately.
    // The lock is session-scoped and released explicitly (and implicitly if the process dies),
    // so a crash mid-sweep cannot wedge the job permanently.
    const LOCK_KEY = 4_812_552_001; // arbitrary but stable application-wide identifier
    const runner = this.refreshTokenRepository.manager.connection.createQueryRunner();
    await runner.connect();

    try {
      const [{ locked }] = await runner.query(
        'SELECT pg_try_advisory_lock($1) AS locked',
        [LOCK_KEY],
      );

      if (!locked) {
        this.logger.debug('Token cleanup already running on another instance — skipping.');
        return;
      }

      try {
        await this.runTokenCleanup();
      } finally {
        await runner.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]);
      }
    } catch (error) {
      this.logger.error(`Token cleanup failed: ${(error as Error).message}`);
    } finally {
      await runner.release();
    }
  }

  private async runTokenCleanup() {
    this.logger.log('Starting expired refresh token cleanup...');
    const retentionPeriod = 30; // days

    // Ensure UTC consistency for Cron jobs
    const expirationDate = new Date();
    expirationDate.setDate(expirationDate.getDate() - retentionPeriod);
    // Force UTC comparison effectively by ensuring we are consistent.
    const utcExpiration = new Date(Date.UTC(
        expirationDate.getFullYear(),
        expirationDate.getMonth(),
        expirationDate.getDate()
    ));

    // Optimized: Batched deletion to prevent table locking and transaction log overflow
    const BATCH_SIZE = 1000;
    let totalDeleted = 0;
    let deletedCount = 0;

    // 1. Cleanup Expired Tokens
    do {
      const expiredTokens = await this.refreshTokenRepository.find({
        where: { expiresAt: LessThan(utcExpiration) },
        take: BATCH_SIZE,
        select: ['id'], // Only select ID for performance
      });

      if (expiredTokens.length > 0) {
        const ids = expiredTokens.map((t) => t.id);
        const result = await this.refreshTokenRepository.delete(ids);
        deletedCount = result.affected || 0;
        totalDeleted += deletedCount;
        // Small delay to allow other transactions
        await new Promise(resolve => setTimeout(resolve, 100));
      } else {
        deletedCount = 0;
      }
    } while (deletedCount > 0);

    // 2. Cleanup Revoked Tokens (older than retention)
    let totalRevokedDeleted = 0;
    deletedCount = 0;
    do {
      const revokedTokens = await this.refreshTokenRepository.find({
        where: { isRevoked: true, revokedAt: LessThan(utcExpiration) },
        take: BATCH_SIZE,
        select: ['id'],
      });

      if (revokedTokens.length > 0) {
        const ids = revokedTokens.map((t) => t.id);
        const result = await this.refreshTokenRepository.delete(ids);
        deletedCount = result.affected || 0;
        totalRevokedDeleted += deletedCount;
        await new Promise(resolve => setTimeout(resolve, 100));
      } else {
        deletedCount = 0;
      }
    } while (deletedCount > 0);

    this.logger.log(
      `Cleanup complete. Deleted ${totalDeleted} expired tokens and ${totalRevokedDeleted} revoked tokens.`
    );
  }

  private maskIp(ip: string): string {
    try {
      if (!ipaddr.isValid(ip)) {
        return '***';
      }

      const addr = ipaddr.parse(ip);

      if (addr.kind() === 'ipv4') {
        // Mask last two octets: 192.168.x.x
        const ipv4 = addr as ipaddr.IPv4;
        return `${ipv4.octets[0]}.${ipv4.octets[1]}.*.*`;
      } else if (addr.kind() === 'ipv6') {
        const ipv6 = addr as ipaddr.IPv6;

        // Handle IPv4-mapped IPv6 addresses (::ffff:127.0.0.1)
        if (ipv6.isIPv4MappedAddress()) {
            const ipv4 = ipv6.toIPv4Address();
            return `::ffff:${ipv4.octets[0]}.${ipv4.octets[1]}.*.*`;
        }

        const parts = ipv6.parts;
        return `${parts[0].toString(16)}:${parts[1].toString(16)}:${parts[2].toString(16)}:*:*:*:*:*`;
      }
      return '***';
    } catch (e) {
      return '***';
    }
  }

  /**
   * Delegates to the one shared primitive.
   *
   * The comment that used to sit here claimed this change had "removed the third, divergent
   * derivation". It had removed it from THIS caller only: `TokenService` kept its own scrypt
   * derivation, its own 16-byte IV and its own `iv:ct:tag` field order until that was fixed too —
   * and both methods wrote the same `encrypted_ip` column, so the claim was not merely incomplete,
   * it described a property the code did not have. `tools/verify/crypto-single-derivation.mjs` now
   * asserts it instead of asserting it in prose.
   */
  private encryptIp(ip: string): string {
     return this.cryptoUtil.encrypt(ip);
  }
}
