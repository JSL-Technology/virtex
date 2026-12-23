import { Check, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import type { RegisteredTaxpayerKind, TaxpayerStatus } from '../../markets';
import { TaxpayerRegistryActivity } from './taxpayer-registry-activity.entity';
import { TaxpayerRegistryVersion } from './taxpayer-registry-version.entity';

/**
 * What the version in force says about one number. Global: the registry is the market's, not a
 * company's. Written only by the functions of the registry.
 *
 * Its search by name (`IDX_taxpayer_registry_entries_name_search`) is an expression index, which
 * TypeORM cannot declare; it is in the migration and in `check-schema-drift`.
 */
@Entity({ name: 'taxpayer_registry_entries' })
@Index('IDX_taxpayer_registry_entries_exceptions', ['countryCode', 'taxId'], { where: `NOT "check_digit_valid"` })
@Index('IDX_taxpayer_registry_entries_doubt', ['countryCode', 'taxId'], { where: `"name_in_doubt"` })
@Index('IDX_taxpayer_registry_entries_since', ['sinceVersionId'])
@Check('CHK_taxpayer_registry_entries_kind', `"kind" IN ('COMPANY', 'INDIVIDUAL')`)
@Check(
  'CHK_taxpayer_registry_entries_status',
  `"status" IN ('ACTIVE', 'SUSPENDED', 'TEMPORARY_CLOSURE', 'DEREGISTERED', 'ANNULLED', 'REJECTED')`,
)
export class TaxpayerRegistryEntry {
  @PrimaryColumn({ name: 'country_code', type: 'varchar', length: 2, primaryKeyConstraintName: 'PK_taxpayer_registry_entries' })
  countryCode: string;

  @PrimaryColumn({ name: 'tax_id', type: 'varchar', length: 20, primaryKeyConstraintName: 'PK_taxpayer_registry_entries' })
  taxId: string;

  @Column({ type: 'varchar', length: 10 })
  kind: RegisteredTaxpayerKind;

  @Column({ name: 'check_digit_valid', type: 'boolean' })
  checkDigitValid: boolean;

  @Column({ name: 'name_in_doubt', type: 'boolean' })
  nameInDoubt: boolean;

  @Column({ name: 'legal_name', type: 'varchar', length: 300 })
  legalName: string;

  /** The name as published, where a rule or a person put it right. */
  @Column({ name: 'source_name', type: 'varchar', length: 300, nullable: true })
  sourceName: string | null;

  @Column({ name: 'activity_id', type: 'int', nullable: true })
  activityId: number | null;

  @ManyToOne(() => TaxpayerRegistryActivity, { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'activity_id', foreignKeyConstraintName: 'FK_taxpayer_registry_entries_activity' })
  activity?: TaxpayerRegistryActivity | null;

  @Column({ name: 'started_on', type: 'date', nullable: true })
  startedOn: string | null;

  @Column({ name: 'started_raw', type: 'varchar', length: 20, nullable: true })
  startedRaw: string | null;

  @Column({ type: 'varchar', length: 20 })
  status: TaxpayerStatus;

  @Column({ type: 'varchar', length: 20 })
  regime: string;

  /** The version that first said this. */
  @Column({ name: 'since_version_id', type: 'int' })
  sinceVersionId: number;

  @ManyToOne(() => TaxpayerRegistryVersion, { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'since_version_id', foreignKeyConstraintName: 'FK_taxpayer_registry_entries_version' })
  sinceVersion?: TaxpayerRegistryVersion;
}
