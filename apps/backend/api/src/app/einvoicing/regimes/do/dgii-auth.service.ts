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
import { CryptoUtil } from '../../../shared/utils/crypto.util';
import { DgiiCredentialsRefusedError, dgiiMessages, isHtmlBody } from './dgii-error-message';
import { DGII_HTTPS_AGENT } from './dgii-http';
import { AuthorityTokenBroker, IssuedToken } from '../authority-token-broker';

/**
 * DGII authentication: the "semilla" handshake.
 *
 *   1. GET a seed (an XML `SemillaModel`) from the DGII.
 *   2. Sign that seed with the tenant's certificate (enveloped XMLDSig).
 *   3. POST the signed seed to `ValidarSemilla`; the DGII returns a bearer token with an expiry.
 *
 * ## One token per tenant and environment, for every instance
 *
 * Kept by `AuthorityTokenBroker`, the same keeper the SII's tokens have: in the process and, encrypted,
 * in the shared cache; one handshake across instances behind a short lock; a token belongs to the
 * certificate that obtained it; the shared cache an optimisation, never a dependency.
 *
 * A token the DGII refuses (HTTP 401) is dropped from both levels by `invalidate`, which the
 * caller's `DgiiSession` calls before it shakes hands again (`force`) and repeats the request.
 *
 * ## Refused credentials are remembered (audit 2026-12-13, F-02)
 *
 * When `ValidarSemilla` refuses the CREDENTIALS — a certificate not delegated for the RNC — every
 * further handshake with the same certificate is refused the same way. The broker keeps the refusal,
 * per tenant, environment and certificate, for `REFUSAL_MEMORY_MS`; meanwhile the refusal is
 * answered from memory and nothing is sent. Another certificate is tried afresh, and `forgetRefusal`
 * clears it when a person says the cause was fixed. The DGII's standards ask exactly this: stop and
 * escalate a configuration error, never repeat it.
 */
@Injectable()
export class DgiiAuthService {
  private readonly logger = new Logger(DgiiAuthService.name);
  /** Refresh this many ms before the real expiry to avoid using a token mid-flight. */
  private static readonly EXPIRY_SKEW_MS = 60_000;
  /** How long one instance may hold the handshake to itself; also how long the others wait for it. */
  static readonly HANDSHAKE_LOCK_MS = 20_000;
  /** How often a waiting instance looks for the token the lock holder stores. */
  static readonly WAIT_POLL_MS = 250;
  /** How long a refusal of the credentials is answered from memory (F-02). */
  static readonly REFUSAL_MEMORY_MS = 15 * 60_000;
  private readonly tokens: AuthorityTokenBroker;

  constructor(
    private readonly config: DgiiConfigService,
    private readonly signer: EcfSignerService,
    @Inject(CACHE_MANAGER) sharedCache: Cache,
    atomic: AtomicCacheService,
    crypto: CryptoUtil,
  ) {
    this.tokens = new AuthorityTokenBroker(
      {
        authority: 'dgii',
        expirySkewMs: DgiiAuthService.EXPIRY_SKEW_MS,
        handshakeLockMs: DgiiAuthService.HANDSHAKE_LOCK_MS,
        waitPollMs: DgiiAuthService.WAIT_POLL_MS,
        refusalMemoryMs: DgiiAuthService.REFUSAL_MEMORY_MS,
        refusalOf: (error) => (error instanceof DgiiCredentialsRefusedError ? error.authorityMessages : null),
        refused: (messages) => new DgiiCredentialsRefusedError(messages),
      },
      sharedCache,
      atomic,
      crypto,
      this.logger,
    );
  }

  /** One token per tenant and environment: a token of CerteCF is no token for Produccion. */
  private async scope(organizationId: string): Promise<string> {
    return `${organizationId}:${await this.config.environmentFor(organizationId)}`;
  }

  async getToken(organizationId: string, cert: LoadedCertificate, force = false): Promise<string> {
    return this.tokens.token(await this.scope(organizationId), cert, () => this.handshake(organizationId, cert), force);
  }

  /** The cause of a refusal was fixed (the delegation, the RNC's authorisation): try again. */
  async forgetRefusal(organizationId: string): Promise<void> {
    await this.tokens.forgetRefusal(await this.scope(organizationId));
  }

  /** Drops the tenant's token in this process and in the shared cache: the next call shakes hands. */
  async invalidate(organizationId: string): Promise<void> {
    await this.tokens.invalidate(await this.scope(organizationId));
  }

  private async handshake(organizationId: string, cert: LoadedCertificate): Promise<IssuedToken> {
    const seedXml = await this.fetchSeed(organizationId);
    const signedSeed = this.signer.sign(seedXml, cert, 'SemillaModel');
    return this.validateSeed(organizationId, signedSeed);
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

  private async validateSeed(organizationId: string, signedSeedXml: string): Promise<IssuedToken> {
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
      const expiresAt = Number.isFinite(parsedExpiry) ? parsedExpiry : Date.now() + 30 * 60_000;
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
