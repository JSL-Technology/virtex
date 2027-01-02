import type { EntityManager } from 'typeorm';
import type { ExchangeRateType } from '../../contracts/exchange-rates/exchange-rates.contract';

/**
 * How a tenant wants its foreign-currency amounts valued (ARQ-01).
 *
 * The rate type the books are kept at, how old a quote may be before it is refused, and how far a
 * rate typed on a document may stray from the market one. These live in the tenant's settings,
 * which belong to `organizations` (identidad); the resolver lives in `currencies` (plataforma).
 * Plataforma may not import identidad, so the resolver asks through this port and
 * `OrgSettingsModule` answers it — the dependency points from identidad to plataforma.
 */
export interface TenantFxPolicy {
  readonly exchangeRateType: ExchangeRateType;
  readonly fxRateMaxAgeDays: number;
  readonly fxRateTolerance: number;
}

export abstract class TenantFxPolicyPort {
  /**
   * The tenant's policy, or `null` when it has no settings row yet (the resolver then applies its
   * own defaults). `manager` keeps the read inside the caller's transaction and tenant scope.
   */
  abstract policyFor(
    organizationId: string,
    manager?: EntityManager,
  ): Promise<TenantFxPolicy | null>;
}
