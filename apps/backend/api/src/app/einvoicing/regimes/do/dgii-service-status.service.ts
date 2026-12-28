import { Injectable, Logger } from '@nestjs/common';
import { Environment } from '../../../config/environment';
import axios from 'axios';
import { externalEffectAllowed, ExternalEffect } from '../../../config/external-effects';
import { DgiiConfigService } from './dgii-config.service';
import type { DgiiEnvironment } from './dgii-endpoints';
import { DGII_HTTPS_AGENT } from './dgii-http';

/** «FE Estatus Servicios API» (*Estándares de Comportamiento Esperado en la Integración*, §5.1). */
const STATUS_HOST = 'https://statusecf.dgii.gov.do';
const VERIFY_PATH = '/api/estatusservicios/verificarestado';

/** The service's own numbering of the environments. */
const AMBIENTE: Record<DgiiEnvironment, number> = { TesteCF: 1, Produccion: 2, CerteCF: 3 };

/** One answer serves every tenant of an environment for this long. */
const CACHE_MS = 60_000;
/** The status portal is asked before sending, never instead of it: it must answer fast. */
const TIMEOUT_MS = 5_000;

/**
 * Whether the DGII says its e-CF services are up, before the outbox spends retries on them (lesson
 * L-11 of the comparison with the reference implementation).
 *
 * The DGII asks integrators to consult its status channel first on any connectivity error, before
 * retrying or entering contingency, and to resume a queue only once it reports the service
 * available (*Estándares de Comportamiento*, §5.1–5.3). The channel needs an API key the DGII grants
 * on request (`EINVOICE_DO_STATUS_API_KEY`); without one this answers `null` — unknown — and the
 * outbox behaves as before. It never blocks on its own failure: an error, a timeout or an answer it
 * cannot read is `null` too, so the portal being down cannot stop invoicing.
 */
@Injectable()
export class DgiiServiceStatusService {
  private readonly logger = new Logger(DgiiServiceStatusService.name);
  private readonly cache = new Map<DgiiEnvironment, { available: boolean | null; at: number }>();

  constructor(
    private readonly config: Environment,
    private readonly dgiiConfig: DgiiConfigService,
  ) {}

  /** `true` up, `false` reported down, `null` unknown (no key, no answer). */
  async available(organizationId: string): Promise<boolean | null> {
    const key = this.config.get('EINVOICE_DO_STATUS_API_KEY')?.trim();
    if (!key || !externalEffectAllowed(ExternalEffect.FiscalAuthority)) return null;
    const environment = await this.dgiiConfig.environmentFor(organizationId);
    const held = this.cache.get(environment);
    if (held && Date.now() - held.at < CACHE_MS) return held.available;
    const available = await this.ask(environment, key);
    this.cache.set(environment, { available, at: Date.now() });
    return available;
  }

  private async ask(environment: DgiiEnvironment, key: string): Promise<boolean | null> {
    try {
      const { data } = await axios.get(`${STATUS_HOST}${VERIFY_PATH}`, {
        params: { ambiente: AMBIENTE[environment] },
        headers: { Authorization: key, Accept: 'application/json' },
        timeout: TIMEOUT_MS,
        httpsAgent: DGII_HTTPS_AGENT,
        maxRedirects: 0,
      });
      const verdict = availabilityOf(data);
      if (verdict === false) this.logger.warn(`La DGII informa sus servicios ${environment} como no disponibles.`);
      return verdict;
    } catch (error) {
      this.logger.warn(`Portal de estatus de la DGII sin respuesta: ${(error as Error).message}`);
      return null;
    }
  }
}

/** `{ "estado": "Disponible" | "No Disponible" }`, in the letter case the DGII writes. */
export function availabilityOf(data: unknown): boolean | null {
  const estado = data && typeof data === 'object' ? (data as Record<string, unknown>)['estado'] ?? (data as Record<string, unknown>)['Estado'] : null;
  if (typeof estado !== 'string') return null;
  const word = estado.trim().toLowerCase();
  if (word === 'disponible') return true;
  if (word === 'no disponible') return false;
  return null;
}
