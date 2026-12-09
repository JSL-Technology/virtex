import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { OrgSettingsService } from './org-settings.service';
import {
  TenantFxPolicy,
  TenantFxPolicyPort,
} from '../../currencies/ports/tenant-fx-policy.port';

/** Answers the currency resolver's {@link TenantFxPolicyPort} from the tenant's settings row. */
@Injectable()
export class TenantFxPolicyService extends TenantFxPolicyPort {
  constructor(private readonly settings: OrgSettingsService) {
    super();
  }

  async policyFor(organizationId: string, manager?: EntityManager): Promise<TenantFxPolicy | null> {
    const row = await this.settings.getForOrg(organizationId, manager);
    if (!row) return null;
    return {
      exchangeRateType: row.exchangeRateType,
      fxRateMaxAgeDays: row.fxRateMaxAgeDays,
      fxRateTolerance: row.fxRateTolerance,
    };
  }
}
