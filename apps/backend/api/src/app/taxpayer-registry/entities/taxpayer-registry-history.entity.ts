import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import type { RegisteredTaxpayerKind, TaxpayerStatus } from '../../markets';
import { TaxpayerRegistryActivity } from './taxpayer-registry-activity.entity';
import { TaxpayerRegistryVersion } from './taxpayer-registry-version.entity';

/**
 * What the registry said about a number before, from one version until the one that changed it. A
 * company's is kept; a person's, `individual_history_days`.
 */
@Entity({ name: 'taxpayer_registry_history' })
@Index('IDX_taxpayer_registry_history_to', ['toVersionId'])
export class TaxpayerRegistryHistory {
  @PrimaryColumn({ name: 'country_code', type: 'varchar', length: 2, primaryKeyConstraintName: 'PK_taxpayer_registry_history' })
  countryCode: string;

  @PrimaryColumn({ name: 'tax_id', type: 'varchar', length: 20, primaryKeyConstraintName: 'PK_taxpayer_registry_history' })
  taxId: string;

  @PrimaryColumn({ name: 'from_version_id', type: 'int', primaryKeyConstraintName: 'PK_taxpayer_registry_history' })
  fromVersionId: number;

  @ManyToOne(() => TaxpayerRegistryVersion, { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'from_version_id', foreignKeyConstraintName: 'FK_taxpayer_registry_history_from' })
  fromVersion?: TaxpayerRegistryVersion;

  @Column({ name: 'to_version_id', type: 'int' })
  toVersionId: number;

  @ManyToOne(() => TaxpayerRegistryVersion, { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'to_version_id', foreignKeyConstraintName: 'FK_taxpayer_registry_history_to' })
  toVersion?: TaxpayerRegistryVersion;

  /** The version that ended it no longer lists the number at all. */
  @Column({ type: 'boolean' })
  removed: boolean;

  @Column({ type: 'varchar', length: 10 })
  kind: RegisteredTaxpayerKind;

  @Column({ name: 'legal_name', type: 'varchar', length: 300 })
  legalName: string;

  @Column({ name: 'source_name', type: 'varchar', length: 300, nullable: true })
  sourceName: string | null;

  @Column({ name: 'activity_id', type: 'int', nullable: true })
  activityId: number | null;

  @ManyToOne(() => TaxpayerRegistryActivity, { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'activity_id', foreignKeyConstraintName: 'FK_taxpayer_registry_history_activity' })
  activity?: TaxpayerRegistryActivity | null;

  @Column({ name: 'started_on', type: 'date', nullable: true })
  startedOn: string | null;

  @Column({ name: 'started_raw', type: 'varchar', length: 20, nullable: true })
  startedRaw: string | null;

  @Column({ type: 'varchar', length: 20 })
  status: TaxpayerStatus;

  @Column({ type: 'varchar', length: 20 })
  regime: string;
}
