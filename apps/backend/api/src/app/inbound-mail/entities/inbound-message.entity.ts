import { Check, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, Unique } from 'typeorm';
import { TenantOwned, TenantRef } from '../../organizations/contracts/tenant-owned.contract';
import type { InboundMailPurpose, InboundMailOutcome, InboundMailReview } from '../../contracts/inbound-mail/inbound-mail.contract';
import type { UploadRefusal } from '../../common/uploads/upload-inspector';
import { InboundMailbox } from './inbound-mailbox.entity';

export type InboundMessageStatus = 'RECEIVED' | 'PROCESSING' | 'PROCESSED' | 'NEEDS_REVIEW' | 'REJECTED' | 'FAILED' | 'DISMISSED';

/** An attachment the mailbox kept: named and typed by what its bytes are, as stored. */
export interface StoredInboundAttachment {
  id: string;
  fileName: string;
  mimeType: string;
  size: number;
  storageKey: string;
}

/**
 * An attachment the mailbox did not keep, and why — `UploadRefusal` for what its bytes are (an
 * executable, a document with macros, one too large), `count` for one beyond the most a message
 * keeps. Shown in the inbox beside the message: a supplier's invoice that was refused is said, not
 * silently missing.
 */
export interface SkippedInboundAttachment {
  fileName: string;
  reason: UploadRefusal | 'count';
}

/** A message received at a company's address, and what became of it. */
@Entity({ name: 'inbound_messages' })
@Unique('UQ_inbound_messages_org_message', ['organizationId', 'messageId'])
@Index('IDX_inbound_messages_org_purpose_received', ['organizationId', 'purpose', 'receivedAt'])
@Check(
  'CHK_inbound_messages_status',
  `"status" IN ('RECEIVED', 'PROCESSING', 'PROCESSED', 'NEEDS_REVIEW', 'REJECTED', 'FAILED', 'DISMISSED')`,
)
export class InboundMessage {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'PK_inbound_messages' })
  id: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  @TenantOwned('FK_inbound_messages_organization')
  organization?: TenantRef;

  @Column({ name: 'mailbox_id', type: 'uuid' })
  mailboxId: string;

  @ManyToOne(() => InboundMailbox, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'mailbox_id', foreignKeyConstraintName: 'FK_inbound_messages_mailbox' })
  mailbox?: InboundMailbox;

  @Column({ type: 'varchar', length: 16 })
  purpose: InboundMailPurpose;

  /** The sender's Message-ID: the same message delivered twice is received once. */
  @Column({ name: 'message_id', type: 'varchar', length: 255 })
  messageId: string;

  @Column({ name: 'from_address', type: 'varchar', length: 320 })
  fromAddress: string;

  @Column({ name: 'from_name', type: 'varchar', length: 200, nullable: true })
  fromName: string | null;

  @Column({ type: 'varchar', length: 500, default: '' })
  subject: string;

  @Column({ name: 'body_text', type: 'text', default: '' })
  bodyText: string;

  @Column({ type: 'jsonb', default: [] })
  attachments: StoredInboundAttachment[];

  @Column({ name: 'skipped_attachments', type: 'jsonb', default: [] })
  skippedAttachments: SkippedInboundAttachment[];

  @Column({ type: 'varchar', length: 16, default: 'RECEIVED' })
  status: InboundMessageStatus;

  /** What it was when somebody archived it: what undoing that returns it to. */
  @Column({ name: 'status_before_dismissal', type: 'varchar', length: 16, nullable: true })
  statusBeforeDismissal: InboundMessageStatus | null;

  /** Why it was not processed, as an i18n key. */
  @Column({ type: 'varchar', length: 120, nullable: true })
  reason: string | null;

  @Column({ type: 'jsonb', default: [] })
  records: InboundMailOutcome['records'];

  @Column({ type: 'jsonb', nullable: true })
  review: InboundMailReview | null;

  @Column({ type: 'integer', default: 0 })
  attempts: number;

  @Column({ name: 'received_at', type: 'timestamptz', default: () => 'now()' })
  receivedAt: Date;

  @Column({ name: 'processed_at', type: 'timestamptz', nullable: true })
  processedAt: Date | null;

  @Column({ name: 'resolved_by_user_id', type: 'uuid', nullable: true })
  resolvedByUserId: string | null;
}
