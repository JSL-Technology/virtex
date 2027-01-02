import { Injectable, Logger } from '@nestjs/common';
import axios, { AxiosResponse } from 'axios';
import { ExternalEffectDisabledError } from '../../../config/external-effects';
import { FiscalDelivery } from '../../entities/fiscal-submission-attempt.entity';
import { deliveryOf } from '../authority-delivery';
import type { IssuedToken } from '../authority-token-broker';
import { SiiConfigService } from './sii-config.service';
import { SiiEndpoints, SiiSoapService } from './sii-endpoints';
import {
  SiiCredentialsRefusedError,
  SiiTokenRefusedError,
  SiiTransportError,
} from './sii-errors';
import { SII_HTTPS_AGENT } from './sii-http';
import {
  bodyField,
  decodedBody,
  SiiAnswer,
  siiAnswer,
  soapRequest,
  soapReturn,
} from './sii-soap';
import {
  readReception,
  SiiReception,
  SiiUploadForm,
  uploadRequest,
} from './sii-upload';
import { siiRutParts as rutParts } from './sii-rut';

/**
 * How long a token is presented after it was issued. The SII: «El token tiene un TTL (Time to Live)
 * de 1 hora, tiempo que se renueva automáticamente cada vez que se usa» (recomendaciones de
 * seguridad). The renewal on use is not relied on — nothing says a failed request renews it — so a
 * token counts from its issue; the broker renews it `EXPIRY_SKEW_MS` before the hour.
 */
export const SII_TOKEN_TTL_MS = 60 * 60_000;

/**
 * GetTokenFromSeed's states that refuse the CREDENTIALS, not the request (*Autenticación automática*,
 * 5.2.2): 05 the signature does not verify, 21 the key is not the certificate's, -3 authentication
 * refused, -07 the person is not registered to authenticate with a certificate.
 */
const CREDENTIAL_REFUSALS = new Set(['05', '21', '-3', '-03', '-07', '-7']);
/** States that say the signed seed this process sent was not well formed: a defect to look at, never repeated blind. */
const REQUEST_DEFECTS = new Set(['01', '02', '03', '04', '06', '11']);
/** QueryEstUp and QueryEstDte: the cookie, the token inactive, the token unknown. */
const TOKEN_REFUSALS = new Set(['001', '002', '003']);

/** The state of an envío, by its TRACKID (`QueryEstUp`). */
export interface SiiUploadState {
  estado: string;
  glosa: string | null;
  errCode: string | null;
  /** The counts of an envío processed (EPR), summed over its document types; null before then. */
  counts: {
    informados: number;
    aceptados: number;
    rechazados: number;
    reparos: number;
  } | null;
  raw: string;
}

/** What the SII holds for one DTE (`QueryEstDte`). */
export interface SiiDocumentState {
  estado: string;
  glosa: string | null;
  errCode: string | null;
  glosaErr: string | null;
  raw: string;
}

export interface SiiDocumentQuery {
  /** Who asks: the person whose certificate obtained the token. */
  consultantRut: string;
  companyRut: string;
  buyerRut: string;
  documentType: string;
  folio: number;
  /** `YYYY-MM-DD`, the DTE's `FchEmis`; sent as the SII asks, `DDMMAAAA`. */
  issueDate: string;
  /** The DTE's `MntTotal`, whole pesos. */
  total: number;
}

/**
 * The SII's services, as HTTP (F-48): the seed and the token of the authentication, the upload of an
 * envío, and the two status queries. Each answer is read for what it says; none is turned into a
 * verdict here — that is the adapter's — except the ones that say nothing about the document: a
 * token refused (the session renews it) and credentials refused (the exchange stops).
 *
 * The token is never logged, never put in an error, and goes only in the one place each service
 * reads it: the `TOKEN` cookie of the upload, the `Token` parameter of a query.
 */
@Injectable()
export class SiiTransportService {
  private readonly logger = new Logger(SiiTransportService.name);

  constructor(private readonly config: SiiConfigService) {}

  /** CrSeed.getSeed: the seed to sign. States 00 OK; -1 and -2, the SII's own failures. */
  async seed(organizationId: string): Promise<string> {
    const answer = await this.soap(organizationId, 'seed', 'getSeed', []);
    const estado = answer.header['ESTADO'] ?? '';
    const seed = bodyField(answer, 'SEMILLA');
    if (estado !== '00' || !seed || !/^\d{1,20}$/.test(seed)) {
      throw this.unreachable(
        'get the seed',
        `ESTADO ${estado || '—'}${answer.header['GLOSA'] ? ` ${answer.header['GLOSA']}` : ''}`,
      );
    }
    return seed;
  }

  /** GetTokenFromSeed.getToken: the signed seed for a token. */
  async token(
    organizationId: string,
    signedSeed: string,
  ): Promise<IssuedToken> {
    const answer = await this.soap(organizationId, 'token', 'getToken', [
      ['pszXml', signedSeed],
    ]);
    const estado = answer.header['ESTADO'] ?? '';
    const glosa = answer.header['GLOSA']?.trim() || null;
    if (estado === '00') {
      const token = bodyField(answer, 'TOKEN');
      // A cookie value (RFC 6265 cookie-octet): a token that is not one would break the header it goes in.
      if (
        !token ||
        !/^[\x21\x23-\x2B\x2D-\x3A\x3C-\x5B\x5D-\x7E]{1,128}$/.test(token)
      ) {
        throw this.unreachable(
          'obtain a token',
          'ESTADO 00 without a usable TOKEN',
        );
      }
      return { token, expiresAt: Date.now() + SII_TOKEN_TTL_MS };
    }
    const words = [glosa ?? estado];
    if (CREDENTIAL_REFUSALS.has(estado)) {
      this.logger.warn(
        { event: 'sii_credentials_refused', estado },
        `The SII refused the credentials: ${words.join(' · ')}`,
      );
      throw new SiiCredentialsRefusedError(words);
    }
    if (REQUEST_DEFECTS.has(estado)) {
      // The signed seed this process wrote was refused as malformed: a defect here, not at the SII.
      this.logger.error(
        { event: 'sii_token_request_refused', estado },
        `The SII refused the signed seed as malformed: ${words.join(' · ')}`,
      );
      throw new SiiTransportError(
        'einvoicing.cl.authentication_request_refused',
        FiscalDelivery.NOT_DELIVERED,
        null,
        `ESTADO ${estado}`,
      );
    }
    throw this.unreachable(
      'obtain a token',
      `ESTADO ${estado || '—'}${glosa ? ` ${glosa}` : ''}`,
    );
  }

  /**
   * DTEUpload: the envío, answered with its RECEPCIONDTE. STATUS 5 is the token refused
   * (`SiiTokenRefusedError`); every other status is the adapter's to read.
   *
   * Thrown, with its delivery: a failure before the SII answered (`deliveryOf`: a connection never
   * made is NOT_DELIVERED, a timeout or a 5xx UNKNOWN), or an answer that is no receipt (UNKNOWN: the
   * SII may have stored the file).
   */
  async upload(
    organizationId: string,
    token: string,
    form: SiiUploadForm,
  ): Promise<SiiReception & { raw: string; httpStatus: number }> {
    const endpoints = await this.endpoints(organizationId, 'send an envío');
    const request = uploadRequest(form);
    let response: AxiosResponse<ArrayBuffer>;
    try {
      response = await axios.post<ArrayBuffer>(endpoints.upload, request.body, {
        timeout: this.config.httpTimeoutMs,
        httpsAgent: SII_HTTPS_AGENT,
        responseType: 'arraybuffer',
        maxRedirects: 0,
        validateStatus: () => true,
        headers: {
          'Content-Type': request.contentType,
          // `PROG 1.0` is what makes the SII answer with XML (*Envío automático*, figure 2.3).
          'User-Agent': 'Mozilla/4.0 (compatible; PROG 1.0; Virtex)',
          Referer: new URL(endpoints.upload).origin + '/',
          Cookie: `TOKEN=${token}`,
          'Cache-Control': 'no-cache',
        },
      });
    } catch (error) {
      throw this.failed('send an envío', error, deliveryOf(error));
    }
    const raw = decodedBody(
      Buffer.from(response.data),
      response.headers['content-type'] as string | undefined,
    );
    if (response.status < 200 || response.status >= 300) {
      throw new SiiTransportError(
        'einvoicing.transport.authority_unreachable',
        deliveryOf({ response: { status: response.status } }),
        response.status,
        `HTTP ${response.status}`,
      );
    }
    let reception: SiiReception;
    try {
      reception = readReception(raw);
    } catch (error) {
      // An answer that is no receipt: the SII may have stored the file, or not. Never resent blind.
      throw new SiiTransportError(
        'einvoicing.transport.authority_unreachable',
        FiscalDelivery.UNKNOWN,
        response.status,
        (error as Error).message,
      );
    }
    if (reception.status === 5)
      throw new SiiTokenRefusedError('DTEUpload STATUS 5');
    return { ...reception, raw, httpStatus: response.status };
  }

  /** QueryEstUp.getEstUp: the state of an envío, by the TRACKID its upload was given. */
  async uploadStatus(
    organizationId: string,
    token: string,
    query: { companyRut: string; trackId: string },
  ): Promise<SiiUploadState> {
    const [rut, dv] = rutParts(query.companyRut);
    const { answer, raw } = await this.soapWithRaw(
      organizationId,
      'uploadStatus',
      'getEstUp',
      [
        ['RutCompania', rut],
        ['DvCompania', dv],
        ['TrackId', query.trackId],
        ['Token', token],
      ],
    );
    const estado = (answer.header['ESTADO'] ?? '').trim();
    if (TOKEN_REFUSALS.has(estado))
      throw new SiiTokenRefusedError(`QueryEstUp ESTADO ${estado}`);
    return {
      estado,
      glosa: answer.header['GLOSA']?.trim() || null,
      errCode: answer.header['ERR_CODE']?.trim() || null,
      counts: estado === 'EPR' ? countsOf(answer) : null,
      raw,
    };
  }

  /** QueryEstDte.getEstDte: whether the SII holds this DTE, with these data. */
  async documentStatus(
    organizationId: string,
    token: string,
    query: SiiDocumentQuery,
  ): Promise<SiiDocumentState> {
    const [consultant, consultantDv] = rutParts(query.consultantRut);
    const [company, companyDv] = rutParts(query.companyRut);
    const [buyer, buyerDv] = rutParts(query.buyerRut);
    const date = /^(\d{4})-(\d{2})-(\d{2})$/.exec(query.issueDate);
    if (!date) throw new Error(`Not an issue date: ${query.issueDate}`);
    if (!Number.isSafeInteger(query.total) || query.total < 0)
      throw new Error(`Not a DTE total: ${query.total}`);
    const { answer, raw } = await this.soapWithRaw(
      organizationId,
      'documentStatus',
      'getEstDte',
      [
        ['RutConsultante', consultant],
        ['DvConsultante', consultantDv],
        ['RutCompania', company],
        ['DvCompania', companyDv],
        ['RutReceptor', buyer],
        ['DvReceptor', buyerDv],
        ['TipoDte', query.documentType],
        ['FolioDte', String(query.folio)],
        ['FechaEmisionDte', `${date[3]}${date[2]}${date[1]}`],
        ['MontoDte', String(query.total)],
        ['Token', token],
      ],
    );
    const estado = (answer.header['ESTADO'] ?? '').trim();
    if (TOKEN_REFUSALS.has(estado))
      throw new SiiTokenRefusedError(`QueryEstDte ESTADO ${estado}`);
    return {
      estado,
      glosa:
        (answer.header['GLOSA'] ?? answer.header['GLOSA_ESTADO'])?.trim() ||
        null,
      errCode: answer.header['ERR_CODE']?.trim() || null,
      glosaErr: answer.header['GLOSA_ERR']?.trim() || null,
      raw,
    };
  }

  private async soap(
    organizationId: string,
    service: SiiSoapService,
    operation: string,
    params: ReadonlyArray<readonly [string, string]>,
  ): Promise<SiiAnswer> {
    return (await this.soapWithRaw(organizationId, service, operation, params))
      .answer;
  }

  /**
   * One SOAP call. A query files nothing, so whatever became of it, nothing about a document left:
   * every failure here is NOT_DELIVERED, and the adapter decides what not knowing means.
   */
  private async soapWithRaw(
    organizationId: string,
    service: SiiSoapService,
    operation: string,
    params: ReadonlyArray<readonly [string, string]>,
  ): Promise<{ answer: SiiAnswer; raw: string }> {
    const endpoints = await this.endpoints(organizationId, `ask ${operation}`);
    let response: AxiosResponse<ArrayBuffer>;
    try {
      response = await axios.post<ArrayBuffer>(
        endpoints[service],
        soapRequest(endpoints.namespaces[service], operation, params),
        {
          timeout: this.config.httpTimeoutMs,
          httpsAgent: SII_HTTPS_AGENT,
          responseType: 'arraybuffer',
          maxRedirects: 0,
          validateStatus: () => true,
          headers: {
            'Content-Type': 'text/xml; charset=utf-8',
            SOAPAction: '""',
            Accept: 'text/xml',
          },
        },
      );
    } catch (error) {
      throw this.failed(
        `ask ${operation}`,
        error,
        FiscalDelivery.NOT_DELIVERED,
      );
    }
    const text = decodedBody(
      Buffer.from(response.data),
      response.headers['content-type'] as string | undefined,
    );
    try {
      // Axis answers a fault with a 500 and a SOAP body: read it for its words before the status.
      const raw = soapReturn(text, operation);
      return { answer: siiAnswer(raw), raw };
    } catch (error) {
      const detail = `HTTP ${response.status}: ${(error as Error).message}`;
      this.logger.error(
        {
          event: 'sii_answer_unreadable',
          operation,
          httpStatus: response.status,
        },
        `The SII's answer to ${operation} could not be read (${detail})`,
      );
      throw new SiiTransportError(
        'einvoicing.transport.authority_unreachable',
        FiscalDelivery.NOT_DELIVERED,
        response.status,
        detail,
      );
    }
  }

  private async endpoints(
    organizationId: string,
    action: string,
  ): Promise<SiiEndpoints> {
    try {
      return await this.config.transmissionEndpointsFor(organizationId);
    } catch (error) {
      if (error instanceof ExternalEffectDisabledError) {
        this.logger.warn(
          `Did not ${action}: this process may not talk to a fiscal authority (EXTERNAL_EFFECTS).`,
        );
        throw new SiiTransportError(
          'einvoicing.transport.authority_not_contacted',
          FiscalDelivery.NOT_DELIVERED,
          null,
          'external effects disabled',
        );
      }
      throw error;
    }
  }

  private failed(
    action: string,
    error: unknown,
    delivery: FiscalDelivery,
  ): SiiTransportError {
    const detail =
      (error as { code?: string })?.code ||
      (error as Error)?.message ||
      'unknown error';
    this.logger.error(
      { event: 'sii_exchange_failed', delivery },
      `Could not ${action} at the SII: ${detail}`,
    );
    return new SiiTransportError(
      'einvoicing.transport.authority_unreachable',
      delivery,
      null,
      detail,
    );
  }

  private unreachable(action: string, detail: string): SiiTransportError {
    this.logger.error(
      { event: 'sii_exchange_failed' },
      `Could not ${action} at the SII: ${detail}`,
    );
    return new SiiTransportError(
      'einvoicing.transport.authority_unreachable',
      FiscalDelivery.NOT_DELIVERED,
      null,
      detail,
    );
  }
}

/** The counts of an envío processed, summed over the document types its body lists. */
function countsOf(answer: SiiAnswer): SiiUploadState['counts'] {
  const counts = { informados: 0, aceptados: 0, rechazados: 0, reparos: 0 };
  const names = {
    INFORMADOS: 'informados',
    ACEPTADOS: 'aceptados',
    RECHAZADOS: 'rechazados',
    REPAROS: 'reparos',
  } as const;
  let seen = false;
  for (const [field, value] of answer.body) {
    const key = names[field as keyof typeof names];
    if (!key) continue;
    if (!/^\d+$/.test(value)) return null;
    counts[key] += Number(value);
    seen = true;
  }
  return seen ? counts : null;
}
