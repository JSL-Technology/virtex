import { Check, Column, Entity, JoinColumn, ManyToOne } from 'typeorm';
import { DomainSettingsEntity } from '../../shared/settings/domain-settings.entity';
import type { ReturnDispensationPolicy } from './return-dispensations';

/** How the company files its returns (ARQ-03, ADR-0040). */
@Check('CHK_compliance_settings_return_dispensations', `"return_dispensations" IN ('APPLY', 'IGNORE')`)
@Entity({ name: 'compliance_settings' })
export class ComplianceSettings extends DomainSettingsEntity {
  /**
   * Mapped only so the foreign key (ON DELETE CASCADE) is part of the schema TypeORM compares. The
   * target is named, not imported: a domain holds a company id without depending on Identity.
   */
  @ManyToOne('Organization', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id', foreignKeyConstraintName: 'FK_compliance_settings_organization' })
  organization?: unknown;

  /**
   * Whether the company takes the dispensations its authority grants from a filing (R-19): `APPLY`
   * (the default) or `IGNORE`, every filing owed. The Dominican 607 and 608 for a company that
   * issues only e-CF rest on the DGII's official answers rather than on a norma general's words; a
   * company that files them anyway, or is asked to, says so here.
   */
  @Column({ name: 'return_dispensations', type: 'varchar', length: 16, default: 'APPLY' })
  returnDispensations!: ReturnDispensationPolicy;
}
