import { Check, Column, Entity, JoinColumn, ManyToOne } from 'typeorm';
import type { DepreciationConvention } from '@virtex/shared/types';
import { DomainSettingsEntity } from '../../shared/settings/domain-settings.entity';

/** What a new fixed asset follows unless it says otherwise (ARQ-03, ADR-0038). */
@Check('CHK_fixed_asset_settings_depreciation_convention', `"default_depreciation_convention" IN ('FULL_MONTH', 'NEXT_MONTH', 'MID_MONTH', 'DAILY')`)
@Entity({ name: 'fixed_asset_settings' })
export class FixedAssetSettings extends DomainSettingsEntity {
  /**
   * Mapped only so the foreign key (ON DELETE CASCADE) is part of the schema TypeORM compares. The
   * target is named, not imported: a domain holds a company id without depending on Identity.
   */
  @ManyToOne('Organization', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id', foreignKeyConstraintName: 'FK_fixed_asset_settings_organization' })
  organization?: unknown;

  /**
   * How much of the month an asset enters service in, and of the month it leaves, is depreciated
   * (FINB-12; `DEPRECIATION_CONVENTIONS`). `FULL_MONTH` is what every asset followed before there
   * was a choice.
   */
  @Column({ name: 'default_depreciation_convention', type: 'varchar', length: 20, default: 'FULL_MONTH' })
  defaultDepreciationConvention: DepreciationConvention = 'FULL_MONTH';
}
