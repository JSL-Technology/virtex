
import { Injectable, Inject, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import * as crypto from 'crypto';
import * as ipaddr from 'ipaddr.js';
import * as jwt from 'jsonwebtoken';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { Cache } from 'cache-manager';
import { KeyManagementService } from './key-management.service';
import { User } from '../../users/entities/user.entity/user.entity';
import { RefreshToken } from '../entities/refresh-token.entity';
import { JwtPayload } from '../interfaces/jwt-payload.interface';
import { AuthConfig, parseDuration } from '../auth.config';
import { wholeSeconds } from '../../common/dates';
import { UserCacheService } from '../modules/user-cache.service';
import { UsersService } from '../../users/users.service';
import { AuthenticatedUser } from '../../security/principal';
import { GeoService } from '../../geo/geo.service';
import { UserIdentityService } from './user-identity.service';
import { CryptoUtil } from '../../shared/utils/crypto.util';
import { SecurityAnalysisService } from './security-analysis.service';
import { InjectTenantRepository, TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';
import { AuthError } from '../enums/auth-error.enum';

@Injectable()
export class TokenService {
  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    @InjectTenantRepository(RefreshToken)
    private readonly refreshTokenRepository: Repository<RefreshToken>,
    private readonly userCacheService: UserCacheService,
    private readonly usersService: UsersService,
    @Inject(CACHE_MANAGER) private cacheManager: Cache,
    private readonly geoService: GeoService,
    private readonly keyManagementService: KeyManagementService,
    private readonly userIdentityService: UserIdentityService,
    private readonly cryptoUtil: CryptoUtil,
    private readonly securityAnalysisService: SecurityAnalysisService,
    // A session row is its person's (`RefreshTokenRowSecurity1790201500000`): it is written, and its
    // family read, as the person the session authenticates.
    private readonly db: TenantUnitOfWork,
  ) {}

  // The key derivation that used to live here is gone, and so is the placeholder check beside it.
  //
  // The derivation was the third copy of `scryptSync(ENCRYPTION_SECRET, AUTH_SALT, 32)` in this
  // codebase, and it serialised as `iv:ct:tag` while `CryptoUtil` serialised as `iv:tag:ct` — with
  // both of them writing `refresh_tokens.encrypted_ip`. One column, two unreadable formats.
  //
  // The placeholder check moved to `env.validation.ts`, where it runs at boot for all nine
  // cryptographic secrets instead of two, and where it is not gated on `NODE_ENV === 'production'`
  // (a deny-list that skipped the check for every other value, including an unset one).

  private maskIp(ip?: string): string | undefined {
    if (!ip) return undefined;
    try {
      if (!ipaddr.isValid(ip)) return '***';
      const addr = ipaddr.parse(ip);
      if (addr.kind() === 'ipv4') {
        const v4 = addr as ipaddr.IPv4;
        return `${v4.octets[0]}.${v4.octets[1]}.*.*`;
      }
      const v6 = addr as ipaddr.IPv6;
      if (v6.isIPv4MappedAddress()) {
        const v4 = v6.toIPv4Address();
        return `::ffff:${v4.octets[0]}.${v4.octets[1]}.*.*`;
      }
      const parts = v6.parts;
      return `${parts[0].toString(16)}:${parts[1].toString(16)}:${parts[2].toString(16)}:*:*:*:*:*`;
    } catch {
      return '***';
    }
  }

  /**
   * The encrypted copy kept for incident forensics, written through the single shared primitive.
   *
   * Note the IV width that used to be here: 16 bytes. GCM's standard is 12, which is what
   * `CryptoUtil` uses — so even with the same key and the same field order, values written by this
   * method and by `SessionService.encryptIp` were not interchangeable.
   */
  private encryptIp(ip: string): string {
    return this.cryptoUtil.encrypt(ip);
  }

  // A-3: identity resolution is centralised in UserIdentityService. These two methods used to
  // carry their own copy of the cache/status/tokenVersion logic, which had already drifted from
  // the copy in JwtStrategy (notably on which UserStatus values may authenticate). They now
  // delegate so there is exactly one policy.
  async validateTokenAndGetUser(payload: JwtPayload): Promise<AuthenticatedUser> {
    return this.userIdentityService.resolveFromPayload(payload);
  }

  async getFreshUserStatus(userFromJwt: AuthenticatedUser) {
    return { user: await this.userIdentityService.resolveFresh(userFromJwt) };
  }

  /**
   * Issue an access/refresh token pair and persist the refresh-token row that anchors the session.
   *
   * @param options.sessionId  Family id to continue. Omit when starting a NEW session (login,
   *                           social login, invitation); pass the previous token's `sessionId`
   *                           when rotating, so the session keeps a stable identity across
   *                           rotations (see RefreshToken.sessionId).
   */
  generateAuthResponse(
    user: User,
    extraPayload: Partial<JwtPayload> = {},
    ipAddress?: string,
    userAgent?: string,
    rememberMe = false,
    options: { sessionId?: string; refreshExpirationOverride?: string } = {},
  ) {
    // Whoever calls this has proven who `user` is (a password, a second factor, a passkey, an
    // identity provider, an invitation, a refresh token, an authorised impersonation). The session
    // they are given is `user`'s, and is written as them.
    return this.db.withinPerson(user.id, () => this.issue(user, extraPayload, ipAddress, userAgent, rememberMe, options));
  }

  private async issue(
    user: User,
    extraPayload: Partial<JwtPayload>,
    ipAddress: string | undefined,
    userAgent: string | undefined,
    rememberMe: boolean,
    options: { sessionId?: string; refreshExpirationOverride?: string },
  ) {
    // The session's own facts, read from the server — never from whatever the caller passed.
    //
    // A rotation continues an existing family, and what that family IS (an impersonation, pinned
    // to one tenant, bounded to a short window) was decided when it began. Every caller that
    // issued tokens used to rebuild those facts from its own arguments, and the refresh path
    // forgot them: one rotation turned an impersonation into an ordinary month-long session.
    // Here, a rotation inherits them from the family and a new session records them.
    const facts = options.sessionId
      ? await this.familyFacts(options.sessionId)
      : {
          impersonatorId: extraPayload.isImpersonating ? extraPayload.originalUserId ?? null : null,
          impersonationOrganizationId: extraPayload.isImpersonating
            ? extraPayload.organizationId ?? user.organizationId ?? null
            : null,
          openedAt: new Date(),
          // An impersonation is never "remembered": it has its own short, fixed window.
          rememberMe: extraPayload.isImpersonating ? false : rememberMe,
        };
    // A rotation continues the family as it began: whether it was remembered is the family's
    // fact, not the caller's argument.
    rememberMe = facts.rememberMe;
    if (facts.impersonatorId) {
      extraPayload = {
        ...extraPayload,
        isImpersonating: true,
        originalUserId: facts.impersonatorId,
        organizationId: facts.impersonationOrganizationId ?? undefined,
      };
    } else {
      // A session that is not an impersonation cannot become one by a caller's say-so.
      extraPayload = { ...extraPayload };
      delete extraPayload.isImpersonating;
      delete extraPayload.originalUserId;
    }

    // The tenant these tokens are issued FOR. An organization switch supplies it explicitly; a
    // normal sign-in falls back to the user's own. Both the payload and the returned principal are
    // built from it, so the rights in the token match the tenant in the token.
    const activeOrganizationId = extraPayload.organizationId ?? user.organizationId;

    // A NEW session means an authentication just succeeded, whichever of the five ways it took —
    // password, password + 2FA, WebAuthn, a federated identity, or an invitation being redeemed.
    // This is the only point all five share, which is why the failed-attempt budget is cleared
    // here rather than on the one branch that used to remember to (see `resetLoginAttempts`).
    //
    // A rotation is NOT an authentication and carries `options.sessionId`, so it is excluded:
    // re-clearing a budget every fifteen minutes would be a write that says nothing.
    if (!options.sessionId) {
      await this.securityAnalysisService.resetLoginAttempts(user);
    }

    const payload = this.buildPayload(user, extraPayload);
    const safeUser = this.buildSafeUser(user, activeOrganizationId);

    const userWithImpersonationStatus = {
      ...safeUser,
      isImpersonating: payload.isImpersonating || false,
      originalUserId: payload.originalUserId || undefined,
    };

    // "Remember me" must widen the DB row's expiry too, not just the cookie, otherwise the
    // server-side record expires while the browser still holds a usable cookie.
    let refreshExpiration =
      options.refreshExpirationOverride ??
      (rememberMe
        ? AuthConfig.JWT_REFRESH_REMEMBER_ME_EXPIRATION
        : AuthConfig.JWT_REFRESH_EXPIRATION);

    let expirationDate = new Date(Date.now() + parseDuration(refreshExpiration));

    // An impersonation lives for a fixed window counted from when it BEGAN, not from the last
    // rotation: rotating every fifteen minutes must not keep extending it.
    if (facts.impersonatorId) {
      const windowMs = parseDuration(AuthConfig.IMPERSONATION_SESSION_DURATION);
      expirationDate = new Date(facts.openedAt.getTime() + windowMs);
      const remainingMs = Math.max(expirationDate.getTime() - Date.now(), 1000);
      refreshExpiration = `${Math.ceil(remainingMs / 1000)}s`;
    }

    // H9: masked IP is what we display; the encrypted copy exists only for incident forensics
    // (GDPR Art.4 data minimisation, CWE-312).
    const maskedIp = ipAddress ? this.maskIp(ipAddress) : undefined;
    const encryptedIp = ipAddress ? this.encryptIp(ipAddress) : undefined;

    // The row id is generated up-front rather than by the database so both tokens can be signed
    // and the token hash computed BEFORE the row is written. The previous implementation saved
    // the row, signed the refresh token, then issued a second UPDATE to store its hash — leaving
    // a window in which a live refresh token had no hash on record to verify against.
    const rowId = crypto.randomUUID();
    const familyId = options.sessionId ?? rowId;

    const payloadWithSession: JwtPayload = { ...payload, sessionId: familyId };
    const accessToken = this.getJwtToken(payloadWithSession, AuthConfig.JWT_ACCESS_EXPIRATION);

    const refreshTokenPayload = { ...payload, jti: rowId, sessionId: familyId };
    const refreshToken = this.getJwtToken(
      refreshTokenPayload,
      refreshExpiration,
      this.configService.getOrThrow('JWT_REFRESH_SECRET')
    );

    const refreshTokenRecord = this.refreshTokenRepository.create({
      id: rowId,
      sessionId: familyId,
      user: user,
      userId: user.id,
      isRevoked: false,
      expiresAt: expirationDate,
      ipAddress: maskedIp,
      encryptedIp,
      userAgent,
      // Bind the row to the exact token string that was handed out, so a forged JWT that happens
      // to carry a valid jti cannot be swapped in (verified on every refresh).
      tokenHash: crypto.createHash('sha256').update(refreshToken).digest('hex'),
      lastActiveAt: new Date(),
      impersonatorId: facts.impersonatorId,
      impersonationOrganizationId: facts.impersonationOrganizationId,
      rememberMe: facts.rememberMe,
    });

    // Parse the agent at creation, not only on the first rotation. These columns were written
    // exclusively by the refresh path, so a session that had not rotated yet — every freshly
    // signed-in device — carried a raw `user_agent` but null `browser`/`os`/`device_type`, and
    // "Sesiones activas" rendered the current device as «Unknown browser on Unknown OS».
    if (userAgent) {
      const ua = this.securityAnalysisService.parseUserAgent(userAgent);
      refreshTokenRecord.browser = ua.browser;
      refreshTokenRecord.os = ua.os;
      refreshTokenRecord.deviceType = ua.deviceType;
    }

    if (ipAddress) {
       const location = this.geoService.getLocation(ipAddress);
       if (location) {
          refreshTokenRecord.country = location.country ?? undefined;
          refreshTokenRecord.city = location.city ?? undefined;
          refreshTokenRecord.region = location.region ?? undefined;
          refreshTokenRecord.latitude = location.ll ? location.ll[0] : undefined;
          refreshTokenRecord.longitude = location.ll ? location.ll[1] : undefined;
       }
    }

    await this.refreshTokenRepository.save(refreshTokenRecord);

    return {
      user: userWithImpersonationStatus,
      accessToken,
      refreshToken,
      refreshTokenId: rowId,
      sessionId: familyId,
      rememberMe: facts.rememberMe,
    };
  }

  /**
   * What a session family is, as recorded when it began. Every row of a family carries the same
   * facts; the earliest row is the authority, and `openedAt` is when the family started.
   */
  private async familyFacts(sessionId: string): Promise<{
    impersonatorId: string | null;
    impersonationOrganizationId: string | null;
    openedAt: Date;
    rememberMe: boolean;
  }> {
    const first = await this.refreshTokenRepository.findOne({
      where: { sessionId },
      order: { createdAt: 'ASC' },
      select: ['id', 'createdAt', 'impersonatorId', 'impersonationOrganizationId', 'rememberMe'],
    });
    // A rotation continues a family that exists. One that is not found (purged, or not this
    // person's) is not a new session to be given ordinary facts: that default turned an
    // impersonation, or a session read from the wrong unit of work, into an ordinary one.
    if (!first) throw new UnauthorizedException(AuthError.SESSION_EXPIRED);
    return {
      impersonatorId: first.impersonatorId ?? null,
      impersonationOrganizationId: first.impersonationOrganizationId ?? null,
      openedAt: first.createdAt,
      rememberMe: Boolean(first.rememberMe),
    };
  }

  getJwtToken(payload: JwtPayload, expiresIn?: string, secret?: string) {
    // H-05 FIX: Access tokens use RS256 with kid for key rotation support (OWASP JWT Cheat Sheet;
    // NIST SP 800-57). Special-purpose tokens (refresh, 2FA, preverify) keep HS256 with their own secrets.
    if (secret) {
      return this.jwtService.sign(payload, {
        secret,
        // In seconds, read by the one parser of the configuration: a string here was read by
        // `jsonwebtoken`'s own (`ms`), which takes `'3600'` for 3.6 seconds and `'1h30m'` for nothing.
        expiresIn: wholeSeconds(parseDuration(expiresIn || AuthConfig.JWT_ACCESS_EXPIRATION)),
        algorithm: 'HS256',
        issuer: 'virtex-api',
        audience: 'virtex-web',
      });
    }

    // Use jsonwebtoken directly to avoid @nestjs/jwt picking the module-level
    // `secret` (HS256) over the `privateKey` we pass (RS256).
    const { kid, privateKey } = this.keyManagementService.getActiveKey();
    // The parser the cookie's max-age reads it with (`COOKIE_ACCESS_MAX_AGE`): with two, the token and
    // the cookie carrying it could be given two lifetimes from one setting.
    const expSeconds = wholeSeconds(parseDuration(expiresIn || AuthConfig.JWT_ACCESS_EXPIRATION));
    return jwt.sign(payload as object, privateKey, {
      expiresIn: expSeconds,
      algorithm: 'RS256',
      keyid: kid,
      issuer: 'virtex-api',
      audience: 'virtex-web',
    });
  }

  /**
   * The principal handed back to the client, with permissions scoped to one tenant.
   *
   * `[...new Set(user.roles.flatMap((role) => role.permissions))]` took every role the user held,
   * in every organization, and merged them. Roles carry `organization_id`, so somebody who
   * administered one customer and merely viewed another was handed administrator permissions in
   * both. A role with a null `organization_id` is a platform role and deliberately applies
   * everywhere.
   */
  buildSafeUser(user: User, activeOrganizationId?: string | null): AuthenticatedUser {
    const organizationId = activeOrganizationId ?? user.organizationId;
    const permissions = [
      ...new Set(
        (user.roles ?? [])
          .filter((role) => role.organizationId === null || role.organizationId === organizationId)
          .flatMap((role) => role.permissions ?? []),
      ),
    ];
    // Security fields are now in user.security, so they are not directly on user.
    // However, if user.security is loaded (eager: true), we should exclude it or transform it.
    // User entity no longer has passwordHash or twoFactorSecret directly.
    const { security, ...safeUser } = user;
    return {
      ...safeUser,
      // Stamped explicitly, and this is the one line that makes the return type honest:
      // `User.organizationId` is `string | null` because the column is nullable, whereas a
      // principal always has a tenant. The spread alone kept the nullable type and the result was
      // therefore not an `AuthenticatedUser` at all — which the callers papered over.
      organizationId: (organizationId ?? user.organizationId) as string,
      permissions,
      organization: user.organization,
      isTwoFactorEnabled: security?.isTwoFactorEnabled || false,
    };
  }

  buildPayload(user: User, extra: Partial<JwtPayload> = {}): JwtPayload {
    // `User.organizationId` is `string | null` because the column is nullable; a token is only
    // ever minted for a principal that has a tenant, which the auth guard has already enforced.
    const organizationId = (extra.organizationId ?? user.organizationId) as string;
    return {
      id: user.id,
      email: user.email,
      organizationId,
      // Role names are scoped to the tenant the token is for, on the same rule as the permissions.
      roles: (user.roles ?? [])
        .filter((r) => r.organizationId === null || r.organizationId === organizationId)
        .map((r) => r.name),
      tokenVersion: user.security?.tokenVersion || 0,
      ...extra,
    };
  }
}
