import { Injectable } from '@nestjs/common';
import { DomainSettingsRegistry } from '../../contracts/settings/domain-settings.contract';
import { intField } from '../../contracts/settings/settings-field-rules';
import { DomainSettingsProvider } from '../../shared/settings/domain-settings.provider';
import { ProcurementSettings } from './procurement-settings.entity';
import { TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';

/** The purchasing tolerances (CMP-01, CMP-15), owned by purchasing (ARQ-03, ADR-0038). */
@Injectable()
export class ProcurementSettingsService extends DomainSettingsProvider<ProcurementSettings> {
  constructor(db: TenantUnitOfWork, registry: DomainSettingsRegistry) {
    super(db, registry, {
      owner: 'procurement',
      entity: ProcurementSettings,
      fields: { poReceiptOverToleranceBps: intField(0, 5000), apMatchPriceToleranceBps: intField(0, 5000) },
    });
  }
}
