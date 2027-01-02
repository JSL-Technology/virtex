import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import { FiscalRegimeSettings } from '../../entities/fiscal-regime-settings.entity';
import { isDevLikeEnvironment } from '../../../config/environment';
import {
  assertExternalEffectAllowed,
  ExternalEffect,
} from '../../../config/external-effects';
import { ProcessFiscalBinding } from '../../services/process-fiscal-binding';
import { InjectTenantRepository } from '../../../shared/tenancy/tenant-unit-of-work';
import {
  resolveSiiEndpoints,
  SII_ENVIRONMENTS,
  SiiEndpoints,
  SiiEnvironment,
  siiEnvironmentOf,
} from './sii-endpoints';

/**
 * Which SII environment a company transmits to, and its endpoints (F-48).
 *
 * The company's own `fiscal_regime_settings.environment` for CL: PRODUCTION → Palena, anything else
 * → Maullín, certification. A company that never saved its settings is certified first — never filed
 * for real by default. The SII authenticates with the taxpayer's certificate and publishes its own
 * hosts, so there is no endpoint or credential for a company to configure: its channel is its
 * environment and its certificate, exactly as for the DGII (`DgiiConfigService`).
 *
 * ## The process variables
 *
 * `EINVOICE_CL_ENVIRONMENT` (`Certificacion` | `Produccion`) and `EINVOICE_CL_BASE_URL` are a
 * DEPLOYMENT's lever — a simulator in development, the day the SII moves a host — and follow the one
 * rule every regime's process-wide channel follows: a development-like process may use them, and any
 * other only when the operator binds the process channel to its company (`ProcessFiscalBinding`).
 * Set where they are not allowed, they are ignored and named in a warning. Outside a
 * development-like process a base URL must be HTTPS: the channel carries the taxpayer's token.
 *
 * The HTTP timeout is not a channel and stays a process setting (`EINVOICE_TIMEOUT_MS`).
 */
@Injectable()
export class SiiConfigService {
  private readonly logger = new Logger(SiiConfigService.name);
  private warned = false;

  constructor(
    private readonly config: ConfigService,
    @InjectTenantRepository(FiscalRegimeSettings)
    private readonly settings: Repository<FiscalRegimeSettings>,
    private readonly binding: ProcessFiscalBinding,
  ) {}

  async environmentFor(organizationId: string): Promise<SiiEnvironment> {
    const pinned = this.processEnvironment();
    if (pinned && isDevLikeEnvironment()) return pinned;

    const row = await this.settings.findOne({
      where: { organizationId, countryCode: 'CL' },
      select: ['id', 'environment'],
    });
    if (row) return siiEnvironmentOf(row.environment);
    // No settings of its own: certification, unless this deployment pinned an environment for THIS
    // company, the one its process channel is bound to (AUDIT-012).
    return (
      (pinned && (await this.binding.serves(organizationId)) ? pinned : null) ??
      'Certificacion'
    );
  }

  /**
   * The endpoints for a call that REACHES the SII. Refused when this process may not talk to a fiscal
   * authority (config/external-effects.ts): nothing leaves it, and the caller says so.
   */
  async transmissionEndpointsFor(
    organizationId: string,
  ): Promise<SiiEndpoints> {
    assertExternalEffectAllowed(ExternalEffect.FiscalAuthority);
    return resolveSiiEndpoints(
      await this.environmentFor(organizationId),
      this.processOverrides(),
    );
  }

  /** How long to wait for the SII. The shared `EINVOICE_TIMEOUT_MS`: a timeout is not a channel. */
  get httpTimeoutMs(): number {
    const raw = Number(this.config.get<string>('EINVOICE_TIMEOUT_MS'));
    return Number.isFinite(raw) && raw > 0 ? raw : 30000;
  }

  private processEnvironment(): SiiEnvironment | null {
    const raw = (
      this.config.get<string>('EINVOICE_CL_ENVIRONMENT') ?? ''
    ).trim();
    if (!raw) return null;
    if ((SII_ENVIRONMENTS as readonly string[]).includes(raw))
      return raw as SiiEnvironment;
    this.logger.warn(
      `EINVOICE_CL_ENVIRONMENT="${raw}" is not one of ${SII_ENVIRONMENTS.join(', ')}; ignored.`,
    );
    return null;
  }

  private processOverrides(): { baseUrl?: string } {
    const baseUrl = (
      this.config.get<string>('EINVOICE_CL_BASE_URL') ?? ''
    ).trim();
    if (!baseUrl) return {};
    const devLike = isDevLikeEnvironment();
    if (!devLike && !this.binding.enabled()) {
      this.warnIgnored(
        'EINVOICE_CL_BASE_URL ignored: in this process a company’s SII channel is its own environment and certificate. Set EINVOICE_PROCESS_TENANT=<organizationId> to let this deployment pin it.',
      );
      return {};
    }
    if (!devLike && !/^https:\/\//i.test(baseUrl)) {
      this.warnIgnored(
        'EINVOICE_CL_BASE_URL ignored: outside development it must be an https:// URL, because the channel carries the taxpayer’s token.',
      );
      return {};
    }
    return { baseUrl };
  }

  private warnIgnored(message: string): void {
    if (this.warned) return;
    this.warned = true;
    this.logger.warn(message);
  }
}
