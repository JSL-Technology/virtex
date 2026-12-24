import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { OutboundFailure } from '../../common/net/public-request';
import { IntegrationEvent } from './integration-event.entity';
import { WebhookEndpoint } from './webhook-endpoint.entity';

export enum WebhookDeliveryStatus {
  PENDING = 'PENDING',
  DELIVERED = 'DELIVERED',
  /** Retried for as long as it is worth it, without an answer that took it. */
  FAILED = 'FAILED',
}

/** One time a message was sent, and what came back. */
export interface WebhookAttempt {
  at: string;
  durationMs: number;
  /** The server's answer, when there was one. */
  httpStatus: number | null;
  /** Why there was none. */
  failure: OutboundFailure | null;
  /** The start of what the server said. */
  response: string | null;
}

/** An event on its way to one endpoint, and how it went. */
@Entity({ name: 'webhook_deliveries' })
@Index('UQ_webhook_deliveries_endpoint_event', ['endpointId', 'eventId'], { unique: true })
@Index('IDX_webhook_deliveries_due', ['endpointId', 'nextAttemptAt'], { where: `"status" = 'PENDING'` })
@Index('IDX_webhook_deliveries_log', ['endpointId', 'createdAt', 'id'])
@Index('IDX_webhook_deliveries_event', ['eventId'])
@Check('CHK_webhook_deliveries_status', `"status" IN ('PENDING', 'DELIVERED', 'FAILED')`)
@Check('CHK_webhook_deliveries_due', `("status" = 'PENDING') = ("next_attempt_at" IS NOT NULL)`)
export class WebhookDelivery {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  @ManyToOne('Organization', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id', foreignKeyConstraintName: 'FK_webhook_deliveries_organization' })
  organization?: unknown;

  @Column({ name: 'endpoint_id', type: 'uuid' })
  endpointId: string;

  @ManyToOne(() => WebhookEndpoint, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'endpoint_id', foreignKeyConstraintName: 'FK_webhook_deliveries_endpoint' })
  endpoint?: WebhookEndpoint;

  @Column({ name: 'event_id', type: 'uuid' })
  eventId: string;

  @ManyToOne(() => IntegrationEvent, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'event_id', foreignKeyConstraintName: 'FK_webhook_deliveries_event' })
  event?: IntegrationEvent;

  @Column({ type: 'varchar', length: 16, default: WebhookDeliveryStatus.PENDING })
  status: WebhookDeliveryStatus;

  /**
   * Times it was taken to be sent since it was queued: which retry comes next, and the mark that
   * lets only whoever took it last write how it went.
   */
  @Column({ type: 'int', default: 0 })
  attempts: number;

  /** When it may be taken again. Taking it moves this forward, so a process that dies loses nothing. */
  @Column({ name: 'next_attempt_at', type: 'timestamptz', nullable: true, default: () => 'now()' })
  nextAttemptAt: Date | null;

  @Column({ type: 'jsonb', default: () => `'[]'` })
  log: WebhookAttempt[];

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
