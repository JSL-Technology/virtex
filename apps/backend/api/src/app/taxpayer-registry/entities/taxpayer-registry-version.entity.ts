import { Check, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { RegistryEncoding, RegistryRefusal, TaxpayerStatus } from '../../markets';
import { TaxpayerRegistrySettings } from './taxpayer-registry-settings.entity';

/**
 * Where a received file stands.
 *
 *     RECEIVED ──▶ READING ──▶ ACTIVE ──▶ SUPERSEDED
 *                    │ ├─────▶ QUARANTINED ──▶ RELEASED ──▶ READING …
 *                    │ │            └────────▶ DISCARDED
 *                    │ └─────▶ REJECTED   (the file is not the registry)
 *                    └───────▶ FAILED     (the platform could not finish)
 */
export const REGISTRY_VERSION_STATUSES = [
  'RECEIVED',
  'READING',
  'QUARANTINED',
  'RELEASED',
  'ACTIVE',
  'SUPERSEDED',
  'REJECTED',
  'DISCARDED',
  'FAILED',
] as const;
export type RegistryVersionStatus = (typeof REGISTRY_VERSION_STATUSES)[number];

/** What a person has to look at before a version takes force, or was overtaken by. */
export interface RegistryWarning {
  code: 'first_version' | 'removed' | 'status_changed' | 'name_changed' | 'added' | 'overtaken';
  count?: number;
  limit?: number;
  version?: number;
}

/** One company of the report: what it was before the version, and what it is with it. */
export interface RegistryChangeExample {
  taxId: string;
  name: string;
  from: string | null;
  to: string | null;
}

/** What a version changes, for whoever decides on it: how states move, and some companies of each kind. */
export interface RegistryReport {
  transitions: Array<{ from: TaxpayerStatus; to: TaxpayerStatus; count: number }>;
  examples: Record<'status_changed' | 'name_changed' | 'removed' | 'added', RegistryChangeExample[]>;
}

/** Why a file was refused, and where. `load_failed` is the platform's own failure, never the file's. */
export interface RegistryRejection {
  reason: RegistryRefusal | 'load_failed';
  line?: number;
  column?: number;
}

/**
 * One file of a registry, received once: who sent it, what it says, what it changes, who reviewed
 * it and when it was in force. Written only by the functions of the registry.
 */
@Entity({ name: 'taxpayer_registry_versions' })
@Index('UQ_taxpayer_registry_versions_active', ['countryCode'], { unique: true, where: `"status" = 'ACTIVE'` })
@Index('UQ_taxpayer_registry_versions_moving', ['countryCode'], { unique: true, where: `"status" IN ('RECEIVED', 'READING', 'RELEASED')` })
@Index('UQ_taxpayer_registry_versions_file', ['countryCode', 'fileSha256'], {
  unique: true,
  where: `"restores_id" IS NULL AND "status" NOT IN ('REJECTED', 'DISCARDED', 'FAILED')`,
})
@Index('IDX_taxpayer_registry_versions_country', ['countryCode', 'uploadedAt'])
@Check(
  'CHK_taxpayer_registry_versions_status',
  `"status" IN ('RECEIVED', 'READING', 'QUARANTINED', 'RELEASED', 'ACTIVE', 'SUPERSEDED', 'REJECTED', 'DISCARDED', 'FAILED')`,
)
@Check('CHK_taxpayer_registry_versions_encoding', `"encoding" IN ('iso-8859-1', 'utf-8')`)
@Check('CHK_taxpayer_registry_versions_review', `("reviewed_by" IS NULL) = ("reviewed_at" IS NULL)`)
@Check(
  'CHK_taxpayer_registry_versions_second_person',
  `"reviewed_by" IS NULL OR "reviewed_by" <> "uploaded_by" OR "restores_id" IS NOT NULL OR "status" = 'DISCARDED'`,
)
@Check('CHK_taxpayer_registry_versions_active', `"status" NOT IN ('ACTIVE', 'SUPERSEDED') OR "activated_at" IS NOT NULL`)
export class TaxpayerRegistryVersion {
  @PrimaryGeneratedColumn('identity', { type: 'int', generatedIdentity: 'BY DEFAULT', primaryKeyConstraintName: 'PK_taxpayer_registry_versions' })
  id: number;

  @Column({ name: 'country_code', type: 'varchar', length: 2 })
  countryCode: string;

  @ManyToOne(() => TaxpayerRegistrySettings, { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'country_code', referencedColumnName: 'countryCode', foreignKeyConstraintName: 'FK_taxpayer_registry_versions_settings' })
  settings?: TaxpayerRegistrySettings;

  @Column({ type: 'varchar', length: 12 })
  status: RegistryVersionStatus;

  /** The market's code for the file (`RegistryPublication.code`). */
  @Column({ name: 'source_code', type: 'varchar', length: 40 })
  sourceCode: string;

  /** The day the authority wrote it, a calendar day: what a company is told the answer is as of. */
  @Column({ name: 'published_on', type: 'date' })
  publishedOn: string;

  @Column({ name: 'file_name', type: 'varchar', length: 255 })
  fileName: string;

  @Column({ name: 'file_sha256', type: 'varchar', length: 64 })
  fileSha256: string;

  @Column({ name: 'file_bytes', type: 'int' })
  fileBytes: number;

  /** Where the file is kept; null once its retention passed. */
  @Column({ name: 'object_key', type: 'varchar', length: 512, nullable: true })
  objectKey: string | null;

  @Column({ type: 'varchar', length: 12 })
  encoding: RegistryEncoding;

  @Column({ name: 'reader_version', type: 'int' })
  readerVersion: number;

  @Column({ name: 'rules_version', type: 'int' })
  rulesVersion: number;

  @Column({ name: 'content_sha256', type: 'varchar', length: 64, nullable: true })
  contentSha256: string | null;

  @Column({ name: 'row_count', type: 'int', nullable: true })
  rowCount: number | null;

  @Column({ name: 'company_count', type: 'int', nullable: true })
  companyCount: number | null;

  @Column({ name: 'active_count', type: 'int', nullable: true })
  activeCount: number | null;

  /** Numbers that are listed although their check digit is wrong. */
  @Column({ name: 'exception_count', type: 'int', nullable: true })
  exceptionCount: number | null;

  @Column({ name: 'doubtful_count', type: 'int', nullable: true })
  doubtfulCount: number | null;

  @Column({ name: 'corrected_count', type: 'int', nullable: true })
  correctedCount: number | null;

  @Column({ type: 'int', nullable: true })
  added: number | null;

  @Column({ type: 'int', nullable: true })
  removed: number | null;

  @Column({ type: 'int', nullable: true })
  changed: number | null;

  @Column({ name: 'status_changed', type: 'int', nullable: true })
  statusChanged: number | null;

  @Column({ name: 'name_changed', type: 'int', nullable: true })
  nameChanged: number | null;

  @Column({ type: 'jsonb', nullable: true })
  report: RegistryReport | null;

  @Column({ type: 'jsonb', default: [] })
  warnings: RegistryWarning[];

  @Column({ type: 'jsonb', nullable: true })
  rejection: RegistryRejection | null;

  /** The version in force when its changes were counted. */
  @Column({ name: 'compared_with_id', type: 'int', nullable: true })
  comparedWithId: number | null;

  @ManyToOne(() => TaxpayerRegistryVersion, { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'compared_with_id', foreignKeyConstraintName: 'FK_taxpayer_registry_versions_compared' })
  comparedWith?: TaxpayerRegistryVersion | null;

  /** The version this one brings back. */
  @Column({ name: 'restores_id', type: 'int', nullable: true })
  restoresId: number | null;

  @ManyToOne(() => TaxpayerRegistryVersion, { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'restores_id', foreignKeyConstraintName: 'FK_taxpayer_registry_versions_restores' })
  restores?: TaxpayerRegistryVersion | null;

  /** Null when nobody sent it: it was collected from where the authority publishes it. */
  @Column({ name: 'uploaded_by', type: 'uuid', nullable: true })
  uploadedBy: string | null;

  @Column({ name: 'uploaded_at', type: 'timestamptz', default: () => 'now()' })
  uploadedAt: Date;

  @Column({ name: 'reviewed_by', type: 'uuid', nullable: true })
  reviewedBy: string | null;

  @Column({ name: 'reviewed_at', type: 'timestamptz', nullable: true })
  reviewedAt: Date | null;

  @Column({ name: 'review_reason', type: 'varchar', length: 500, nullable: true })
  reviewReason: string | null;

  @Column({ name: 'activated_at', type: 'timestamptz', nullable: true })
  activatedAt: Date | null;

  @Column({ name: 'superseded_at', type: 'timestamptz', nullable: true })
  supersededAt: Date | null;

  /** When every company had been told which of its own records changed with it. */
  @Column({ name: 'told_at', type: 'timestamptz', nullable: true })
  toldAt: Date | null;

  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'now()' })
  updatedAt: Date;
}
