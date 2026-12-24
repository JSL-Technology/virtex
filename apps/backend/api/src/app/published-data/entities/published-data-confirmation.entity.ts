import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { PublishedDataVersion } from './published-data-version.entity';

/** Somebody checked that facts with no end still hold, and until when that is enough. Written only by `published_data_confirm`. */
@Entity({ name: 'published_data_confirmations' })
@Index('IDX_published_data_confirmations_dataset', ['dataset', 'confirmedAt'])
export class PublishedDataConfirmation {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'PK_published_data_confirmations' })
  id: string;

  @Column({ type: 'varchar', length: 64 })
  dataset: string;

  /** The version that was looked at; null for what the program ships with, or the owner's tables hold. */
  @Column({ name: 'version_id', type: 'uuid', nullable: true })
  versionId: string | null;

  @ManyToOne(() => PublishedDataVersion, { onDelete: 'NO ACTION' })
  @JoinColumn({ name: 'version_id', foreignKeyConstraintName: 'FK_published_data_confirmations_version' })
  version?: PublishedDataVersion;

  @Column({ type: 'date' })
  until: string;

  /** Where it was checked. */
  @Column({ name: 'source_url', type: 'varchar', length: 1000, nullable: true })
  sourceUrl: string | null;

  @Column({ type: 'varchar', length: 1000 })
  note: string;

  @Column({ name: 'confirmed_by', type: 'uuid' })
  confirmedBy: string;

  @Column({ name: 'confirmed_at', type: 'timestamptz', default: () => 'now()' })
  confirmedAt: Date;
}
