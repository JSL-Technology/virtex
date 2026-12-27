import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { PublicApiScope } from '@virtex/shared/types';

/**
 * A credential a program uses to reach the public API for one company (ADR-0017, audit R-16).
 *
 * It acts as the person who issued it, never beyond what they may do today: `scopes` narrows their
 * permissions and cannot widen them. Only its hash is kept, so a copy of this table opens nothing.
 */
@Entity({ name: 'api_keys' })
@Index('UQ_api_keys_hash', ['keyHash'], { unique: true })
@Index('IDX_api_keys_organization', ['organizationId', 'createdAt'])
@Check('CHK_api_keys_scopes', `cardinality("scopes") > 0`)
@Check('CHK_api_keys_revoked', `("revoked_at" IS NULL) = ("revoked_by_user_id" IS NULL)`)
export class ApiKey {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  @ManyToOne('Organization', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id', foreignKeyConstraintName: 'FK_api_keys_organization' })
  organization?: unknown;

  /** What it is for, in the words of whoever issued it: «Tienda en línea». */
  @Column({ type: 'varchar', length: 80 })
  name: string;

  @Column({ name: 'key_hash', type: 'char', length: 64, select: false })
  keyHash: string;

  /** The last four characters of the key. */
  @Column({ type: 'varchar', length: 8 })
  hint: string;

  @Column({ type: 'text', array: true })
  scopes: PublicApiScope[];

  /** Whom it acts as. Without a foreign key: a person removed leaves a key that no longer works, not a gap in the list. */
  @Column({ name: 'created_by_user_id', type: 'uuid' })
  createdByUserId: string;

  @Column({ name: 'expires_at', type: 'timestamptz' })
  expiresAt: Date;

  /** When the people who manage integrations were told it is about to expire. */
  @Column({ name: 'expiry_notified_at', type: 'timestamptz', nullable: true })
  expiryNotifiedAt?: Date | null;

  @Column({ name: 'revoked_at', type: 'timestamptz', nullable: true })
  revokedAt?: Date | null;

  @Column({ name: 'revoked_by_user_id', type: 'uuid', nullable: true })
  revokedByUserId?: string | null;

  /** To within a minute: written at most once a minute, so a busy key does not write on every call. */
  @Column({ name: 'last_used_at', type: 'timestamptz', nullable: true })
  lastUsedAt?: Date | null;

  @Column({ name: 'last_used_ip', type: 'varchar', length: 64, nullable: true })
  lastUsedIp?: string | null;

  /** The key this one replaces, which keeps working until its shortened expiry. */
  @Column({ name: 'rotated_from_id', type: 'uuid', nullable: true })
  rotatedFromId?: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
