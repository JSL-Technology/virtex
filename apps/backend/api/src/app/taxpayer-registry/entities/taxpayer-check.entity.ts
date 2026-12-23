import { Check, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { TaxpayerStatus } from '../../markets';
import type { TaxpayerCheckOccasion, TaxpayerOutcome, TaxpayerSubjectType } from '../../contracts/taxpayer-registry/taxpayer-registry.contract';
import { TaxpayerRegistryVersion } from './taxpayer-registry-version.entity';

/**
 * What the registry answered about one of a company's own records, when, and which version said so.
 *
 * A record of evidence: a row is written once and never edited (the application's role cannot). What
 * the registry says NOW is asked of the registry; this is what it said when a document was issued,
 * a supplier was recorded or a state changed.
 */
@Entity({ name: 'taxpayer_checks' })
@Index('IDX_taxpayer_checks_subject', ['organizationId', 'subjectType', 'subjectId', 'checkedAt'])
@Index('UQ_taxpayer_checks_change', ['organizationId', 'subjectType', 'subjectId', 'versionId'], {
  unique: true,
  where: `"occasion" = 'REGISTRY_CHANGED'`,
})
@Check('CHK_taxpayer_checks_subject', `"subject_type" IN ('ORGANIZATION', 'CUSTOMER', 'SUPPLIER', 'EMPLOYEE', 'SALES_DOCUMENT', 'PURCHASE_DOCUMENT')`)
@Check('CHK_taxpayer_checks_occasion', `"occasion" IN ('RECORDED', 'ISSUED', 'REGISTRY_CHANGED', 'ISSUER_OVERRIDE')`)
@Check('CHK_taxpayer_checks_outcome', `"outcome" IN ('REGISTERED', 'NOT_LISTED', 'INVALID', 'UNAVAILABLE')`)
@Check('CHK_taxpayer_checks_override', `"occasion" <> 'ISSUER_OVERRIDE' OR ("actor_user_id" IS NOT NULL AND length(btrim("reason")) >= 10)`)
export class TaxpayerCheck {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'PK_taxpayer_checks' })
  id: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  /** Named, not imported: nothing here loads the company. */
  @ManyToOne('Organization', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id', foreignKeyConstraintName: 'FK_taxpayer_checks_organization' })
  organization?: unknown;

  @Column({ name: 'subject_type', type: 'varchar', length: 20 })
  subjectType: TaxpayerSubjectType;

  @Column({ name: 'subject_id', type: 'uuid' })
  subjectId: string;

  @Column({ type: 'varchar', length: 20 })
  occasion: TaxpayerCheckOccasion;

  @Column({ name: 'country_code', type: 'varchar', length: 2 })
  countryCode: string;

  @Column({ name: 'tax_id', type: 'varchar', length: 20 })
  taxId: string;

  @Column({ type: 'varchar', length: 12 })
  outcome: TaxpayerOutcome;

  @Column({ type: 'varchar', length: 20, nullable: true })
  status: TaxpayerStatus | null;

  @Column({ name: 'previous_status', type: 'varchar', length: 20, nullable: true })
  previousStatus: TaxpayerStatus | null;

  @Column({ name: 'version_id', type: 'int', nullable: true })
  versionId: number | null;

  @ManyToOne(() => TaxpayerRegistryVersion, { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'version_id', foreignKeyConstraintName: 'FK_taxpayer_checks_version' })
  version?: TaxpayerRegistryVersion | null;

  @Column({ name: 'actor_user_id', type: 'uuid', nullable: true })
  actorUserId: string | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  reason: string | null;

  @Column({ name: 'checked_at', type: 'timestamptz', default: () => 'now()' })
  checkedAt: Date;
}
