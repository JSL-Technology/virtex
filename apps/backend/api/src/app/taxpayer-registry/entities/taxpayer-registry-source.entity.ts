import { Check, Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { TaxpayerRegistryVersion } from './taxpayer-registry-version.entity';

/**
 * How a look at a published file ended: a version received, nothing newer than what is in force, a
 * site that does not serve this reader, or a failure.
 */
export type RegistrySourceOutcome = 'RECEIVED' | 'UNCHANGED' | 'REFUSED' | 'FAILED';

/** One file an authority publishes its registry in: whether it is collected, and the last look at it. */
@Entity({ name: 'taxpayer_registry_sources' })
@Check('CHK_taxpayer_registry_sources_outcome', `"outcome" IN ('RECEIVED', 'UNCHANGED', 'REFUSED', 'FAILED')`)
@Check('CHK_taxpayer_registry_sources_looked', `("outcome" IS NULL) = ("checked_at" IS NULL)`)
@Check('CHK_taxpayer_registry_sources_failures', `"failures" >= 0`)
export class TaxpayerRegistrySource {
  @PrimaryColumn({ name: 'country_code', type: 'varchar', length: 2, primaryKeyConstraintName: 'PK_taxpayer_registry_sources' })
  countryCode: string;

  /** The market's code for the file (`RegistryPublication.code`). */
  @PrimaryColumn({ name: 'source_code', type: 'varchar', length: 40, primaryKeyConstraintName: 'PK_taxpayer_registry_sources' })
  sourceCode: string;

  @Column({ type: 'boolean', default: true })
  enabled: boolean;

  @Column({ type: 'varchar', length: 10, nullable: true })
  outcome: RegistrySourceOutcome | null;

  @Column({ name: 'http_status', type: 'int', nullable: true })
  httpStatus: number | null;

  /** What went wrong: a message key when it is about the file, a network code when it did not arrive. */
  @Column({ type: 'varchar', length: 300, nullable: true })
  detail: string | null;

  /** Looks in a row that did not bring the file. */
  @Column({ type: 'int', default: 0 })
  failures: number;

  @Column({ type: 'varchar', length: 200, nullable: true })
  etag: string | null;

  @Column({ name: 'last_modified', type: 'varchar', length: 100, nullable: true })
  lastModified: string | null;

  @Column({ name: 'checked_at', type: 'timestamptz', nullable: true })
  checkedAt: Date | null;

  /** The last version that came from here. */
  @Column({ name: 'received_version_id', type: 'int', nullable: true })
  receivedVersionId: number | null;

  @ManyToOne(() => TaxpayerRegistryVersion, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'received_version_id', foreignKeyConstraintName: 'FK_taxpayer_registry_sources_version' })
  receivedVersion?: TaxpayerRegistryVersion | null;

  /** Who last turned it on or off. */
  @Column({ name: 'updated_by', type: 'uuid', nullable: true })
  updatedBy: string | null;

  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'now()' })
  updatedAt: Date;
}
