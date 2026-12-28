import { Injectable, Logger } from '@nestjs/common';
import axios, { AxiosError } from 'axios';
import FormData from 'form-data';
import { DgiiConfigService } from './dgii-config.service';
import { ExternalEffectDisabledError } from '../../../config/external-effects';
import { DgiiCredentialsRefusedError, dgiiMessages, isCredentialRefusal, isHtmlBody } from './dgii-error-message';
import { DGII_HTTPS_AGENT } from './dgii-http';
import { DgiiTransportError, deliveryOf } from './dgii-delivery';
import { FiscalDelivery } from '../../entities/fiscal-submission-attempt.entity';
import { AuthorityServiceNotOfferedError } from '../fiscal-regime.types';
import { DgiiEndpoints, DgiiEnvironment } from './dgii-endpoints';
import { asksToSendAgain, commercialApprovalEstado, rangeVoidEstado } from './dgii-event-answers';

/** «Consulta de estado e-CF» is not published in the company's environment (R-21). */
export const ECF_VALIDITY_NOT_OFFERED = 'einvoicing.do.ecf_validity_not_offered_in_environment';
/** «Anulación de rangos» is not published in the company's environment (R-21). */
export const RANGE_VOID_NOT_OFFERED = 'einvoicing.do.range_void_not_offered_in_environment';

/** The services the DGII publishes in some environments only. */
type EnvironmentBoundService = 'ecfValidity' | 'voidRange';
const NOT_OFFERED: Record<EnvironmentBoundService, string> = {
  ecfValidity: ECF_VALIDITY_NOT_OFFERED,
  voidRange: RANGE_VOID_NOT_OFFERED,
};

/** Whether the DGII answers that it does not have what was asked for, in the wordings its lookups use. */
export const saysNotFound = (text: string): boolean => /no\s+(?:fue\s+)?encontrad/i.test(text);

/**
 * The verdict `queryConsumoSummary` returns when the DGII answered that it holds no summary for the
 * e-NCF and security code: a conclusive «nothing», unlike an answer without a verdict.
 */
export const CONSUMO_SUMMARY_NOT_FOUND = 'NoEncontrado';

export interface DgiiReceptionResult {
  trackId?: string;
  estado?: string;
  /** `secuenciaUtilizada`: whether the e-NCF was spent; null where the answer did not say. */
  secuenciaUtilizada?: boolean | null;
  mensajes: string[];
  raw: unknown;
}

/**
 * The DGII's `secuenciaUtilizada` (*Descripción Técnica de Servicios*: consulta de resultado,
 * consulta RFCE, recepción FC): `false` on a rejection means the e-NCF was not consumed and may
 * carry the corrected document. Read as the DGII has written it — a boolean, or the words `true` /
 * `false` — and null for anything else, which the product treats as spent.
 */
export function sequenceConsumedOf(data: unknown): boolean | null {
  if (!data || typeof data !== 'object') return null;
  const record = data as Record<string, unknown>;
  const value = record['secuenciaUtilizada'] ?? record['SecuenciaUtilizada'] ?? record['secuenciautilizada'];
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const word = value.trim().toLowerCase();
    if (word === 'true') return true;
    if (word === 'false') return false;
  }
  return null;
}

/** The fields of a DGII answer this transport reads, in the spellings the DGII has used. */
interface DgiiAnswer {
  trackId?: string;
  TrackId?: string;
  trackID?: string;
  estado?: string;
  Estado?: string;
}

export interface DgiiStatusResult {
  estado: string;
  secuenciaUtilizada?: boolean | null;
  mensajes: string[];
  raw: unknown;
}

/** «Consulta de estado e-CF»: `codigo` 0 no encontrado, 1 aceptado, 2 rechazado (and 4, condicional, for E32). */
export interface DgiiEcfValidity {
  codigo: number | null;
  estado: string | null;
  montoTotal: number | null;
  raw: unknown;
}

export interface DgiiTrackIdEntry {
  trackId: string;
  estado?: string;
  fecha?: string;
}

/**
 * Transmits signed e-CF to the DGII and polls the resulting verdict.
 *
 * Two reception services (*Descripción Técnica Servicios DGII*): {@link sendEcf} posts a full
 * e-CF — every type, and an E32 of RD$250,000 or more — to «Recepción de e-CF», which answers with
 * a trackId to poll; {@link sendConsumoSummary} posts the RFCE of a smaller E32 to the consumo host,
 * which answers with its verdict at once. Choosing between them is the adapter's business: it is
 * the one that knows the document's total.
 *
 * Files are named as the service description asks, RNC + e-NCF (`101672919E320000000001.xml`).
 *
 * All calls carry the bearer token the caller's `DgiiSession` presents; a 401 comes back as a
 * `DgiiTransportError` with `httpStatus` 401, which the session answers by renewing the token and
 * repeating the call. Network and HTTP failures surface as `DgiiTransportError` (a
 * `ServiceUnavailableError`) carrying what is known of their delivery, so the orchestrator can tell
 * a contingency from an uncertain outcome rather than marking a document failed because a socket
 * timed out.
 */
@Injectable()
export class DgiiTransportService {
  private readonly logger = new Logger(DgiiTransportService.name);

  constructor(private readonly config: DgiiConfigService) {}

  /** Submit a signed e-CF to «Recepción de e-CF» and return the DGII trackId. */
  async sendEcf(
    organizationId: string,
    token: string,
    signedXml: string,
    rncEmisor: string,
    eNcf: string,
  ): Promise<DgiiReceptionResult> {
    let endpoint: string;
    try {
      endpoint = (await this.config.transmissionEndpointsFor(organizationId)).reception;
    } catch (err) {
      throw this.transportError(organizationId, 'transmitir el e-CF', err);
    }
    return this.post(organizationId, endpoint, token, signedXml, `${rncEmisor}${eNcf}.xml`, 'transmitir el e-CF', (data) => ({
      trackId: data?.trackId ?? data?.TrackId ?? data?.trackID,
      estado: data?.estado ?? data?.Estado,
    }));
  }

  /**
   * Submit the signed RFCE of an E32 below RD$250,000 to the consumo reception service.
   *
   * There is no trackId: the answer carries the verdict itself (`estado`), plus `secuenciaUtilizada`
   * — whether a rejected summary still consumed its e-NCF.
   */
  async sendConsumoSummary(
    organizationId: string,
    token: string,
    signedRfce: string,
    rncEmisor: string,
    eNcf: string,
  ): Promise<DgiiReceptionResult> {
    let endpoint: string;
    try {
      endpoint = (await this.config.transmissionEndpointsFor(organizationId)).receptionConsumo;
    } catch (err) {
      throw this.transportError(organizationId, 'transmitir el resumen de factura de consumo', err);
    }
    return this.post(organizationId, endpoint, token, signedRfce, `${rncEmisor}${eNcf}.xml`, 'transmitir el resumen de factura de consumo', (data) => ({
      estado: data?.estado ?? data?.Estado,
    }));
  }

  /** The verdict on a summary already sent, by RNC, e-NCF and código de seguridad (`consultarfce`). */
  async queryConsumoSummary(
    organizationId: string,
    token: string,
    rncEmisor: string,
    eNcf: string,
    codigoSeguridad: string,
  ): Promise<DgiiStatusResult> {
    try {
      const { data } = await axios.get((await this.config.transmissionEndpointsFor(organizationId)).consumoSummaryStatus, {
        timeout: this.config.httpTimeoutMs,
        httpsAgent: DGII_HTTPS_AGENT,
        params: { RNC_Emisor: rncEmisor, ENCF: eNcf, Cod_Seguridad_eCF: codigoSeguridad },
        headers: { Authorization: `Bearer ${token}` },
      });
      return {
        estado: data?.estado ?? data?.Estado ?? 'EnProceso',
        secuenciaUtilizada: sequenceConsumedOf(data),
        mensajes: this.extractMessages(data),
        raw: data,
      };
    } catch (err) {
      // «Not found» is an answer — the DGII holds no summary for this e-NCF and code — not a failure
      // of the service (the same shape as `queryTrackIds`).
      const ax = err as AxiosError;
      if ((ax?.response?.status === 400 || ax?.response?.status === 404) && dgiiMessages(ax.response.data).some(saysNotFound)) {
        return { estado: CONSUMO_SUMMARY_NOT_FOUND, secuenciaUtilizada: null, mensajes: dgiiMessages(ax.response.data), raw: ax.response.data };
      }
      throw this.transportError(organizationId, 'consultar el resumen de factura de consumo', err);
    }
  }

  /**
   * One multipart POST of a signed document. A 4xx from the DGII is a verdict about the document,
   * not an outage: it comes back as `Rechazado` so the orchestrator records a rejection instead of
   * retrying a document that will never pass. Except 401, which refuses the token (see
   * `transportError`), and 408 / 429, which are the DGII's own load.
   */
  private async post(
    organizationId: string,
    endpoint: string,
    token: string,
    signedXml: string,
    filename: string,
    action: string,
    read: (data: DgiiAnswer | undefined) => Pick<DgiiReceptionResult, 'trackId' | 'estado'>,
  ): Promise<DgiiReceptionResult> {
    const form = new FormData();
    form.append('xml', Buffer.from(signedXml, 'utf8'), { filename, contentType: 'text/xml' });
    try {
      const { data } = await axios.post<DgiiAnswer>(endpoint, form, {
        timeout: this.config.httpTimeoutMs,
        httpsAgent: DGII_HTTPS_AGENT,
        headers: { ...form.getHeaders(), Authorization: `Bearer ${token}` },
        maxBodyLength: Infinity,
      });
      return { ...read(data), secuenciaUtilizada: sequenceConsumedOf(data), mensajes: this.extractMessages(data), raw: data };
    } catch (err) {
      const refusal = this.refusalIn(err);
      if (refusal) return { ...refusal, secuenciaUtilizada: sequenceConsumedOf(refusal.raw) };
      throw this.transportError(organizationId, action, err);
    }
  }

  /**
   * The DGII's refusal in a failed exchange, or null when the failure says nothing about what was
   * sent: a 4xx that carries its own words is a verdict, not an outage.
   *
   * 401 is about the token, not the document: it expired early or was revoked. Recording it as a
   * rejection marked a valid comprobante as refused for good. 408 and 429 are the DGII's own load.
   */
  private refusalIn(err: unknown): DgiiReceptionResult | null {
    const response = (err as AxiosError)?.response;
    const status = response?.status;
    if (!status || status < 400 || status >= 500 || status === 401 || status === 408 || status === 429) return null;
    const mensajes = this.extractMessages(response.data);
    // A refusal of the credentials is not a verdict on this document: recorded as a rejection, a
    // valid comprobante would have been taken for void.
    if (isCredentialRefusal(mensajes)) throw new DgiiCredentialsRefusedError(mensajes);
    // Only the DGII's own words are its verdict. A gateway's HTML page, or a 4xx with nothing in
    // it, says the request did not reach the service that judges documents: retried, not recorded
    // as the comprobante being refused.
    if (mensajes.length === 0 || isHtmlBody(response.data)) return null;
    return { estado: 'Rechazado', mensajes, raw: response.data ?? { status } };
  }

  /** Poll the final verdict for a trackId. */
  async queryStatus(organizationId: string, token: string, trackId: string): Promise<DgiiStatusResult> {
    try {
      const { data } = await axios.get((await this.config.transmissionEndpointsFor(organizationId)).status, {
        timeout: this.config.httpTimeoutMs,
        httpsAgent: DGII_HTTPS_AGENT,
        params: { trackId },
        headers: { Authorization: `Bearer ${token}` },
      });
      return {
        estado: data?.estado ?? data?.Estado ?? 'EnProceso',
        secuenciaUtilizada: sequenceConsumedOf(data),
        mensajes: this.extractMessages(data),
        raw: data,
      };
    } catch (err) {
      throw this.transportError(organizationId, 'consultar el estado del e-CF', err);
    }
  }

  /**
   * Whether the DGII publishes this service for the company's environment, and which environment
   * that is (R-21): asked before anything is closed or signed for a service that would not answer.
   * Sends nothing, so it is not guarded as a call to the authority.
   */
  async offers(organizationId: string, service: EnvironmentBoundService): Promise<{ offered: boolean; environment: DgiiEnvironment }> {
    const endpoints = await this.config.endpointsFor(organizationId);
    return { offered: Boolean(endpoints[service]), environment: endpoints.environment };
  }

  /**
   * The address of a service the DGII may not publish in the company's environment: refused as not
   * offered before anything is sent, never asked at an address that answers 404 (R-21).
   */
  private async offeredEndpoint(organizationId: string, service: EnvironmentBoundService, action: string): Promise<string> {
    let endpoints: DgiiEndpoints;
    try {
      endpoints = await this.config.transmissionEndpointsFor(organizationId);
    } catch (err) {
      throw this.transportError(organizationId, action, err);
    }
    const endpoint = endpoints[service];
    if (!endpoint) throw new AuthorityServiceNotOfferedError(NOT_OFFERED[service], endpoints.environment);
    return endpoint;
  }

  /** Whether the DGII holds a comprobante, issued by anyone, as valid (H-04). */
  async queryEcfValidity(
    organizationId: string,
    token: string,
    query: { rncEmisor: string; eNcf: string; rncComprador?: string | null; securityCode?: string | null },
  ): Promise<DgiiEcfValidity> {
    const endpoint = await this.offeredEndpoint(organizationId, 'ecfValidity', 'consultar la validez del e-CF recibido');
    try {
      const { data } = await axios.get(endpoint, {
        timeout: this.config.httpTimeoutMs,
        httpsAgent: DGII_HTTPS_AGENT,
        params: {
          rncemisor: query.rncEmisor,
          ncfelectronico: query.eNcf,
          ...(query.rncComprador ? { rnccomprador: query.rncComprador } : {}),
          ...(query.securityCode ? { codigoseguridad: query.securityCode } : {}),
        },
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      });
      const codigo = Number(data?.codigo ?? data?.Codigo);
      const total = Number(data?.montoTotal ?? data?.MontoTotal);
      return {
        codigo: Number.isFinite(codigo) ? codigo : null,
        estado: (data?.estado ?? data?.Estado ?? null) as string | null,
        montoTotal: Number.isFinite(total) ? total : null,
        raw: data,
      };
    } catch (err) {
      throw this.transportError(organizationId, 'consultar la validez del e-CF recibido', err);
    }
  }

  /**
   * TrackIds already registered for an e-NCF.
   *
   * This is the idempotency check: before re-transmitting a document after a timeout, ask whether
   * the DGII already has it. Without it a retry can submit the same comprobante twice, and the
   * endpoint was resolved in configuration but never called.
   *
   * Three answers, kept apart because they lead to different actions:
   * - a list (possibly empty): the DGII answered — what it holds for this e-NCF, or nothing;
   * - `null`: the environment publishes no such service (certification), so nobody can be asked;
   * - a thrown error: the question could not be put (outage, refused token, refused credentials).
   *   The caller must not read that as «nothing received» (audit 2026-12-13, H-02).
   */
  async queryTrackIds(organizationId: string, token: string, rncEmisor: string, eNcf: string): Promise<DgiiTrackIdEntry[] | null> {
    let endpoint: string | null;
    try {
      endpoint = (await this.config.transmissionEndpointsFor(organizationId)).trackIds;
    } catch (err) {
      throw this.transportError(organizationId, 'consultar los trackIds del e-NCF', err);
    }
    if (!endpoint) return null;
    try {
      const { data } = await axios.get(endpoint, {
        timeout: this.config.httpTimeoutMs,
        httpsAgent: DGII_HTTPS_AGENT,
        params: { RncEmisor: rncEmisor, Encf: eNcf },
        headers: { Authorization: `Bearer ${token}` },
      });
      const rows = Array.isArray(data) ? data : (data?.trackIds ?? data?.TrackIds ?? []);
      if (!Array.isArray(rows)) return [];
      return rows
        .map((row: Record<string, unknown>) => ({
          trackId: String(row?.['trackId'] ?? row?.['TrackId'] ?? ''),
          estado: (row?.['estado'] ?? row?.['Estado']) as string | undefined,
          fecha: (row?.['fechaRecepcion'] ?? row?.['FechaRecepcion']) as string | undefined,
        }))
        .filter((row) => row.trackId);
    } catch (err) {
      // An e-NCF the DGII has no trackId for is answered with HTTP 400 and
      // `{ codigo: 0, estado: 'TrackId no encontrado.' }`, not with an empty list. That is an
      // answer — nothing received — not a failure of the service.
      const ax = err as AxiosError;
      if (ax?.response?.status === 400 && dgiiMessages(ax.response.data).some(saysNotFound)) return [];
      throw this.transportError(organizationId, 'consultar los trackIds del e-NCF', err);
    }
  }

  /**
   * Send the DGII its copy of a commercial approval or rejection of a comprobante received from a
   * supplier. A refusal comes back as `Rechazado`; an answer that asks for the message again is a
   * service that could not process it, retried like an outage.
   */
  async sendCommercialApproval(
    organizationId: string,
    token: string,
    signedXml: string,
    rncComprador: string,
    eNcf: string,
  ): Promise<DgiiReceptionResult> {
    const action = 'enviar la aprobación comercial';
    let endpoint: string;
    try {
      endpoint = (await this.config.transmissionEndpointsFor(organizationId)).commercialApproval;
    } catch (err) {
      throw this.transportError(organizationId, action, err);
    }
    // «Formato Aprobación Comercial: RNCComprador + e-NCF» (*Descripción Técnica Emisores
    // Electrónicos*, «Nombre de los Archivos XML»).
    const result = await this.declare(organizationId, endpoint, token, signedXml, `${rncComprador}${eNcf}.xml`, action, commercialApprovalEstado);
    if (asksToSendAgain(result.mensajes)) {
      throw new DgiiTransportError('einvoicing.do.authority_asks_to_send_again', FiscalDelivery.NOT_DELIVERED, null, result.mensajes.join(' · '));
    }
    return result;
  }

  /**
   * Declare a stretch of an authorized range as annulled.
   *
   * A fiscal number that was assigned and will never be used has to be declared, or the DGII sees a
   * gap in the taxpayer's sequence. There was no way to do this at all.
   */
  async voidSequenceRange(organizationId: string, token: string, signedXml: string): Promise<DgiiReceptionResult> {
    const action = 'anular el rango de e-NCF';
    const endpoint = await this.offeredEndpoint(organizationId, 'voidRange', action);
    return this.declare(organizationId, endpoint, token, signedXml, 'anulacion.xml', action, rangeVoidEstado);
  }

  /** One multipart POST of a signed declaration about documents, answered at once. */
  private async declare(
    organizationId: string,
    endpoint: string,
    token: string,
    signedXml: string,
    filename: string,
    action: string,
    estadoOf: (answer: unknown) => string | undefined,
  ): Promise<DgiiReceptionResult> {
    const form = new FormData();
    form.append('xml', Buffer.from(signedXml, 'utf8'), { filename, contentType: 'text/xml' });
    try {
      const { data } = await axios.post(endpoint, form, {
        timeout: this.config.httpTimeoutMs,
        httpsAgent: DGII_HTTPS_AGENT,
        headers: { ...form.getHeaders(), Accept: 'application/json', Authorization: `Bearer ${token}` },
      });
      return { trackId: data?.trackId ?? data?.TrackId, estado: estadoOf(data), mensajes: this.extractMessages(data), raw: data };
    } catch (err) {
      const refusal = this.refusalIn(err);
      if (refusal) return refusal;
      throw this.transportError(organizationId, action, err);
    }
  }

  private extractMessages(data: unknown): string[] {
    return dgiiMessages(data);
  }

  /**
   * What a failed exchange becomes. Every failure carries what is known of its delivery
   * (`deliveryOf`): whether the request may have reached the DGII is what decides, upstream, between
   * sending again and reconciling first (audit 2026-12-13, H-02).
   */
  private transportError(organizationId: string, action: string, err: unknown): DgiiTransportError | DgiiCredentialsRefusedError {
    const ax = err as AxiosError;
    const status = ax?.response?.status ?? null;
    // Refused by the external-effects switch: nothing left this process. It surfaces as "not
    // transmitted, retry later" — the same state as an outage — never as a DGII verdict.
    if (err instanceof ExternalEffectDisabledError) {
      this.logger.warn(`No se intentó ${action}: la comunicación con autoridades fiscales está desactivada en este proceso (EXTERNAL_EFFECTS).`);
      return new DgiiTransportError('einvoicing.transport.authority_not_contacted', FiscalDelivery.NOT_DELIVERED, null, 'external effects disabled');
    }
    if (status === 401) {
      // The DGII refused the bearer token, not the document. The caller's `DgiiSession` drops it,
      // shakes hands again and repeats the request (QA-19); dropping it here, in the background,
      // raced the renewal and could delete the fresh token from the shared cache.
      this.logger.warn({ event: 'dgii_token_rejected', organizationId }, `La DGII rechazó el token al ${action}; se renueva y se repite la petición.`);
      return new DgiiTransportError('einvoicing.transport.authority_token_rejected', FiscalDelivery.NOT_DELIVERED, 401, 'HTTP 401');
    }
    const said = ax?.response ? this.extractMessages(ax.response.data) : [];
    if (ax?.response && status !== null && status >= 400 && status < 500 && isCredentialRefusal(said)) {
      this.logger.warn({ event: 'dgii_credentials_refused', organizationId }, `La DGII rechazó las credenciales al ${action}: ${said.join(' · ')}`);
      return new DgiiCredentialsRefusedError(said);
    }
    const detail = ax?.response
      ? `HTTP ${status}${said.length ? ` — ${said.join(' · ')}` : ''}`
      : ax?.code || (err as Error)?.message || 'error';
    const delivery = deliveryOf(err);
    // The detail is for whoever reads the log. What the reader is told is that the authority could
    // not be reached, which is the only part of this they can act on: the outbox retries it.
    this.logger.error({ event: 'dgii_exchange_failed', organizationId, delivery, httpStatus: status }, `Fallo al ${action} ante la DGII: ${detail}`);
    return new DgiiTransportError('einvoicing.transport.authority_unreachable', delivery, status, detail);
  }
}
