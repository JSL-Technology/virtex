import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { BusinessEventMessage } from './business-event-message.entity';

/**
 * What a consumer has already done about an event (ADR-0009, the inbox): written in the transaction of
 * the reaction itself, so an event delivered twice is acted on once.
 */
@Entity({ name: 'business_event_reactions' })
export class BusinessEventReaction {
  @PrimaryColumn({ name: 'message_id', type: 'uuid', primaryKeyConstraintName: 'PK_business_event_reactions' })
  messageId: string;

  /** `<consumer>:<key>`. */
  @PrimaryColumn({ type: 'varchar', length: 200, primaryKeyConstraintName: 'PK_business_event_reactions' })
  reaction: string;

  @ManyToOne(() => BusinessEventMessage, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'message_id', foreignKeyConstraintName: 'FK_business_event_reactions_message' })
  message?: BusinessEventMessage;

  @ManyToOne('Organization', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id', foreignKeyConstraintName: 'FK_business_event_reactions_organization' })
  organization?: unknown;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  @Column({ name: 'reacted_at', type: 'timestamptz', default: () => 'now()' })
  reactedAt: Date;
}
