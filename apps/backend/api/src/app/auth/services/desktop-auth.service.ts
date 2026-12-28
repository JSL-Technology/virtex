import { Inject, Injectable, Logger } from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { Cache } from 'cache-manager';
import * as crypto from 'crypto';
import { isDigestText } from '@virtex/shared/formats';
import { AtomicCacheService } from '../../cache/atomic-cache.service';
import { UsersService } from '../../users/users.service';
import { AuthFacade } from '../auth.facade';
import { User } from '../../users/entities/user.entity/user.entity';
import { BadRequestError, UnauthorizedError } from '../../i18n/localized.exception';

/**
 * Browser-handoff sign-in for the desktop (Electron) shell.
 *
 * ## The problem
 *
 * Electron exposes the WebAuthn API but has no platform-authenticator backend
 * (`isUserVerifyingPlatformAuthenticatorAvailable()` is false, no USB/hybrid fallback), so a passkey
 * ceremony can never run inside the app. On macOS this is by Apple's design: the integration needs
 * the `com.apple.developer.web-browser.public-key-credential` entitlement, granted only to browsers.
 *
 * ## The pattern (how the industry solves it)
 *
 * The same shape as the OAuth 2.0 Device Authorization Grant (RFC 8628) and OAuth for Native Apps
 * (RFC 8252): the app delegates the ceremony to the SYSTEM BROWSER — which has full passkey support —
 * and the browser hands an authenticated session back. GitHub Desktop, Slack, 1Password and gcloud
 * all work this way.
 *
 *   1. `start`    — the desktop mints a PKCE `codeVerifier`, sends its `codeChallenge`, and gets a
 *                   `handoffId` + a short `userCode` it displays.
 *   2. (browser)  — the desktop opens the system browser at `…/desktop-auth?h=<id>`. The user signs
 *                   in there however they like (passkey included) and is shown the `userCode`.
 *   3. `approve`  — the signed-in browser confirms the code matches the desktop and authorises it.
 *   4. `exchange` — the desktop (holding the `codeVerifier`) polls, and once approved receives the
 *                   session as httpOnly cookies set on ITS own cookie jar.
 *
 * ## Why it is safe
 *
 * - PKCE binds the exchange to the device that started it: the `handoffId` travels in the browser
 *   URL, but the `codeVerifier` never leaves the desktop, so intercepting the id is not enough.
 * - The session is granted to whoever APPROVED in an authenticated browser, never to the anonymous
 *   starter — and approval is an explicit consent gated on the `userCode` matching the desktop,
 *   which defeats the RFC 8628 phishing attack (approving a stranger's handoff).
 * - Single-use and short-lived (2 minutes), claimed atomically so two exchanges cannot both win.
 */
@Injectable()
export class DesktopAuthService {
  private readonly logger = new Logger(DesktopAuthService.name);
  private static readonly TTL_MS = 120_000;
  private static readonly PREFIX = 'desktop_handoff:';
  // No ambiguous characters (0/O, 1/I/L), so a user can read the code off one screen onto another.
  private static readonly CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

  constructor(
    @Inject(CACHE_MANAGER) private readonly cache: Cache,
    private readonly atomicCache: AtomicCacheService,
    private readonly usersService: UsersService,
    private readonly authFacade: AuthFacade,
  ) {}

  /** Open a handoff. The `codeChallenge` is the base64url SHA-256 of the desktop's `codeVerifier`. */
  async start(codeChallenge: string): Promise<{ handoffId: string; userCode: string; expiresInMs: number }> {
    if (!isDigestText(codeChallenge)) {
      // A well-formed S256 challenge is exactly 43 base64url chars. Reject anything else up front.
      throw new BadRequestError('auth.desktop.invalid_challenge');
    }
    const handoffId = crypto.randomBytes(32).toString('base64url');
    const userCode = this.generateUserCode();
    await this.cache.set(
      DesktopAuthService.PREFIX + handoffId,
      { codeChallenge, userCode, status: 'pending' as const, userId: null, organizationId: null },
      DesktopAuthService.TTL_MS,
    );
    return { handoffId, userCode, expiresInMs: DesktopAuthService.TTL_MS };
  }

  /** What the browser consent screen shows: the code to compare, and whether it is still open. */
  async info(handoffId: string): Promise<{ userCode: string; status: string }> {
    const record = await this.read(handoffId);
    if (!record) throw new BadRequestError('auth.desktop.handoff_expired');
    return { userCode: record.userCode, status: record.status };
  }

  /**
   * The signed-in browser authorises the desktop. The caller's identity is the session that just
   * completed the ceremony; the desktop never names the user, so a handoff can only ever grant a
   * session for the person who explicitly approved it.
   */
  async approve(handoffId: string, user: { id: string; organizationId: string }): Promise<void> {
    const record = await this.read(handoffId);
    if (!record) throw new BadRequestError('auth.desktop.handoff_expired');
    if (record.status === 'approved') return; // Idempotent: a double-click must not error.
    await this.cache.set(
      DesktopAuthService.PREFIX + handoffId,
      { ...record, status: 'approved' as const, userId: user.id, organizationId: user.organizationId },
      DesktopAuthService.TTL_MS,
    );
    this.logger.log({ event: 'desktop_handoff_approved', userId: user.id }, 'Desktop sign-in authorised');
  }

  /**
   * The desktop redeems an approved handoff for a session. Returns `pending` until the browser has
   * approved; once approved, verifies PKCE, burns the handoff atomically, and returns the tokens for
   * the controller to deliver as httpOnly cookies on the desktop's own response.
   */
  async exchange(
    handoffId: string,
    codeVerifier: string,
    ip?: string,
    userAgent?: string,
  ): Promise<{ status: 'pending' } | { status: 'approved'; user: User; accessToken: string; refreshToken: string }> {
    const record = await this.read(handoffId);
    if (!record) throw new BadRequestError('auth.desktop.handoff_expired');
    if (record.status !== 'approved' || !record.userId) return { status: 'pending' };

    // PKCE: only the device that started the handoff holds the verifier.
    const challenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
    if (!safeEquals(challenge, record.codeChallenge)) {
      throw new UnauthorizedError('auth.desktop.verifier_mismatch');
    }

    // Single-use: the first exchange to claim the id wins; the handoff is then gone.
    const claimed = await this.atomicCache.claimOnce(`desktop_handoff_used:${handoffId}`, DesktopAuthService.TTL_MS);
    if (!claimed) throw new BadRequestError('auth.desktop.handoff_expired');
    await this.cache.del(DesktopAuthService.PREFIX + handoffId);

    const user = await this.usersService.findUserByIdForAuth(record.userId);
    if (!user) throw new UnauthorizedError('auth.user_inactive_blocked');
    const { accessToken, refreshToken } = await this.authFacade.generateTokens(user, ip, userAgent);
    return { status: 'approved', user, accessToken, refreshToken };
  }

  private async read(handoffId: string): Promise<HandoffRecord | null> {
    if (typeof handoffId !== 'string' || handoffId.length < 16) return null;
    return (await this.cache.get<HandoffRecord>(DesktopAuthService.PREFIX + handoffId)) ?? null;
  }

  private generateUserCode(): string {
    const bytes = crypto.randomBytes(8);
    const chars = Array.from(bytes, (b) => DesktopAuthService.CODE_ALPHABET[b % DesktopAuthService.CODE_ALPHABET.length]);
    return `${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}`;
  }
}

interface HandoffRecord {
  codeChallenge: string;
  userCode: string;
  status: 'pending' | 'approved';
  userId: string | null;
  organizationId: string | null;
}

/** Constant-time compare so a mismatch cannot be probed byte by byte through timing. */
function safeEquals(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}
