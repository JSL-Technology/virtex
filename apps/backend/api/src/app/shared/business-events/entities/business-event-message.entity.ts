import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { BusinessEventName, BusinessEventPayload } from '../../../contracts/business-events/business-events.contract';

/**
 * An event waiting to be delivered, or delivered: the outbox (ADR-0009). Written in the transaction of
 * the fact it announces.
 */
@Entity({ name: 'business_event_messages' })
@Index('IDX_business_event_messages_pending', ['organizationId', 'nextAttemptAt'], {
  where: '"delivered_at" IS NULL AND "abandoned_at" IS NULL',
})
@Index('IDX_business_event_messages_aggregate', ['organizationId', 'aggregateType', 'aggregateId'])
export class BusinessEventMessage {
  @PrimaryGeneratedColumn('uuid', { primaryKeyConstraintName: 'PK_business_event_messages' })
  id: string;

  @ManyToOne('Organization', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id', foreignKeyConstraintName: 'FK_business_event_messages_organization' })
  organization?: unknown;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  /** The order they were written in: what «earlier event of the same thing» is decided by. */
  @Column({ type: 'bigint', generated: 'identity', generatedIdentity: 'ALWAYS' })
  sequence: string;

  @Column({ type: 'varchar', length: 100 })
  name: BusinessEventName;

  @Column({ name: 'aggregate_type', type: 'varchar', length: 40 })
  aggregateType: string;

  @Column({ name: 'aggregate_id', type: 'uuid' })
  aggregateId: string;

  @Column({ type: 'jsonb' })
  payload: BusinessEventPayload;

  @Column({ name: 'occurred_at', type: 'timestamptz', default: () => 'now()' })
  occurredAt: Date;

  @Column({ type: 'int', default: 0 })
  attempts: number;

  @Column({ name: 'next_attempt_at', type: 'timestamptz', default: () => 'now()' })
  nextAttemptAt: Date;

  @Column({ name: 'last_error', type: 'text', nullable: true })
  lastError: string | null;

  @Column({ name: 'delivered_at', type: 'timestamptz', nullable: true })
  deliveredAt: Date | null;

  /** Given up after every attempt failed. Kept, with its error, to be looked at and delivered again. */
  @Column({ name: 'abandoned_at', type: 'timestamptz', nullable: true })
  abandonedAt: Date | null;
}
