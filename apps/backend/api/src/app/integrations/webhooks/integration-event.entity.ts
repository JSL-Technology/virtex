import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Something that happened in the company, as it was then, for its other programs (ADR-0009).
 *
 * Written only by `virtex_publish_integration_event`, in the transaction it happened in, and only
 * when an endpoint asked for it. Never changed; deleted with its deliveries when they are.
 */
@Entity({ name: 'integration_events' })
@Index('IDX_integration_events_organization', ['organizationId', 'createdAt'])
export class IntegrationEvent {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId: string;

  @ManyToOne('Organization', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organization_id', foreignKeyConstraintName: 'FK_integration_events_organization' })
  organization?: unknown;

  @Column({ type: 'varchar', length: 64 })
  type: string;

  @Column({ type: 'jsonb' })
  data: Record<string, unknown>;

  /** The instant, not the start of the transaction: two events of one keep their order. */
  @Column({ name: 'created_at', type: 'timestamptz', default: () => 'clock_timestamp()', insert: false, update: false })
  createdAt: Date;
}
