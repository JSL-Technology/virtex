import { Inject, Injectable, Logger } from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';
import { ServiceUnavailableError } from '../../../i18n/localized.exception';
import axios, { AxiosError } from 'axios';
import FormData from 'form-data';
import { DgiiConfigService } from './dgii-config.service';
import { EcfSignerService } from './ecf-signer.service';
import type { LoadedCertificate } from '../../services/certificate-vault.service';
import { ExternalEffectDisabledError } from '../../../config/external-effects';
import { AtomicCacheService } from '../../../cache/atomic-cache.service';
import { CryptoUtil } from '../../../shared/utils/crypto.util';
import { DgiiCredentialsRefusedError, dgiiMessages, isHtmlBody } from './dgii-error-message';
import { DGII_HTTPS_AGENT } from './dgii-http';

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
 * transport calls; the next attempt performs a fresh handshake.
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

  constructor(
    private readonly config: DgiiConfigService,
    private readonly signer: EcfSignerService,
    @Inject(CACHE_MANAGER) private readonly sharedCache: Cache,
    private readonly atomic: AtomicCacheService,
    private readonly crypto: CryptoUtil,
  ) {}

  /** One token per tenant and environment: a token of CerteCF is no token for Produccion. */
  private async cacheKey(organizationId: string): Promise<string> {
    return `${organizationId}:${await this.config.environmentFor(organizationId)}`;
  }

  async getToken(organizationId: string, cert: LoadedCertificate, force = false): Promise<string> {
    const key = await this.cacheKey(organizationId);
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
    const token = await this.validateSeed(organizationId, signedSeed);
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
      const token = JSON.parse(this.crypto.decrypt(stored)) as CachedToken;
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
      await this.sharedCache.set(DgiiAuthService.sharedKey(key), this.crypto.encrypt(JSON.stringify(token)), ttl);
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
  ): ServiceUnavailableError | DgiiCredentialsRefusedError {
    // Refused by the external-effects switch: nothing left this process. It surfaces as "not
    // transmitted, retry later" — the same state as an outage — never as a DGII verdict.
    if (err instanceof ExternalEffectDisabledError) {
      this.logger.warn(`No se intentó ${action}: la comunicación con autoridades fiscales está desactivada en este proceso (EXTERNAL_EFFECTS).`);
      return new ServiceUnavailableError('einvoicing.transport.authority_not_contacted');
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
    return new ServiceUnavailableError('einvoicing.transport.authority_unreachable');
  }
}
