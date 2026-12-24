import { Column, Entity, PrimaryColumn } from 'typeorm';

/** How far a version in force has reached the companies that keep a copy of it. */
@Entity({ name: 'published_data_rollouts' })
export class PublishedDataRollout {
  @PrimaryColumn({ type: 'varchar', length: 64, primaryKeyConstraintName: 'PK_published_data_rollouts' })
  dataset: string;

  /** 0 for what the program ships with, or the owner's tables hold. */
  @PrimaryColumn({ type: 'int', primaryKeyConstraintName: 'PK_published_data_rollouts' })
  revision: number;

  @Column({ name: 'started_at', type: 'timestamptz' })
  startedAt: Date;

  /** Null while some company is still without it. */
  @Column({ name: 'finished_at', type: 'timestamptz', nullable: true })
  finishedAt: Date | null;

  @Column({ type: 'int', default: 0 })
  attempts: number;

  /** The companies of the last attempt: how many there were, how many changed, how many failed. */
  @Column({ type: 'int', default: 0 })
  companies: number;

  @Column({ type: 'int', default: 0 })
  changed: number;

  @Column({ type: 'int', default: 0 })
  failed: number;

  @Column({ name: 'next_attempt_at', type: 'timestamptz', nullable: true })
  nextAttemptAt: Date | null;
}
