import type { Logger } from '@nestjs/common';
import type { Cache } from 'cache-manager';
import { createHash } from 'node:crypto';
import type { AtomicCacheService } from '../../cache/atomic-cache.service';
import type { CryptoUtil } from '../../shared/utils/crypto.util';
import type { LoadedCertificate } from '../services/certificate-vault.service';

/** A token an authority issued, and when it stops being honoured (epoch ms). */
export interface IssuedToken {
  token: string;
  expiresAt: number;
}

/** What is stored: the token, and the certificate whose signature obtained it. */
interface HeldToken extends IssuedToken {
  fingerprint: string;
}

/** How one authority's tokens are kept. */
export interface AuthorityTokenPolicy {
  /** Names the cache keys and the log events: `dgii`, `sii`. */
  authority: string;
  /** A token is renewed this long before the authority stops honouring it, so none expires mid-flight. */
  expirySkewMs: number;
  /** How long one instance may hold the handshake to itself; also how long the others wait for it. */
  handshakeLockMs: number;
  /** How often a waiting instance looks for the token the lock holder stores. */
  waitPollMs: number;
  /** How long a refusal of the credentials is answered from memory (F-02). */
  refusalMemoryMs: number;
  /** The authority's words when `error` is its refusal of the CREDENTIALS; null for anything else. */
  refusalOf(error: unknown): readonly string[] | null;
  /** What a remembered refusal is answered with: the same error the authority's answer became. */
  refused(messages: readonly string[]): Error;
}

/**
 * One authority's session tokens, for every instance of the API (the DGII's since audit
 * 2026-10-31; the SII's since F-48).
 *
 * An authority that authenticates with the taxpayer's certificate hands out a token after a
 * handshake — a seed signed with the certificate — and asks that the token be reused, not
 * requested for every call (the DGII's *Estándares de Comportamiento Esperado*; the SII's «Se debe
 * evitar solicitar token en cada conexión»). So a token is kept at two levels:
 *
 * * the process keeps the token it holds, so a burst of documents reads memory;
 * * the shared cache (Redis) keeps it too, encrypted with the application's key — it is a bearer
 *   credential for the taxpayer's fiscal identity, and a cache dump must not yield it — until
 *   shortly before it expires, so another instance reuses it instead of signing a new seed.
 *
 * A cold start across instances performs ONE handshake: whoever claims the short-lived lock signs
 * the seed; the others wait for the token it stores, and fall back to their own handshake if it
 * never arrives (the holder died). Inside a process concurrent callers share one pending handshake.
 *
 * A token belongs to the certificate that obtained it: one stored for another certificate (the
 * company replaced its certificate, or another person's was made active) is not presented.
 *
 * The shared cache is an optimisation, never a dependency: when Redis fails, the handshake is done
 * locally and the failure logged, so an outage of the cache cannot stop invoicing.
 *
 * ## Refused credentials are remembered (audit 2026-12-13, F-02)
 *
 * When the authority refuses the CREDENTIALS — a certificate not delegated for the company, a RUT
 * not authorised to authenticate — every further handshake with the same certificate is refused the
 * same way. The refusal is kept, in the process and in the shared cache, per scope and
 * certificate, for `refusalMemoryMs`; meanwhile it is answered from memory and nothing is sent.
 * Another certificate is tried afresh, and `forgetRefusal` clears it when a person says the cause
 * was fixed. Both authorities ask exactly this: stop and escalate a configuration error, never
 * repeat it.
 */
export class AuthorityTokenBroker {
  private readonly held = new Map<string, HeldToken>();
  private readonly pending = new Map<string, Promise<string>>();
  private readonly refusals = new Map<
    string,
    { messages: readonly string[]; until: number }
  >();

  constructor(
    private readonly policy: AuthorityTokenPolicy,
    private readonly sharedCache: Cache,
    private readonly atomic: AtomicCacheService,
    private readonly crypto: CryptoUtil,
    private readonly logger: Logger,
  ) {}

  /**
   * The token to present for `scope` (a company and the authority environment it talks to), by
   * `certificate`. `handshake` obtains a new one; it runs only when no usable token is held, or
   * when `force` says the one held was just refused.
   */
  async token(
    scope: string,
    certificate: LoadedCertificate,
    handshake: () => Promise<IssuedToken>,
    force = false,
  ): Promise<string> {
    const fingerprint = fingerprintOf(certificate);
    const refused = await this.knownRefusal(scope, fingerprint);
    if (refused) throw this.policy.refused(refused);
    if (force) return this.handshake(scope, fingerprint, handshake);

    const local = this.held.get(scope);
    if (local && this.usable(local, fingerprint)) return local.token;

    const shared = await this.readShared(scope, fingerprint);
    if (shared) {
      this.held.set(scope, shared);
      return shared.token;
    }

    // One handshake per process at a time: concurrent callers wait for the same one.
    const key = `${scope}:${fingerprint}`;
    const inFlight = this.pending.get(key);
    if (inFlight) return inFlight;
    const attempt = this.coordinatedHandshake(
      scope,
      fingerprint,
      handshake,
    ).finally(() => this.pending.delete(key));
    this.pending.set(key, attempt);
    return attempt;
  }

  /** Drops the token of `scope` in this process and in the shared cache: the next call shakes hands. */
  async invalidate(scope: string): Promise<void> {
    this.held.delete(scope);
    try {
      await this.sharedCache.del(this.key('token', scope));
    } catch (error) {
      this.cacheFailed('delete the shared token', error);
    }
  }

  /** The cause of a refusal was fixed (the delegation, the authorisation): the next call asks again. */
  async forgetRefusal(scope: string): Promise<void> {
    for (const stored of [...this.refusals.keys()]) {
      if (stored.startsWith(`${scope}:`)) this.refusals.delete(stored);
    }
    try {
      await this.sharedCache.del(this.key('refusal', scope));
    } catch (error) {
      this.cacheFailed('delete the shared refusal', error);
    }
  }

  private key(kind: 'token' | 'token-lock' | 'refusal', scope: string): string {
    return `einvoicing:${this.policy.authority}-${kind}:${scope}`;
  }

  /** Across instances: the lock holder shakes hands, the others wait for what it stores. */
  private async coordinatedHandshake(
    scope: string,
    fingerprint: string,
    handshake: () => Promise<IssuedToken>,
  ): Promise<string> {
    const lock = this.key('token-lock', scope);
    let holder = true;
    try {
      holder = await this.atomic.claimOnce(lock, this.policy.handshakeLockMs);
    } catch (error) {
      // No lock to coordinate with: this instance shakes hands itself, as if it held it.
      this.cacheFailed('claim the handshake lock', error);
    }
    if (holder) {
      try {
        return await this.handshake(scope, fingerprint, handshake);
      } finally {
        await this.releaseLock(lock);
      }
    }

    const deadline = this.now() + this.policy.handshakeLockMs;
    while (this.now() < deadline) {
      await this.sleep(this.policy.waitPollMs);
      const shared = await this.readShared(scope, fingerprint);
      if (shared) {
        this.held.set(scope, shared);
        return shared.token;
      }
    }
    // The holder never stored one: it failed or died. Shake hands here rather than fail.
    return this.handshake(scope, fingerprint, handshake);
  }

  /**
   * The lock is released as soon as the handshake ends. A release that fails leaves it to expire by
   * itself, `handshakeLockMs` after it was claimed: until then another instance that needs a token
   * waits for one that will not come, and then shakes hands itself. Said in the log, because a
   * cache that cannot delete a key is a cache to look at.
   */
  private async releaseLock(lock: string): Promise<void> {
    try {
      await this.atomic.reset(lock);
    } catch (error) {
      this.logger.warn(
        {
          event: `${this.policy.authority}_token_lock_release_failed`,
          expiresInMs: this.policy.handshakeLockMs,
        },
        `Could not release the ${this.policy.authority} handshake lock; it expires by itself: ${(error as Error).message}`,
      );
    }
  }

  private async handshake(
    scope: string,
    fingerprint: string,
    handshake: () => Promise<IssuedToken>,
  ): Promise<string> {
    let issued: IssuedToken;
    try {
      issued = await handshake();
    } catch (error) {
      const refusal = this.policy.refusalOf(error);
      if (refusal) await this.rememberRefusal(scope, fingerprint, refusal);
      throw error;
    }
    const token: HeldToken = {
      token: issued.token,
      expiresAt: issued.expiresAt,
      fingerprint,
    };
    this.held.set(scope, token);
    await this.writeShared(scope, token);
    return token.token;
  }

  private usable(token: HeldToken, fingerprint: string): boolean {
    return (
      token.fingerprint === fingerprint &&
      token.expiresAt - this.policy.expirySkewMs > this.now()
    );
  }

  private async readShared(
    scope: string,
    fingerprint: string,
  ): Promise<HeldToken | null> {
    try {
      const stored = await this.sharedCache.get<string>(
        this.key('token', scope),
      );
      if (!stored) return null;
      const token = JSON.parse(
        this.crypto.decrypt(stored),
      ) as Partial<HeldToken>;
      const whole =
        typeof token?.token === 'string' &&
        typeof token.fingerprint === 'string' &&
        Number.isFinite(token.expiresAt);
      return whole && this.usable(token as HeldToken, fingerprint)
        ? (token as HeldToken)
        : null;
    } catch (error) {
      this.cacheFailed('read the shared token', error);
      return null;
    }
  }

  private async writeShared(scope: string, token: HeldToken): Promise<void> {
    const ttl = token.expiresAt - this.policy.expirySkewMs - this.now();
    if (ttl <= 0) return;
    try {
      await this.sharedCache.set(
        this.key('token', scope),
        this.crypto.encrypt(JSON.stringify(token)),
        ttl,
      );
    } catch (error) {
      this.cacheFailed('store the shared token', error);
    }
  }

  private async knownRefusal(
    scope: string,
    fingerprint: string,
  ): Promise<readonly string[] | null> {
    const local = this.refusals.get(`${scope}:${fingerprint}`);
    if (local && local.until > this.now()) return local.messages;
    let stored: string | undefined | null;
    try {
      stored = await this.sharedCache.get<string>(this.key('refusal', scope));
    } catch (error) {
      // Unknown here: the handshake asks the authority, which answers the same refusal if it stands.
      this.cacheFailed('read the shared refusal', error);
      return null;
    }
    if (!stored) return null;
    const parsed = parsedRefusal(stored);
    if (!parsed) {
      this.logger.warn(
        { event: `${this.policy.authority}_token_cache_error` },
        `A stored ${this.policy.authority} refusal is not one; ignored.`,
      );
      return null;
    }
    if (parsed.fingerprint !== fingerprint || !(parsed.until > this.now()))
      return null;
    this.refusals.set(`${scope}:${fingerprint}`, {
      messages: parsed.messages,
      until: parsed.until,
    });
    return parsed.messages;
  }

  private async rememberRefusal(
    scope: string,
    fingerprint: string,
    messages: readonly string[],
  ): Promise<void> {
    const until = this.now() + this.policy.refusalMemoryMs;
    this.refusals.set(`${scope}:${fingerprint}`, { messages, until });
    try {
      // The authority's words about the credentials, not a credential: stored as they are.
      await this.sharedCache.set(
        this.key('refusal', scope),
        JSON.stringify({ fingerprint, messages, until }),
        this.policy.refusalMemoryMs,
      );
    } catch (error) {
      this.cacheFailed('store the shared refusal', error);
    }
  }

  private cacheFailed(action: string, error: unknown): void {
    this.logger.warn(
      { event: `${this.policy.authority}_token_cache_error` },
      `Could not ${action} (${this.policy.authority}): ${(error as Error)?.message ?? String(error)}`,
    );
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private now(): number {
    return Date.now();
  }
}

/** The certificate's fingerprint: tokens and refusals are per certificate, a new one is tried afresh. */
function fingerprintOf(certificate: LoadedCertificate): string {
  return createHash('sha256')
    .update(certificate.certificatePem ?? '')
    .digest('hex')
    .slice(0, 32);
}

function parsedRefusal(
  stored: string,
): { fingerprint: string; messages: string[]; until: number } | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stored);
  } catch {
    // Not JSON: read as no refusal, which the caller logs.
    return null;
  }
  const value = parsed as {
    fingerprint?: unknown;
    messages?: unknown;
    until?: unknown;
  };
  if (
    typeof value?.fingerprint !== 'string' ||
    !Array.isArray(value.messages) ||
    typeof value.until !== 'number'
  )
    return null;
  if (!value.messages.every((message) => typeof message === 'string'))
    return null;
  return {
    fingerprint: value.fingerprint,
    messages: value.messages as string[],
    until: value.until,
  };
}
