import { Injectable } from '@nestjs/common';
import { DomainSettingsRegistry } from '../../contracts/settings/domain-settings.contract';
import { enumField } from '../../contracts/settings/settings-field-rules';
import { DomainSettingsProvider } from '../../shared/settings/domain-settings.provider';
import { ComplianceSettings } from './compliance-settings.entity';
import { RETURN_DISPENSATION_POLICIES } from './return-dispensations';
import { TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';

/** How the company files its returns, owned by compliance (ARQ-03, ADR-0040). */
@Injectable()
export class ComplianceSettingsService extends DomainSettingsProvider<ComplianceSettings> {
  constructor(db: TenantUnitOfWork, registry: DomainSettingsRegistry) {
    super(db, registry, {
      owner: 'compliance',
      entity: ComplianceSettings,
      fields: { returnDispensations: enumField(RETURN_DISPENSATION_POLICIES) },
    });
  }
}
