import { Inject, Injectable, Logger } from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';
import axios, { AxiosError } from 'axios';
import { isTaxIdShaped } from '@virtex/shared/ecf';
import { ServiceUnavailableError } from '../../../i18n/localized.exception';
import { ExternalEffectDisabledError } from '../../../config/external-effects';
import { DgiiConfigService } from './dgii-config.service';
import { DgiiAuthService } from './dgii-auth.service';
import { DGII_HTTPS_AGENT } from './dgii-http';
import type { LoadedCertificate } from '../../services/certificate-vault.service';

/** One entry of «Consulta Directorio de Servicios»: the hosts of a receptor's three services. */
export interface DirectoryEntry {
  rnc: string;
  name: string | null;
  /** Host of «Recepción» (mandatory): the e-CF goes to `{urlRecepcion}/fe/recepcion/api/ecf`. */
  receptionUrl: string;
  /** Host of «Aprobación comercial». */
  approvalUrl: string | null;
  /** Host of «Autenticación», where the receptor declared one (optional). */
  authenticationUrl: string | null;
}

/**
 * The directory said nothing usable: the service is not published in this environment.
 * Distinct from "not a receptor", which is an answer.
 */
export class DirectoryUnavailableError extends Error {
  constructor() {
    super('The DGII publishes no directory for this environment.');
  }
}


/**
 * Whether a buyer is an electronic receptor, and where its services are (audit 2026-12-12, N-01).
 *
 * `GET {ambiente}/consultadirectorio/api/consultas/obtenerdirectorioporrnc?RNC=` with the issuer's
 * own DGII bearer token (*Descripción Técnica Servicios DGII*, «Consulta Directorio de Servicios»).
 * The answer is a JSON array of `{nombre, rnc, urlRecepcion, urlAceptacion, urlOpcional}`; an empty
 * array — or a 404 — means the RNC is not an electronic receptor and gets the printed
 * representation instead (Informe Técnico e-CF, figura II).
 *
 * Answers are cached in the shared cache per environment: an RNC's registration changes rarely, a
 * company that invoices the same customer all day should not ask the authority each time, and the
 * DGII asks for no bursts against its services. A positive answer is kept six hours, a negative
 * one an hour, so a customer that registers today is reached the same day.
 */
@Injectable()
export class DgiiDirectoryService {
  private readonly logger = new Logger(DgiiDirectoryService.name);
  static readonly FOUND_TTL_MS = 6 * 60 * 60 * 1000;
  static readonly NOT_FOUND_TTL_MS = 60 * 60 * 1000;

  constructor(
    private readonly config: DgiiConfigService,
    private readonly auth: DgiiAuthService,
    @Inject(CACHE_MANAGER) private readonly cache: Cache,
  ) {}

  /** The buyer's directory entry, or `null` when it is not an electronic receptor. */
  async lookup(organizationId: string, rnc: string, certificate: LoadedCertificate): Promise<DirectoryEntry | null> {
    if (!isTaxIdShaped(rnc)) return null;
    const endpoints = await this.config.transmissionEndpointsFor(organizationId).catch((error) => {
      throw this.transportError(error);
    });
    if (!endpoints.directory) throw new DirectoryUnavailableError();

    const key = `einvoicing:dgii-directory:${endpoints.environment}:${rnc}`;
    const cached = await this.readCached(key);
    if (cached !== undefined) return cached;

    const entry = await this.ask(organizationId, endpoints.directory, rnc, certificate);
    await this.writeCached(key, entry);
    return entry;
  }

  private async ask(organizationId: string, url: string, rnc: string, certificate: LoadedCertificate, retried = false): Promise<DirectoryEntry | null> {
    const token = await this.auth.getToken(organizationId, certificate, retried);
    try {
      const { data } = await axios.get(url, {
        params: { RNC: rnc },
        timeout: this.config.httpTimeoutMs,
        httpsAgent: DGII_HTTPS_AGENT,
        maxRedirects: 0,
        headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
      });
      return entryOf(data, rnc);
    } catch (error) {
      const status = (error as AxiosError)?.response?.status;
      if (status === 404) return null;
      // A token the DGII no longer honours: one fresh handshake, then give up for this attempt.
      if (status === 401 && !retried) {
        await this.auth.invalidate(organizationId);
        return this.ask(organizationId, url, rnc, certificate, true);
      }
      throw this.transportError(error);
    }
  }

  private async readCached(key: string): Promise<DirectoryEntry | null | undefined> {
    try {
      const stored = await this.cache.get<string>(key);
      if (stored === undefined || stored === null) return undefined;
      return JSON.parse(stored) as DirectoryEntry | null;
    } catch (error) {
      this.logger.warn(`Directorio: no se pudo leer la caché (${(error as Error).message}).`);
      return undefined;
    }
  }

  private async writeCached(key: string, entry: DirectoryEntry | null): Promise<void> {
    try {
      await this.cache.set(key, JSON.stringify(entry), entry ? DgiiDirectoryService.FOUND_TTL_MS : DgiiDirectoryService.NOT_FOUND_TTL_MS);
    } catch (error) {
      this.logger.warn(`Directorio: no se pudo guardar en la caché (${(error as Error).message}).`);
    }
  }

  private transportError(error: unknown): Error {
    if (error instanceof ExternalEffectDisabledError) return new ServiceUnavailableError('einvoicing.transport.authority_not_contacted');
    if (error instanceof ServiceUnavailableError || error instanceof DirectoryUnavailableError) return error;
    const ax = error as AxiosError;
    const detail = ax?.response ? `HTTP ${ax.response.status}` : ax?.code || (error as Error)?.message || 'error desconocido';
    this.logger.error(`Fallo al consultar el directorio de la DGII: ${detail}`);
    return new ServiceUnavailableError('einvoicing.transport.authority_unreachable');
  }
}

/**
 * The entry for `rnc` in the directory's answer. The DGII documents an array; an object alone is
 * accepted as the same answer, and an entry for another RNC is never taken for this one.
 */
export function entryOf(data: unknown, rnc: string): DirectoryEntry | null {
  const list = Array.isArray(data) ? data : data && typeof data === 'object' ? [data] : [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const record = lowerKeys(raw as Record<string, unknown>);
    if (String(record['rnc'] ?? '').replace(/\D/g, '') !== rnc) continue;
    const receptionUrl = text(record['urlrecepcion']);
    if (!receptionUrl) continue;
    return {
      rnc,
      name: text(record['nombre']),
      receptionUrl,
      approvalUrl: text(record['urlaceptacion']),
      authenticationUrl: text(record['urlopcional']),
    };
  }
  return null;
}

function lowerKeys(record: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(record).map(([key, value]) => [key.toLowerCase(), value]));
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}
