import { Inject, Injectable, Logger } from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';
import { DgiiTransportError } from './dgii-delivery';
import { FiscalDelivery } from '../../entities/fiscal-submission-attempt.entity';
import axios, { AxiosError } from 'axios';
import FormData from 'form-data';
import { DgiiConfigService } from './dgii-config.service';
import { EcfSignerService } from './ecf-signer.service';
import type { LoadedCertificate } from '../../services/certificate-vault.service';
import { ExternalEffectDisabledError } from '../../../config/external-effects';
import { AtomicCacheService } from '../../../cache/atomic-cache.service';
import { DgiiCredentialsRefusedError, dgiiMessages, isHtmlBody } from './dgii-error-message';
import { DGII_HTTPS_AGENT } from './dgii-http';
import { contentDigest } from '../../../common/security/digests';
import { SealedValues } from '../../../common/security/sealed-values';

interface CachedToken {
  token: string;
  expiresAt: number; // epoch ms
}

/**
 * DGII authentication: the "semilla" handshake.
 *
 *   1. GET a seed (an XML `SemillaModel`) from the DGII.
 *   2. Sign that seed with the tenant's certificate (enveloped XMLDSig).
 *   3. POST the signed seed to `ValidarSemilla`; the DGII returns a bearer token with an expiry.
 *
 * ## One token per tenant and environment, for every instance
 *
 * The token was kept in a per-process map, so each API instance and each worker performed its own
 * handshake and held its own token. Now there are two levels:
 *
 * * the process keeps the token it holds, as before, so a burst of submissions reads memory;
 * * the token is also stored in the shared cache (Redis), encrypted with the application's key —
 *   it is a bearer credential for the tenant's fiscal identity, and a cache dump must not yield it —
 *   until shortly before it expires, so another instance reuses it instead of signing a new seed.
 *
 * A cold start across instances performs ONE handshake: whoever claims the short-lived lock signs
 * the seed; the others wait for the token it stores, and fall back to their own handshake if it
 * never arrives (the holder died). Inside a process concurrent callers share one pending handshake.
 *
 * The shared cache is an optimisation, never a dependency: if Redis fails, the handshake is done
 * locally and the failure logged, so an outage of the cache cannot stop invoicing.
 *
 * A token the DGII refuses (HTTP 401) is dropped from both levels by `invalidate`, which the
 * caller's `DgiiSession` calls before it shakes hands again (`force`) and repeats the request.
 *
 * ## Refused credentials are remembered (audit 2026-12-13, F-02)
 *
 * When `ValidarSemilla` refuses the CREDENTIALS — a certificate not delegated for the RNC — every
 * further handshake with the same certificate is refused the same way. The refusal is kept, in the
 * process and in the shared cache, per tenant, environment and certificate, for
 * `REFUSAL_MEMORY_MS`; meanwhile the refusal is answered from memory and nothing is sent. Another
 * certificate is another key, and `forgetRefusal` clears it when a person says the cause was fixed.
 * The DGII's standards ask exactly this: stop and escalate a configuration error, never repeat it.
 */
@Injectable()
export class DgiiAuthService {
  private readonly logger = new Logger(DgiiAuthService.name);
  private readonly cache = new Map<string, CachedToken>();
  private readonly pending = new Map<string, Promise<string>>();
  /** Refresh this many ms before the real expiry to avoid using a token mid-flight. */
  private static readonly EXPIRY_SKEW_MS = 60_000;
  /** How long one instance may hold the handshake to itself; also how long the others wait for it. */
  static readonly HANDSHAKE_LOCK_MS = 20_000;
  /** How often a waiting instance looks for the token the lock holder stores. */
  static readonly WAIT_POLL_MS = 250;
  /** How long a refusal of the credentials is answered from memory (F-02). */
  static readonly REFUSAL_MEMORY_MS = 15 * 60_000;
  private readonly refusals = new Map<string, { messages: string[]; until: number }>();

  constructor(
    private readonly config: DgiiConfigService,
    private readonly signer: EcfSignerService,
    @Inject(CACHE_MANAGER) private readonly sharedCache: Cache,
    private readonly atomic: AtomicCacheService,
    private readonly sealed: SealedValues,
  ) {}

  /** One token per tenant and environment: a token of CerteCF is no token for Produccion. */
  private async cacheKey(organizationId: string): Promise<string> {
    return `${organizationId}:${await this.config.environmentFor(organizationId)}`;
  }

  async getToken(organizationId: string, cert: LoadedCertificate, force = false): Promise<string> {
    const key = await this.cacheKey(organizationId);
    const refused = await this.knownRefusal(key, cert);
    if (refused) throw new DgiiCredentialsRefusedError(refused);
    if (force) return this.handshake(organizationId, cert, key);

    const local = this.cache.get(key);
    if (local && this.usable(local)) return local.token;

    const shared = await this.readShared(key);
    if (shared) {
      this.cache.set(key, shared);
      return shared.token;
    }

    // One handshake per process at a time: concurrent callers wait for the same one.
    const inFlight = this.pending.get(key);
    if (inFlight) return inFlight;
    const attempt = this.coordinatedHandshake(organizationId, cert, key).finally(() => this.pending.delete(key));
    this.pending.set(key, attempt);
    return attempt;
  }

  /** The cause of a refusal was fixed (the delegation, the RNC's authorisation): try again. */
  async forgetRefusal(organizationId: string): Promise<void> {
    const key = await this.cacheKey(organizationId);
    for (const stored of [...this.refusals.keys()]) {
      if (stored.startsWith(`${key}:`)) this.refusals.delete(stored);
    }
    try {
      await this.sharedCache.del(DgiiAuthService.refusalKey(key));
    } catch (error) {
      this.logger.warn({ event: 'dgii_token_cache_error' }, `No se pudo borrar el rechazo compartido: ${(error as Error).message}`);
    }
  }

  /** The certificate's fingerprint: refusals are per certificate, a new one is tried afresh. */
  private static fingerprint(cert: LoadedCertificate): string {
    return contentDigest(cert.certificatePem ?? '').slice(0, 32);
  }

  private static refusalKey(key: string): string {
    return `einvoicing:dgii-refusal:${key}`;
  }

  private async knownRefusal(key: string, cert: LoadedCertificate): Promise<string[] | null> {
    const local = this.refusals.get(`${key}:${DgiiAuthService.fingerprint(cert)}`);
    if (local && local.until > this.now()) return local.messages;
    try {
      const stored = await this.sharedCache.get<string>(DgiiAuthService.refusalKey(key));
      if (!stored) return null;
      const parsed = JSON.parse(stored) as { fingerprint: string; messages: string[]; until: number };
      if (parsed.fingerprint !== DgiiAuthService.fingerprint(cert) || !(parsed.until > this.now())) return null;
      this.refusals.set(`${key}:${parsed.fingerprint}`, { messages: parsed.messages, until: parsed.until });
      return parsed.messages;
    } catch {
      return null;
    }
  }

  private async rememberRefusal(key: string, cert: LoadedCertificate, messages: string[]): Promise<void> {
    const fingerprint = DgiiAuthService.fingerprint(cert);
    const until = this.now() + DgiiAuthService.REFUSAL_MEMORY_MS;
    this.refusals.set(`${key}:${fingerprint}`, { messages, until });
    try {
      // The DGII's words about the delegation, not a credential: stored as they are.
      await this.sharedCache.set(DgiiAuthService.refusalKey(key), JSON.stringify({ fingerprint, messages, until }), DgiiAuthService.REFUSAL_MEMORY_MS);
    } catch (error) {
      this.logger.warn({ event: 'dgii_token_cache_error' }, `No se pudo guardar el rechazo compartido: ${(error as Error).message}`);
    }
  }

  /** Drops the tenant's token in this process and in the shared cache: the next call shakes hands. */
  async invalidate(organizationId: string): Promise<void> {
    for (const key of [...this.cache.keys()]) {
      if (key.startsWith(`${organizationId}:`)) this.cache.delete(key);
    }
    try {
      await this.sharedCache.del(DgiiAuthService.sharedKey(await this.cacheKey(organizationId)));
    } catch (error) {
      this.logger.warn({ event: 'dgii_token_cache_error' }, `No se pudo borrar el token compartido: ${(error as Error).message}`);
    }
  }

  /** Across instances: the lock holder shakes hands, the others wait for what it stores. */
  private async coordinatedHandshake(organizationId: string, cert: LoadedCertificate, key: string): Promise<string> {
    const lock = `einvoicing:dgii-token-lock:${key}`;
    let holder = true;
    try {
      holder = await this.atomic.claimOnce(lock, DgiiAuthService.HANDSHAKE_LOCK_MS);
    } catch (error) {
      this.logger.warn({ event: 'dgii_token_cache_error' }, `Sin bloqueo compartido para el token: ${(error as Error).message}`);
    }
    if (holder) {
      try {
        return await this.handshake(organizationId, cert, key);
      } finally {
        await this.atomic.reset(lock).catch(() => undefined);
      }
    }

    const deadline = this.now() + DgiiAuthService.HANDSHAKE_LOCK_MS;
    while (this.now() < deadline) {
      await this.sleep(DgiiAuthService.WAIT_POLL_MS);
      const shared = await this.readShared(key);
      if (shared) {
        this.cache.set(key, shared);
        return shared.token;
      }
    }
    // The holder never stored one: it failed or died. Shake hands here rather than fail.
    return this.handshake(organizationId, cert, key);
  }

  private async handshake(organizationId: string, cert: LoadedCertificate, key: string): Promise<string> {
    const seedXml = await this.fetchSeed(organizationId);
    const signedSeed = this.signer.sign(seedXml, cert, 'SemillaModel');
    let token: CachedToken;
    try {
      token = await this.validateSeed(organizationId, signedSeed);
    } catch (error) {
      if (error instanceof DgiiCredentialsRefusedError) await this.rememberRefusal(key, cert, [...error.authorityMessages]);
      throw error;
    }
    this.cache.set(key, token);
    await this.writeShared(key, token);
    return token.token;
  }

  private usable(token: CachedToken): boolean {
    return token.expiresAt - DgiiAuthService.EXPIRY_SKEW_MS > this.now();
  }

  private static sharedKey(key: string): string {
    return `einvoicing:dgii-token:${key}`;
  }

  private async readShared(key: string): Promise<CachedToken | null> {
    try {
      const stored = await this.sharedCache.get<string>(DgiiAuthService.sharedKey(key));
      if (!stored) return null;
      const token = JSON.parse(this.sealed.open('account-secret', stored)) as CachedToken;
      return typeof token?.token === 'string' && Number.isFinite(token.expiresAt) && this.usable(token) ? token : null;
    } catch (error) {
      this.logger.warn({ event: 'dgii_token_cache_error' }, `No se pudo leer el token compartido: ${(error as Error).message}`);
      return null;
    }
  }

  private async writeShared(key: string, token: CachedToken): Promise<void> {
    const ttl = token.expiresAt - DgiiAuthService.EXPIRY_SKEW_MS - this.now();
    if (ttl <= 0) return;
    try {
      await this.sharedCache.set(DgiiAuthService.sharedKey(key), this.sealed.seal('account-secret', JSON.stringify(token)), ttl);
    } catch (error) {
      this.logger.warn({ event: 'dgii_token_cache_error' }, `No se pudo guardar el token compartido: ${(error as Error).message}`);
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  private now(): number {
    return Date.now();
  }

  private async fetchSeed(organizationId: string): Promise<string> {
    try {
      const { data } = await axios.get((await this.config.transmissionEndpointsFor(organizationId)).seed, {
        timeout: this.config.httpTimeoutMs,
        httpsAgent: DGII_HTTPS_AGENT,
        responseType: 'text',
        headers: { Accept: 'application/xml' },
      });
      if (typeof data !== 'string' || !data.includes('SemillaModel')) {
        // The seed can also arrive wrapped; accept any XML that carries a valor/fecha pair.
        if (typeof data !== 'string' || !data.trim().startsWith('<')) {
          throw new Error('La DGII no devolvió una semilla XML válida.');
        }
      }
      return data;
    } catch (err) {
      throw this.transportError('obtener la semilla de autenticación', err);
    }
  }

  private async validateSeed(organizationId: string, signedSeedXml: string): Promise<CachedToken> {
    const form = new FormData();
    form.append('xml', Buffer.from(signedSeedXml, 'utf8'), {
      filename: 'semilla.xml',
      contentType: 'application/xml',
    });

    try {
      const { data } = await axios.post((await this.config.transmissionEndpointsFor(organizationId)).validateSeed, form, {
        timeout: this.config.httpTimeoutMs,
        httpsAgent: DGII_HTTPS_AGENT,
        headers: { ...form.getHeaders(), Accept: 'application/json' },
      });

      const token: string | undefined = data?.token ?? data?.Token;
      const expiraRaw: string | undefined = data?.expira ?? data?.Expira ?? data?.expiration;
      if (!token) {
        throw new Error('La respuesta de ValidarSemilla no incluyó un token.');
      }
      const parsedExpiry = expiraRaw ? Date.parse(expiraRaw) : NaN;
      const expiresAt = Number.isFinite(parsedExpiry) ? parsedExpiry : this.now() + 30 * 60_000;
      return { token, expiresAt };
    } catch (err) {
      throw this.transportError('validar la semilla firmada', err, { refusalIsFinal: true });
    }
  }

  /**
   * @param refusalIsFinal for `validarsemilla`: a 4xx carrying the DGII's own words there is a
   *   refusal of the credentials — «El RNC … del certificado no está delegado para realizar
   *   transacciones», a signature it cannot verify — which no retry changes. Treated as an outage it
   *   sent every comprobante into contingency, retried for a day, and never told the tenant why.
   */
  private transportError(
    action: string,
    err: unknown,
    { refusalIsFinal = false }: { refusalIsFinal?: boolean } = {},
  ): DgiiTransportError | DgiiCredentialsRefusedError {
    // Refused by the external-effects switch: nothing left this process. It surfaces as "not
    // transmitted, retry later" — the same state as an outage — never as a DGII verdict.
    if (err instanceof ExternalEffectDisabledError) {
      this.logger.warn(`No se intentó ${action}: la comunicación con autoridades fiscales está desactivada en este proceso (EXTERNAL_EFFECTS).`);
      return new DgiiTransportError('einvoicing.transport.authority_not_contacted', FiscalDelivery.NOT_DELIVERED, null, 'external effects disabled');
    }
    const ax = err as AxiosError;
    const status = ax?.response?.status;
    const said = ax?.response ? dgiiMessages(ax.response.data) : [];
    if (refusalIsFinal && status && status >= 400 && status < 500 && status !== 408 && status !== 429 && said.length > 0 && !isHtmlBody(ax.response?.data)) {
      this.logger.warn({ event: 'dgii_credentials_refused' }, `La DGII rechazó las credenciales al ${action}: ${said.join(' · ')}`);
      return new DgiiCredentialsRefusedError(said);
    }
    const detail = ax?.response
      ? `HTTP ${status}${said.length ? ` — ${said.join(' · ')}` : ''}`
      : ax?.code || (err as Error)?.message || 'error desconocido';
    // The detail is for whoever reads the log. What the reader is told is that the authority could
    // not be reached, which is the only part of this they can act on: the outbox retries it.
    this.logger.error(`Fallo al ${action} ante la DGII: ${detail}`);
    // Authentication carries no document: whatever happened to this request, no comprobante left.
    return new DgiiTransportError('einvoicing.transport.authority_unreachable', FiscalDelivery.NOT_DELIVERED, status ?? null, detail);
  }
}
