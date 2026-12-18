import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { INFLATION_ADJUSTMENT_POLICIES } from '@virtex/shared/types';
import { DomainSettingsRegistry } from '../../contracts/settings/domain-settings.contract';
import { enumField, fractionField, intField } from '../../contracts/settings/settings-field-rules';
import { ExchangeRateType } from '../../contracts/exchange-rates/exchange-rates.contract';
import { DomainSettingsProvider } from '../../shared/settings/domain-settings.provider';
import { TenantFxPolicy, TenantFxPolicyPort } from '../../currencies/ports/tenant-fx-policy.port';
import { PRICE_INDEX_SERIES_CODES } from '../../markets';
import { LedgerSettings } from './ledger-settings.entity';
import { TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';

/**
 * How the company keeps its books, owned by accounting (ARQ-03, ADR-0038). The bounds here are the
 * same the table's CHECKs hold, so the screen refuses with a reason what the database would refuse
 * with an error.
 */
@Injectable()
export class LedgerSettingsService extends DomainSettingsProvider<LedgerSettings> {
  constructor(db: TenantUnitOfWork, registry: DomainSettingsRegistry) {
    super(db, registry, {
      owner: 'accounting',
      entity: LedgerSettings,
      fields: {
        exchangeRateType: enumField(Object.values(ExchangeRateType)),
        fxRateMaxAgeDays: intField(0, 90),
        fxRateTolerance: fractionField(0, 0.25),
        fiscalArchiveAfterYears: intField(5, 30),
        maxFuturePostingDays: intField(0, 366),
        // Restatement for inflation (FIN-AC-04): when the close runs it, and with which index.
        inflationAdjustmentPolicy: enumField(INFLATION_ADJUSTMENT_POLICIES),
        inflationIndexSeriesCode: enumField(PRICE_INDEX_SERIES_CODES, true),
      },
    });
  }
}

/**
 * The exchange-rate resolver (plataforma) asks for the tenant's FX policy through its port; the
 * policy is the ledger's, so accounting answers it (ARQ-01, ARQ-03).
 */
@Injectable()
export class LedgerFxPolicy extends TenantFxPolicyPort {
  constructor(private readonly settings: LedgerSettingsService) {
    super();
  }

  async policyFor(organizationId: string, manager?: EntityManager): Promise<TenantFxPolicy> {
    const row = await this.settings.load(organizationId, manager);
    return {
      exchangeRateType: row.exchangeRateType,
      fxRateMaxAgeDays: row.fxRateMaxAgeDays,
      fxRateTolerance: row.fxRateTolerance,
    };
  }
}
