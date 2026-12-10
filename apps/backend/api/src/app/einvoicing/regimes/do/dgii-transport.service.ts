import { Injectable, Logger } from '@nestjs/common';
import { ServiceUnavailableError } from '../../../i18n/localized.exception';
import axios, { AxiosError } from 'axios';
import FormData from 'form-data';
import { DgiiConfigService } from './dgii-config.service';
import { ExternalEffectDisabledError } from '../../../config/external-effects';

export interface DgiiReceptionResult {
  trackId?: string;
  estado?: string;
  mensajes: string[];
  raw: unknown;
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
  mensajes: string[];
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
 * All calls carry the bearer token obtained from {@link DgiiAuthService}. Network and HTTP failures
 * surface as `ServiceUnavailableError` so the orchestrator can fall back to contingency and
 * retry, rather than marking a document permanently failed because a socket timed out.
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
      throw this.transportError('transmitir el e-CF', err);
    }
    return this.post(endpoint, token, signedXml, `${rncEmisor}${eNcf}.xml`, 'transmitir el e-CF', (data) => ({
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
      throw this.transportError('transmitir el resumen de factura de consumo', err);
    }
    return this.post(endpoint, token, signedRfce, `${rncEmisor}${eNcf}.xml`, 'transmitir el resumen de factura de consumo', (data) => ({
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
        params: { RNC_Emisor: rncEmisor, ENCF: eNcf, Cod_Seguridad_eCF: codigoSeguridad },
        headers: { Authorization: `Bearer ${token}` },
      });
      return {
        estado: data?.estado ?? data?.Estado ?? 'EnProceso',
        mensajes: this.extractMessages(data),
        raw: data,
      };
    } catch (err) {
      throw this.transportError('consultar el resumen de factura de consumo', err);
    }
  }

  /**
   * One multipart POST of a signed document. A 4xx from the DGII is a verdict about the document,
   * not an outage: it comes back as `Rechazado` so the orchestrator records a rejection instead of
   * retrying a document that will never pass.
   */
  private async post(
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
        headers: { ...form.getHeaders(), Authorization: `Bearer ${token}` },
        maxBodyLength: Infinity,
      });
      return { ...read(data), mensajes: this.extractMessages(data), raw: data };
    } catch (err) {
      const ax = err as AxiosError;
      const status = ax?.response?.status;
      if (status && status >= 400 && status < 500 && status !== 408 && status !== 429) {
        return {
          estado: 'Rechazado',
          mensajes: this.extractMessages(ax.response?.data) ?? [],
          raw: ax.response?.data ?? { status },
        };
      }
      throw this.transportError(action, err);
    }
  }

  /** Poll the final verdict for a trackId. */
  async queryStatus(organizationId: string, token: string, trackId: string): Promise<DgiiStatusResult> {
    try {
      const { data } = await axios.get((await this.config.transmissionEndpointsFor(organizationId)).status, {
        timeout: this.config.httpTimeoutMs,
        params: { trackId },
        headers: { Authorization: `Bearer ${token}` },
      });
      return {
        estado: data?.estado ?? data?.Estado ?? 'EnProceso',
        mensajes: this.extractMessages(data),
        raw: data,
      };
    } catch (err) {
      throw this.transportError('consultar el estado del e-CF', err);
    }
  }

  /**
   * TrackIds already registered for an e-NCF.
   *
   * This is the idempotency check: before re-transmitting a document after a timeout, ask whether
   * the DGII already has it. Without it a retry can submit the same comprobante twice, and the
   * endpoint was resolved in configuration but never called.
   */
  async queryTrackIds(organizationId: string, token: string, rncEmisor: string, eNcf: string): Promise<DgiiTrackIdEntry[]> {
    try {
      const { data } = await axios.get((await this.config.transmissionEndpointsFor(organizationId)).trackIds, {
        timeout: this.config.httpTimeoutMs,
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
      throw this.transportError('consultar los trackIds del e-NCF', err);
    }
  }

  /**
   * Send a commercial approval or rejection for a comprobante received from a supplier.
   *
   * Part of the e-CF cycle a receiver is required to complete: the endpoint was configured and
   * never invoked, so a tenant could neither accept nor dispute what its suppliers issued to it.
   */
  async sendCommercialApproval(organizationId: string, token: string, signedXml: string, eNcf: string): Promise<DgiiReceptionResult> {
    const form = new FormData();
    form.append('xml', Buffer.from(signedXml, 'utf8'), {
      filename: `AC_${eNcf}.xml`,
      contentType: 'application/xml',
    });

    try {
      const { data } = await axios.post((await this.config.transmissionEndpointsFor(organizationId)).commercialApproval, form, {
        timeout: this.config.httpTimeoutMs,
        headers: { ...form.getHeaders(), Authorization: `Bearer ${token}` },
      });
      return {
        trackId: data?.trackId ?? data?.TrackId,
        estado: data?.estado ?? data?.Estado,
        mensajes: this.extractMessages(data),
        raw: data,
      };
    } catch (err) {
      throw this.transportError('enviar la aprobación comercial', err);
    }
  }

  /**
   * Declare a stretch of an authorized range as annulled.
   *
   * A fiscal number that was assigned and will never be used has to be declared, or the DGII sees a
   * gap in the taxpayer's sequence. There was no way to do this at all.
   */
  async voidSequenceRange(organizationId: string, token: string, signedXml: string): Promise<DgiiReceptionResult> {
    const form = new FormData();
    form.append('xml', Buffer.from(signedXml, 'utf8'), {
      filename: 'anulacion.xml',
      contentType: 'application/xml',
    });

    try {
      const { data } = await axios.post((await this.config.transmissionEndpointsFor(organizationId)).voidRange, form, {
        timeout: this.config.httpTimeoutMs,
        headers: { ...form.getHeaders(), Authorization: `Bearer ${token}` },
      });
      return {
        trackId: data?.trackId ?? data?.TrackId,
        estado: data?.estado ?? data?.Estado,
        mensajes: this.extractMessages(data),
        raw: data,
      };
    } catch (err) {
      throw this.transportError('anular el rango de e-NCF', err);
    }
  }

  private extractMessages(data: unknown): string[] {
    const raw =
      (data as { mensajes?: unknown })?.mensajes ?? (data as { Mensajes?: unknown })?.Mensajes;
    if (!Array.isArray(raw)) {
      const single = (data as { mensaje?: string })?.mensaje;
      return single ? [single] : [];
    }
    return raw
      .map((m) => {
        if (typeof m === 'string') return m;
        const obj = m as { valor?: string; mensaje?: string; Mensaje?: string };
        return obj?.valor ?? obj?.mensaje ?? obj?.Mensaje ?? JSON.stringify(m);
      })
      .filter((m): m is string => Boolean(m));
  }

  private transportError(action: string, err: unknown): ServiceUnavailableError {
    // Refused by the external-effects switch: nothing left this process. It surfaces as "not
    // transmitted, retry later" — the same state as an outage — never as a DGII verdict.
    if (err instanceof ExternalEffectDisabledError) {
      this.logger.warn(`No se intentó ${action}: la comunicación con autoridades fiscales está desactivada en este proceso (EXTERNAL_EFFECTS).`);
      return new ServiceUnavailableError('einvoicing.transport.authority_not_contacted');
    }
    const ax = err as AxiosError;
    const detail = ax?.response
      ? `HTTP ${ax.response.status}`
      : ax?.code || (err as Error)?.message || 'error';
    // The detail is for whoever reads the log. What the reader is told is that the authority could
    // not be reached, which is the only part of this they can act on: the outbox retries it.
    this.logger.error(`Fallo al ${action} ante la DGII: ${detail}`);
    return new ServiceUnavailableError('einvoicing.transport.authority_unreachable');
  }
}
