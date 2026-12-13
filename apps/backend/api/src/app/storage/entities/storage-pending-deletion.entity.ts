import { Column, CreateDateColumn, Entity, Index, PrimaryColumn } from 'typeorm';

/**
 * An object nothing refers to any more whose deletion failed, kept until a sweep deletes it.
 *
 * Platform data, not a tenant's: it holds the key of the object and nothing of its contents, and
 * the keys of avatars belong to a person rather than to a company. Written by
 * {@link StorageReclaimer} and read by its sweep only.
 */
@Entity({ name: 'storage_pending_deletions' })
@Index('IDX_storage_pending_deletions_due', ['nextAttemptAt'])
export class StoragePendingDeletion {
  @PrimaryColumn({ name: 'storage_key', type: 'text', primaryKeyConstraintName: 'PK_storage_pending_deletions' })
  storageKey: string;

  /** What let go of it — `documents.file_replaced`, `users.avatar_replaced` — for whoever reads the backlog. */
  @Column({ name: 'reason', type: 'varchar', length: 64 })
  reason: string;

  @Column({ name: 'attempts', type: 'int', default: 0 })
  attempts: number;

  @Column({ name: 'last_error', type: 'text', nullable: true })
  lastError: string | null;

  @Column({ name: 'next_attempt_at', type: 'timestamptz' })
  nextAttemptAt: Date;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
