import { Injectable } from '@nestjs/common';
import { DEPRECIATION_CONVENTIONS } from '@virtex/shared/types';
import { DomainSettingsRegistry } from '../../contracts/settings/domain-settings.contract';
import { enumField } from '../../contracts/settings/settings-field-rules';
import { DomainSettingsProvider } from '../../shared/settings/domain-settings.provider';
import { FixedAssetSettings } from './fixed-asset-settings.entity';
import { TenantUnitOfWork } from '../../shared/tenancy/tenant-unit-of-work';

/** What a new fixed asset follows unless it says otherwise (ARQ-03, ADR-0038). */
@Injectable()
export class FixedAssetSettingsService extends DomainSettingsProvider<FixedAssetSettings> {
  constructor(db: TenantUnitOfWork, registry: DomainSettingsRegistry) {
    super(db, registry, {
      owner: 'fixed-assets',
      entity: FixedAssetSettings,
      fields: { defaultDepreciationConvention: enumField(DEPRECIATION_CONVENTIONS) },
    });
  }
}
