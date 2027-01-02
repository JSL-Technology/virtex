import { Injectable, Logger } from '@nestjs/common';
import axios, { AxiosError, AxiosRequestConfig } from 'axios';
import FormData from 'form-data';
import { checkPublicHttpsEndpoint, EndpointRejection, publicOnlyHttpsAgent } from '../../../common/net/outbound-address';
import { assertExternalEffectAllowed, ExternalEffect } from '../../../config/external-effects';
import { DgiiConfigService } from './dgii-config.service';
import { EcfSignerService } from './ecf-signer.service';
import type { LoadedCertificate } from '../../services/certificate-vault.service';
import { DOMParser } from '@xmldom/xmldom';
import { declaresDocumentType } from '../xml-scan';

/** The standard resources every electronic receptor exposes under its host (*Descripción Técnica Emisores Electrónicos*). */
export const RECEPTOR_PATHS = {
  seed: '/fe/autenticacion/api/semilla',
  validateCertificate: '/fe/autenticacion/api/validacioncertificado',
  reception: '/fe/recepcion/api/ecf',
  commercialApproval: '/fe/aprobacioncomercial/api/ecf',
} as const;

/** Why the buyer's service could not be used. `retryable` says whether time can change it. */
export class CounterpartyServiceError extends Error {
  constructor(
    readonly reason: 'endpoint_refused' | 'unreachable' | 'authentication_failed' | 'refused' | 'unreadable_answer',
    readonly detail: string,
    readonly retryable: boolean,
    /** What the service answered, when it answered: an ARECF can come with a 4xx. */
    readonly body?: string,
  ) {
    super(`${reason}: ${detail}`);
  }
}

/** What the buyer's reception service answered to a delivery. */
export interface ReceptionAnswer {
  status: number;
  body: string;
  endpoint: string;
}

interface ReceptorToken {
  token: string;
  expiresAt: number;
}

/** How long a token is taken to last when its answer gives no expiry. */
const DEFAULT_TOKEN_MS = 30 * 60_000;

/** No answer from a counterparty is allowed to be larger than this: an ARECF is under 10 KB. */
const MAX_ANSWER_BYTES = 512 * 1024;

/**
 * HTTPS client for ANOTHER taxpayer's electronic-receptor services (audit 2026-12-12, N-01).
 *
 * Unlike the DGII's hosts, these addresses are chosen by a third party — the buyer registered them
 * in the directory — so every call goes through the deployment's outbound guard: HTTPS only, the
 * standard ports, no credentials in the URL, and an agent whose DNS lookup refuses private,
 * loopback, link-local and metadata addresses at connect time (`publicOnlyHttpsAgent`), which also
 * covers a name re-pointed after it was checked. Redirects are not followed — a redirect could
 * lead anywhere — and answers are capped in size.
 *
 * Authentication is optional for a receptor. Where it declared one (`urlOpcional`), the issuer
 * fetches its seed, signs it with the issuer's own certificate and exchanges it at
 * `validacioncertificado` for a bearer token (JSON or XML), cached until shortly before it expires.
 */
@Injectable()
export class DgiiCounterpartyClient {
  private readonly logger = new Logger(DgiiCounterpartyClient.name);
  private readonly agent = publicOnlyHttpsAgent();
  private readonly tokens = new Map<string, ReceptorToken>();
  private static readonly EXPIRY_SKEW_MS = 60_000;

  constructor(
    private readonly config: DgiiConfigService,
    private readonly signer: EcfSignerService,
  ) {}

  /**
   * Post a signed e-CF to the buyer's reception service, authenticating first where it declared
   * authentication. A token the service refuses is replaced once.
   */
  async deliver(
    organizationId: string,
    target: { receptionUrl: string; authenticationUrl: string | null },
    signedXml: string,
    fileName: string,
    certificate: LoadedCertificate,
  ): Promise<ReceptionAnswer> {
    return this.post(organizationId, serviceUrl(target.receptionUrl, RECEPTOR_PATHS.reception), target.authenticationUrl, signedXml, fileName, certificate);
  }

  /**
   * Post a signed commercial approval (ACECF) to the approval service of the supplier that issued
   * the e-CF it answers: HTTP 200 when it takes it, 400 when it does not (*Descripción Técnica
   * Emisores Electrónicos*, «URL de aprobación comercial»). Nothing is signed in return.
   */
  async deliverApproval(
    organizationId: string,
    target: { approvalUrl: string; authenticationUrl: string | null },
    signedXml: string,
    fileName: string,
    certificate: LoadedCertificate,
  ): Promise<ReceptionAnswer> {
    return this.post(organizationId, serviceUrl(target.approvalUrl, RECEPTOR_PATHS.commercialApproval), target.authenticationUrl, signedXml, fileName, certificate);
  }

  /** One signed file to one of a counterparty's services, authenticated where it declared authentication. */
  private async post(
    organizationId: string,
    endpoint: string,
    authBase: string | null,
    signedXml: string,
    fileName: string,
    certificate: LoadedCertificate,
  ): Promise<ReceptionAnswer> {
    assertExternalEffectAllowed(ExternalEffect.FiscalAuthority);
    await this.assertPublic(endpoint);

    const send = async (token: string | null): Promise<ReceptionAnswer> => {
      const form = new FormData();
      form.append('xml', Buffer.from(signedXml, 'utf8'), { filename: fileName, contentType: 'text/xml' });
      const response = await this.request({
        method: 'POST',
        url: endpoint,
        data: form,
        headers: { ...form.getHeaders(), Accept: '*/*', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      });
      return { status: response.status, body: response.body, endpoint };
    };

    let token = authBase ? await this.token(organizationId, authBase, certificate) : null;
    try {
      return await send(token);
    } catch (error) {
      // Refused for its credentials: the token expired early, or the service did not say it wanted
      // one. One fresh handshake, where there is somewhere to make it.
      if (error instanceof CounterpartyServiceError && error.reason === 'refused' && /^HTTP 40[13]\b/.test(error.detail) && authBase) {
        this.tokens.delete(tokenKey(organizationId, authBase));
        token = await this.token(organizationId, authBase, certificate);
        return send(token);
      }
      throw error;
    }
  }

  /** The bearer token for a receptor's authentication service, from the cache or a fresh handshake. */
  private async token(organizationId: string, authBase: string, certificate: LoadedCertificate): Promise<string> {
    const key = tokenKey(organizationId, authBase);
    const held = this.tokens.get(key);
    if (held && held.expiresAt - DgiiCounterpartyClient.EXPIRY_SKEW_MS > Date.now()) return held.token;

    const seedUrl = serviceUrl(authBase, RECEPTOR_PATHS.seed);
    const validateUrl = serviceUrl(authBase, RECEPTOR_PATHS.validateCertificate);
    await this.assertPublic(seedUrl);
    await this.assertPublic(validateUrl);

    let seed: string;
    try {
      seed = (await this.request({ method: 'GET', url: seedUrl, headers: { Accept: 'application/xml' } })).body;
    } catch (error) {
      throw asAuthenticationFailure(error);
    }
    const root = rootElementOf(seed);
    if (!root) throw new CounterpartyServiceError('authentication_failed', 'the seed is not XML', true);
    const signed = this.signer.sign(seed, certificate, root);

    const form = new FormData();
    form.append('xml', Buffer.from(signed, 'utf8'), { filename: 'semilla.xml', contentType: 'text/xml' });
    let answer: string;
    try {
      answer = (
        await this.request({
          method: 'POST',
          url: validateUrl,
          data: form,
          headers: { ...form.getHeaders(), Accept: 'application/json' },
        })
      ).body;
    } catch (error) {
      throw asAuthenticationFailure(error);
    }
    const parsed = tokenOf(answer);
    if (!parsed) throw new CounterpartyServiceError('authentication_failed', 'no token in the answer', true);
    this.tokens.set(key, parsed);
    return parsed.token;
  }

  private async assertPublic(url: string): Promise<void> {
    const rejection: EndpointRejection | null = await checkPublicHttpsEndpoint(url);
    if (rejection) {
      // Not retryable as such: a bad address stays bad until the buyer corrects its registration,
      // which a later directory answer would bring.
      throw new CounterpartyServiceError('endpoint_refused', `${rejection} (${safeHost(url)})`, rejection === 'host_unresolvable');
    }
  }

  /** One HTTP exchange through the guarded agent; non-2xx answers become `refused`, with their body. */
  private async request(options: AxiosRequestConfig): Promise<{ status: number; body: string }> {
    try {
      const response = await axios.request<string>({
        ...options,
        timeout: this.config.httpTimeoutMs,
        httpsAgent: this.agent,
        proxy: false,
        maxRedirects: 0,
        maxContentLength: MAX_ANSWER_BYTES,
        maxBodyLength: 2 * 1024 * 1024,
        responseType: 'text',
        transformResponse: (raw) => raw,
        validateStatus: (status) => status >= 200 && status < 300,
      });
      return { status: response.status, body: typeof response.data === 'string' ? response.data : String(response.data ?? '') };
    } catch (error) {
      const ax = error as AxiosError<string>;
      if (ax?.response) {
        const status = ax.response.status;
        const body = typeof ax.response.data === 'string' ? ax.response.data : '';
        // A 4xx is the service's answer about this document; 408/429 and 5xx are about the service.
        const retryable = status >= 500 || status === 408 || status === 429 || status === 401 || status === 403;
        throw new CounterpartyServiceError('refused', `HTTP ${status}`, retryable, body);
      }
      const detail = ax?.code || (error as Error)?.message || 'unknown error';
      this.logger.warn(`Servicio del receptor ${safeHost(String(options.url))} inaccesible: ${detail}`);
      throw new CounterpartyServiceError('unreachable', detail, true);
    }
  }
}

/** `{host}{path}`, unless the registered host already names the resource. */
export function serviceUrl(base: string, path: string): string {
  const trimmed = base.trim().replace(/\/+$/, '');
  return trimmed.toLowerCase().endsWith(path.toLowerCase()) ? trimmed : `${trimmed}${path}`;
}

/** The token and its expiry, from the JSON or the XML form of `validacioncertificado`'s answer. */
export function tokenOf(body: string): ReceptorToken | null {
  let token: string | null = null;
  let expira: string | null = null;
  const trimmed = (body ?? '').trim();
  if (trimmed.startsWith('{')) {
    try {
      const data = JSON.parse(trimmed) as Record<string, unknown>;
      const lower = Object.fromEntries(Object.entries(data).map(([k, v]) => [k.toLowerCase(), v]));
      token = typeof lower['token'] === 'string' ? (lower['token'] as string) : null;
      expira = typeof lower['expira'] === 'string' ? (lower['expira'] as string) : null;
    } catch {
      return null;
    }
  } else {
    token = /<token>\s*([^<]+?)\s*<\/token>/i.exec(trimmed)?.[1] ?? null;
    expira = /<expira>\s*([^<]+?)\s*<\/expira>/i.exec(trimmed)?.[1] ?? null;
  }
  if (!token) return null;
  const parsed = expira ? Date.parse(expira) : NaN;
  return { token, expiresAt: Number.isFinite(parsed) ? parsed : Date.now() + DEFAULT_TOKEN_MS };
}

/** The local name of the document's root element, as the seed's service wrote it. */
export function rootElementOf(xml: string): string | null {
  // Read by a parser, not by stripping markup with patterns: a pattern can be fooled by nested or
  // unterminated comments, a parser cannot.
  if (declaresDocumentType(xml ?? '')) return null;
  let failed = false;
  const doc = new DOMParser({ errorHandler: { warning: () => undefined, error: () => (failed = true), fatalError: () => (failed = true) } }).parseFromString(
    (xml ?? '').replace(/^\uFEFF/, ''),
    'text/xml',
  );
  const root = doc?.documentElement;
  if (failed || !root || root.nodeName === 'parsererror') return null;
  return root.localName ?? root.nodeName.replace(/^.*:/, '');
}

function asAuthenticationFailure(error: unknown): CounterpartyServiceError {
  if (error instanceof CounterpartyServiceError) {
    return new CounterpartyServiceError('authentication_failed', error.detail, error.retryable || error.reason === 'refused', error.body);
  }
  return new CounterpartyServiceError('authentication_failed', (error as Error)?.message ?? 'unknown error', true);
}

function tokenKey(organizationId: string, authBase: string): string {
  return `${organizationId}|${authBase.trim().toLowerCase()}`;
}

function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return 'invalid-url';
  }
}
