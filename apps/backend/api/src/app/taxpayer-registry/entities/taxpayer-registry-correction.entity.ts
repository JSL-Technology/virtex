import { Check, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { TaxpayerRegistrySettings } from './taxpayer-registry-settings.entity';

export const NAME_CORRECTION_STATUSES = ['PROPOSED', 'APPROVED', 'DECLINED', 'WITHDRAWN', 'LAPSED'] as const;
/** `LAPSED`: the authority no longer publishes the name it corrected. */
export type NameCorrectionStatus = (typeof NAME_CORRECTION_STATUSES)[number];

/**
 * A name one person put right and another approved. It holds while the authority keeps publishing
 * `sourceValue`: the day it corrects the name itself, its word is the one that counts.
 */
@Entity({ name: 'taxpayer_registry_corrections' })
@Index('UQ_taxpayer_registry_corrections_open', ['countryCode', 'taxId'], { unique: true, where: `"status" IN ('PROPOSED', 'APPROVED')` })
@Check('CHK_taxpayer_registry_corrections_status', `"status" IN ('PROPOSED', 'APPROVED', 'DECLINED', 'WITHDRAWN', 'LAPSED')`)
@Check(
  'CHK_taxpayer_registry_corrections_second_person',
  `"status" <> 'APPROVED' OR ("decided_by" IS NOT NULL AND "decided_by" <> "proposed_by")`,
)
@Check('CHK_taxpayer_registry_corrections_value', `length(btrim("corrected_value")) > 0 AND "corrected_value" <> "previous_value"`)
export class TaxpayerRegistryCorrection {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'PK_taxpayer_registry_corrections' })
  id: string;

  @Column({ name: 'country_code', type: 'varchar', length: 2 })
  countryCode: string;

  @ManyToOne(() => TaxpayerRegistrySettings, { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'country_code', referencedColumnName: 'countryCode', foreignKeyConstraintName: 'FK_taxpayer_registry_corrections_settings' })
  settings?: TaxpayerRegistrySettings;

  @Column({ name: 'tax_id', type: 'varchar', length: 20 })
  taxId: string;

  @Column({ type: 'varchar', length: 10, default: 'PROPOSED' })
  status: NameCorrectionStatus;

  @Column({ name: 'source_value', type: 'varchar', length: 300 })
  sourceValue: string;

  @Column({ name: 'previous_value', type: 'varchar', length: 300 })
  previousValue: string;

  @Column({ name: 'corrected_value', type: 'varchar', length: 300 })
  correctedValue: string;

  @Column({ type: 'varchar', length: 500 })
  reason: string;

  @Column({ name: 'proposed_by', type: 'uuid' })
  proposedBy: string;

  @Column({ name: 'proposed_at', type: 'timestamptz', default: () => 'now()' })
  proposedAt: Date;

  @Column({ name: 'decided_by', type: 'uuid', nullable: true })
  decidedBy: string | null;

  @Column({ name: 'decided_at', type: 'timestamptz', nullable: true })
  decidedAt: Date | null;
}
